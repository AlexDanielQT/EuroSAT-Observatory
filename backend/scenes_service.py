"""Una ejecución secuencial, estado temporal acotado y cero escrituras en el historial."""
from dataclasses import dataclass, field
from datetime import datetime, timezone
from hashlib import sha256
from threading import Condition, Lock, Thread
from time import monotonic, perf_counter
from uuid import UUID, uuid4

import numpy as np
from fastapi import HTTPException

from .inference import LOCK, InferenceService
from .scenes_images import EDGE, decode, grid, patch, png_uri
from .scenes_models import SceneCell, ScenePatch, ScenePreview, SceneSnapshot, SceneStart
from .schemas import Provenance, Score

TTL_SECONDS = 30 * 60
MAX_SCENES = 4


@dataclass
class _Scene:
    rgb: np.ndarray
    digest: str
    cells: list[SceneCell]
    expires: float


@dataclass
class _Job:
    key: UUID
    state: SceneSnapshot
    timings: dict[int, tuple[str, float]] = field(default_factory=dict)

    def snapshot(self) -> SceneSnapshot:
        # El ejecutor sustituye celdas completas, nunca edita las ya entregadas.
        return self.state.model_copy(update={'cells': self.state.cells.copy()})


class SceneService:
    def __init__(self, inference: InferenceService):
        self.inference = inference
        self._condition = Condition()
        self._reception = Lock()
        self._scenes: dict[UUID, _Scene] = {}
        self._jobs: dict[UUID, _Job] = {}
        self._active: _Job | None = None
        self._closed = False
        self._worker = Thread(target=self._run, name='eurosat-scenes', daemon=True)
        self._worker.start()

    def close(self) -> None:
        with self._condition:
            self._closed = True
            if self._active:
                self._cancel(self._active)
            self._condition.notify()
        self._worker.join()
        with self._condition:
            self._jobs.clear()
            self._scenes.clear()
            self._active = None

    def _prune(self, reserve: bool = False) -> None:
        now = monotonic()
        active = self._active.state.scene_id if self._active else None
        idle = [key for key in self._scenes if key != active]
        if reserve and len(self._scenes) >= MAX_SCENES:
            oldest = min(idle, key=lambda key: self._scenes[key].expires)
            del self._scenes[oldest]
            idle.remove(oldest)
        for key in idle:
            if self._scenes[key].expires <= now:
                del self._scenes[key]
        self._jobs = {key: j for key, j in self._jobs.items() if j.state.scene_id in self._scenes}

    def preview(self, data: bytes, mask: bytes | None = None, metadata: dict | None = None) -> ScenePreview:
        if not self._reception.acquire(blocking=False):
            raise HTTPException(429, 'Ya se está preparando otra escena. Reintente en unos segundos.')
        try:
            rgb = decode(data)
            quality = decode(mask, mask=True) if mask is not None else None
            cells = grid(rgb, quality)
            preview = ScenePreview(
                scene_id=uuid4(), input_sha256=sha256(data).hexdigest(), pixel_sha256=sha256(rgb).hexdigest(),
                width=rgb.shape[1], height=rgb.shape[0], original=png_uri(rgb), metadata=metadata,
                mask=png_uri(quality) if quality is not None else None,
                usable_fraction=float((quality == 0).mean()) if quality is not None else 1,
            )
            # No se conservan PNG, nombres, coordenadas ni metadatos en el trabajo.
            with self._condition:
                if self._closed:
                    raise HTTPException(503, 'El servicio de escenas está cerrándose.')
                self._prune(reserve=True)
                self._scenes[preview.scene_id] = _Scene(rgb, preview.pixel_sha256, cells, monotonic() + TTL_SECONDS)
                self._condition.notify()
            return preview
        finally:
            self._reception.release()

    def start(self, selection: SceneStart, key: UUID) -> SceneSnapshot:
        with self._condition:
            self._prune()
            for job in self._jobs.values():
                if job.key == key:
                    if (job.state.scene_id, job.state.pixel_sha256) != (selection.scene_id, selection.pixel_sha256):
                        raise HTTPException(409, 'La clave corresponde a otra escena.')
                    return job.snapshot()
            scene = self._scenes.get(selection.scene_id)
            if scene is None:
                raise HTTPException(410, 'La vista previa caducó. Vuelva a cargar la escena.')
            if scene.digest != selection.pixel_sha256:
                raise HTTPException(409, 'Los píxeles no corresponden a la vista previa confirmada.')
            if any(j.state.scene_id == selection.scene_id for j in self._jobs.values()):
                raise HTTPException(409, 'La vista previa ya se procesó. Reutilice la clave inicial o cargue otra escena.')
            if self._closed:
                raise HTTPException(503, 'El servicio de escenas está cerrándose.')
            if self._active:
                raise HTTPException(429, 'Hay otro cálculo de escena en curso. Reintente en unos segundos.')
            state = SceneSnapshot(
                job_id=uuid4(), scene_id=selection.scene_id, pixel_sha256=scene.digest,
                status='running', revision=0, cells=scene.cells.copy(),
                provenance=Provenance.model_validate(self.inference.info),
            )
            job = _Job(key, state)
            self._jobs[state.job_id] = self._active = job
            self._condition.notify()
            return job.snapshot()

    def _lookup(self, job_id: UUID) -> _Job:
        self._prune()
        job = self._jobs.get(job_id)
        if job is None:
            raise HTTPException(410, 'Trabajo no disponible. Vuelva a cargar la escena.')
        return job

    @staticmethod
    def _cancel(job: _Job) -> None:
        if job.state.status == 'running':
            job.state.status = 'cancelled'
            job.state.revision += 1

    def snapshot(self, job_id: UUID, *, cancel: bool = False) -> SceneSnapshot:
        with self._condition:
            job = self._lookup(job_id)
            if cancel:
                self._cancel(job)
            return job.snapshot()

    def cell(self, job_id: UUID, row: int, col: int) -> ScenePatch:
        with self._condition:
            job = self._lookup(job_id)
            state = job.state
            rgb = self._scenes[state.scene_id].rgb
            rows, cols = rgb.shape[0] // EDGE, rgb.shape[1] // EDGE
            if not (0 <= row < rows and 0 <= col < cols):
                raise HTTPException(404, 'Celda fuera de la cuadrícula.')
            index = row * cols + col
            cell = state.cells[index]
            if cell.status != 'ok':
                raise HTTPException(409, 'Esta celda no dispone de predicción.')
            created, latency = job.timings[index]
        pixels = patch(rgb, row, col)
        if sha256(pixels).hexdigest() != cell.pixel_sha256:
            raise HTTPException(500, 'El recorte no coincide con la celda.')
        return ScenePatch(
            id=f'{job_id}/{row}/{col}', created=created, latency_ms=latency, gradcam=None,
            filename=f'parche-{row}-{col}.png', original=png_uri(pixels), pixel_sha256=cell.pixel_sha256,
            scores=cell.scores, provenance=state.provenance,
        )

    def _run(self) -> None:
        while True:
            with self._condition:
                while not self._closed and self._active is None:
                    self._prune()
                    deadline = min((s.expires for s in self._scenes.values()), default=None)
                    self._condition.wait(None if deadline is None else max(0, deadline - monotonic()))
                if self._closed:
                    return
                job = self._active
                assert job is not None
                scene = self._scenes[job.state.scene_id]
            try:
                self._process(job, scene)
            except Exception:
                with self._condition:
                    self._finish(job, scene, 'failed')
            finally:
                del scene, job

    def _finish(self, job: _Job, scene: _Scene, status: str) -> None:
        if job.state.status == 'running':
            job.state.status = status
            job.state.revision += 1
        scene.expires = monotonic() + TTL_SECONDS
        self._active = None

    def _process(self, job: _Job, scene: _Scene) -> None:
        state = job.state
        errors = False
        pending = sum(c.status == 'pending' for c in scene.cells)
        if not pending:
            with self._condition:
                self._finish(job, scene, 'completed')
            return
        for index, cell in enumerate(scene.cells):
            if cell.status == 'excluded':
                continue
            pixels = patch(scene.rgb, cell.row, cell.col)
            try:
                with LOCK:
                    with self._condition:
                        if state.status != 'running':
                            self._finish(job, scene, 'cancelled')
                            return
                    start = perf_counter()
                    raw = self.inference.predict(self.inference.model, self.inference.info, pixels)
                    latency = (perf_counter() - start) * 1000
                scores = [Score.model_validate(s) for s in raw]
                if len(scores) != 10 or len({s.class_id for s in scores}) != 10:
                    raise ValueError('Respuesta de R2 incompleta.')
                result = cell.model_copy(update={'status': 'ok', 'scores': scores})
            except Exception:
                errors = True
                result = cell.model_copy(update={'status': 'failed', 'reasons': ['Error de inferencia']})
            with self._condition:
                # Una cancelación anterior a esta confirmación descarta el resultado en vuelo.
                if state.status != 'running':
                    self._finish(job, scene, 'cancelled')
                    return
                if result.status == 'ok':
                    job.timings[index] = datetime.now(timezone.utc).isoformat(), latency
                state.cells[index] = result
                pending -= 1
                if not pending:
                    self._finish(job, scene, 'completed_with_errors' if errors else 'completed')
                    return
                state.revision += 1
