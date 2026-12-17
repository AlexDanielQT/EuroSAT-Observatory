"""API de escenas locales, de demostración y adquiridas por el servicio geográfico."""
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Header, HTTPException, Request, Response

from .scenes_images import MAX_FILE, MAX_MASK, example
from .scenes_models import SceneFiles, ScenePatch, ScenePreview, SceneSnapshot, SceneStart
from .scenes_service import SceneService
from .schemas import ErrorResponse


def _service(request: Request, response: Response) -> SceneService:
    response.headers['Cache-Control'] = 'no-store'
    return request.app.state.scenes


Service = Annotated[SceneService, Depends(_service)]
router = APIRouter(prefix='/api/scenes', responses={
    code: {'model': ErrorResponse} for code in (409, 410, 413, 422, 429, 500, 503)
})


async def _check_form(request: Request) -> None:
    form = await request.form()
    if (len(form.getlist('file')) != 1 or len(form.getlist('mask')) > 1 or request.query_params
            or any(isinstance(value, str) or name not in ('file', 'mask') for name, value in form.multi_items())):
        raise HTTPException(422, 'Envíe solo una escena y una máscara opcional mediante el formulario.')


@router.post('/preview', response_model=ScenePreview, dependencies=[Depends(_check_form)],
             responses={400: {'model': ErrorResponse}})
def preview(service: Service, upload: Annotated[SceneFiles, File()]) -> ScenePreview:
    return service.preview(
        upload.file.file.read(MAX_FILE + 1),
        upload.mask.file.read(MAX_MASK + 1) if upload.mask is not None else None,
    )


@router.post('/example', response_model=ScenePreview)
def demo(service: Service) -> ScenePreview:
    return service.preview(example(service.inference.info), metadata={'source': 'example'})


@router.post('', response_model=SceneSnapshot, responses={202: {'model': SceneSnapshot}})
def start(service: Service, request: Request, response: Response, selection: SceneStart,
          idempotency_key: Annotated[UUID, Header()]) -> SceneSnapshot:
    """Procesa solo celdas completas. Reutilice la misma clave ante una desconexión."""
    if len(request.headers.getlist('idempotency-key')) != 1:
        raise HTTPException(422, 'Envíe una sola clave de reintento.')
    job = service.start(selection, idempotency_key)
    response.headers['Location'] = f'/api/scenes/{job.job_id}'
    response.status_code = 202 if job.status == 'running' else 200
    return job


@router.get('/{job_id}', response_model=SceneSnapshot)
def status(service: Service, job_id: UUID) -> SceneSnapshot:
    return service.snapshot(job_id)


@router.post('/{job_id}/cancel', response_model=SceneSnapshot)
def cancel(service: Service, job_id: UUID) -> SceneSnapshot:
    return service.snapshot(job_id, cancel=True)


@router.get('/{job_id}/cells/{row}/{col}', response_model=ScenePatch, responses={404: {'model': ErrorResponse}})
def cell(service: Service, job_id: UUID, row: int, col: int) -> ScenePatch:
    """Devuelve los píxeles y la predicción confirmada, sin repetir inferencia."""
    return service.cell(job_id, row, col)
