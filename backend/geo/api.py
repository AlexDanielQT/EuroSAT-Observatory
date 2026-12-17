"""La descarga solo admite una adquisición ofrecida por el catálogo local reciente."""
from base64 import b64encode
from collections import deque
from contextlib import contextmanager
from datetime import date, datetime, timezone
from hashlib import sha256
from threading import Lock, Timer
from time import monotonic
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..scenes import ScenePreview, SceneService
from ..schemas import ErrorResponse
from .geometry import Grid, Input, Selection, grid
from .provider import Provider, ProviderError


class Status(BaseModel):
    configured: bool


class Search(Input):
    selection: Selection
    start: date
    end: date
    cloud: int = Field(strict=True, ge=0, le=100)


class Item(BaseModel):
    id: str
    datetime: str
    cloud: float | None


class Catalog(BaseModel):
    ticket: UUID
    grid: Grid
    items: list[Item]


class Choice(Input):
    ticket: UUID
    item_id: str = Field(min_length=1, max_length=256)


class Acquisition(ScenePreview):
    provider_png: str
    data_mask: str
    scl: str


class GeoService:
    """Un acceso externo simultáneo por servidor. La caché se limita a una descarga."""
    def __init__(self, provider: Provider, scenes: SceneService):
        self.provider = provider
        self.scenes = scenes
        self.lock = Lock()
        self.calls: deque[float] = deque()
        self.searches: dict[UUID, tuple[float, Search, Catalog]] = {}
        self.cached: tuple[Choice, tuple[bytes, bytes, dict]] | None = None
        self.timer: Timer | None = None

    @contextmanager
    def exclusive(self):
        if not self.provider.configured:
            raise HTTPException(503, 'Faltan credenciales de Copernicus. Puede cargar una imagen local.')
        if not self.lock.acquire(blocking=False):
            raise HTTPException(429, 'Hay una solicitud a Copernicus en curso. Espere antes de reintentar.')
        try:
            now = monotonic()
            self.searches = {k: v for k, v in self.searches.items() if v[0] > now}
            yield
        except ProviderError as error:
            raise HTTPException(error.status, error.detail) from None
        finally:
            self.lock.release()

    def _charge(self):
        now = monotonic()
        while self.calls and self.calls[0] <= now - 60:
            self.calls.popleft()
        if len(self.calls) >= 12:
            raise HTTPException(429, 'Límite local de consultas y descargas. Espere un minuto.')
        self.calls.append(now)

    def search(self, query: Search) -> Catalog:
        if not 0 <= (query.end - query.start).days < 31 or query.end > datetime.now(timezone.utc).date():
            raise HTTPException(422, 'Elija entre 1 y 31 días, hasta hoy en UTC.')
        final = grid(query.selection)
        with self.exclusive():
            for _, previous, response in self.searches.values():
                if query == previous:
                    return response
            self._charge()
            items = self.provider.catalog(list(final.geographic_bbox), query.start.isoformat(),
                                          query.end.isoformat(), query.cloud)
            result = Catalog(ticket=uuid4(), grid=final, items=items)
            if len(self.searches) >= 16:
                del self.searches[next(iter(self.searches))]
            self.searches[result.ticket] = (monotonic() + 300, query, result)
            return result

    def _expire(self, choice: Choice):
        with self.lock:
            if self.cached and self.cached[0] == choice:
                self.cached = None

    def close(self):
        with self.lock:
            if self.timer:
                self.timer.cancel()
            self.cached = None
            self.searches.clear()

    def download(self, choice: Choice) -> Acquisition:
        with self.exclusive():
            entry = self.searches.get(choice.ticket)
            if not entry:
                raise HTTPException(410, 'La consulta caducó. Consulte de nuevo la disponibilidad.')
            _, query, response = entry
            item = next((i for i in response.items if i.id == choice.item_id), None)
            if item is None:
                raise HTTPException(422, 'Seleccione una adquisición de esta consulta.')
            area = response.grid
            if self.cached and self.cached[0] == choice:
                raw = self.cached[1]
            else:
                self._charge()
                raw = self.provider.acquire(area.epsg, list(area.bbox), area.width, area.height,
                                            item.model_dump(), query.cloud)
                if self.timer:
                    self.timer.cancel()
                self.cached = (choice, raw)
                self.timer = Timer(300, self._expire, args=(choice,))
                self.timer.daemon = True
                self.timer.start()
            rgb, mask, source = raw
            metadata = {**source, 'grid': area.model_dump(mode='json'), 'item': item.model_dump(),
                        'search': query.model_dump(mode='json'), 'mask_sha256': sha256(mask).hexdigest(),
                        'attribution': f'Contains modified Copernicus Sentinel data {item.datetime[:4]}'}
            data_mask, scl = metadata.pop('data_mask'), metadata.pop('scl')
            preview = self.scenes.preview(rgb, mask, metadata)
            if (preview.width, preview.height) != (area.width, area.height):
                raise HTTPException(502, 'El proveedor devolvió otra cuadrícula.')
            return Acquisition(**preview.model_dump(), data_mask=data_mask, scl=scl,
                               provider_png='data:image/png;base64,' + b64encode(rgb).decode('ascii'))


router = APIRouter(prefix='/api/geo', tags=['Geografía'], responses={
    code: {'model': ErrorResponse} for code in (401, 403, 410, 413, 422, 429, 500, 502, 503, 504)
})


@router.get('/status')
def status(request: Request) -> Status:
    return Status(configured=request.app.state.geo.provider.configured)


@router.post('/selection')
def selection(area: Selection) -> Grid:
    return grid(area)


@router.post('/catalog')
def catalog(query: Search, request: Request) -> Catalog:
    return request.app.state.geo.search(query)


@router.post('/acquire')
def acquire(choice: Choice, request: Request) -> Acquisition:
    return request.app.state.geo.download(choice)
