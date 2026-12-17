"""Transporte HTTP de EuroSAT."""
import json
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Header, Query, Request, Response
from fastapi.exceptions import RequestValidationError

from .batches import process_batch
from .config import ASSETS, LIMIT
from .schemas import (
    BatchItem, BatchRequest, DeleteResponse, ErrorResponse, Example, Explanation, ExplanationRequest, HistoryEntry,
    HistoryQuery, Metric, ModelInfo, Prediction, PredictionRequest,
)

router = APIRouter(prefix='/api', responses={
    422: {'model': ErrorResponse, 'description': 'Revise los campos indicados.'},
    500: {'model': ErrorResponse, 'description': 'Error del servicio local.'},
    503: {'model': ErrorResponse, 'description': 'Error de lectura o almacenamiento.'},
})

UPLOAD_ERRORS = {
    400: {'model': ErrorResponse, 'description': 'Formulario multipart no válido.'},
}


@router.get('/model', response_model=ModelInfo)
def metadata(request: Request):
    return request.app.state.info


@router.get('/metrics', response_model=list[Metric])
def metrics():
    return json.loads((ASSETS / 'metricas.json').read_text(encoding='utf-8'))


def validation_examples(info: dict) -> list[dict]:
    return [
        {**example, 'url': '/' + example['file'].replace('ejemplos/', 'examples/')}
        for example in info['validation_examples']
    ]


@router.get('/examples', response_model=list[Example])
def examples(request: Request):
    return validation_examples(request.app.state.info)


@router.post('/predict', response_model=Prediction, responses=UPLOAD_ERRORS)
def single(request: Request, upload: Annotated[PredictionRequest, File()], explain: bool = True):
    state = request.app.state
    file = upload.file
    prediction = state.inference.classify(file.file.read(LIMIT + 1), file.filename, explain)
    state.repository.save(prediction.model_dump(by_alias=True))
    return prediction


async def _check_explanation_fields(request: Request) -> None:
    # FastAPI ya analizó el multipart. Compruebe las repeticiones y los vacíos antes
    # de que la extracción de campos escalares conserve solo el último valor.
    form = await request.form()
    errors = [{'loc': ('query', name), 'type': 'extra_forbidden'} for name in request.query_params]
    for name in ('file', 'target_id'):
        if len(form.getlist(name)) > 1:
            errors.append({'loc': ('body', name), 'type': 'duplicate'})
    target = form.get('target_id')
    if isinstance(target, str) and not (len(target) == 1 and target in '0123456789'):
        errors.append({'loc': ('body', 'target_id'), 'type': 'int_parsing'})
    if errors:
        raise RequestValidationError(errors)


@router.post(
    '/explanations',
    response_model=Explanation,
    dependencies=[Depends(_check_explanation_fields)],
    responses={
        **UPLOAD_ERRORS,
        200: {'headers': {'Cache-Control': {'schema': {'type': 'string', 'const': 'no-store'}}}},
    },
)
def explanation(request: Request, response: Response, upload: Annotated[ExplanationRequest, File()]):
    """Calcula Grad-CAM sobre el parche recibido, sin guardar la imagen ni añadir historial."""
    response.headers['Cache-Control'] = 'no-store'
    return request.app.state.inference.explain(upload.file.file.read(LIMIT + 1), upload.target_id)


@router.post(
    '/batch',
    response_model=list[BatchItem],
    response_model_exclude_unset=True,
    responses={
        **UPLOAD_ERRORS,
        409: {'model': ErrorResponse, 'description': 'Clave ya utilizada para otro lote.'},
    },
)
def batch(
    request: Request,
    upload: Annotated[BatchRequest, File()],
    idempotency_key: Annotated[UUID | None, Header(alias='Idempotency-Key')] = None,
):
    """Reenvíe los mismos archivos en el mismo orden y con el mismo UUID para reanudar el lote."""
    state = request.app.state
    key = str(idempotency_key) if idempotency_key else None
    return process_batch(upload.files, key, state.inference, state.repository)


@router.get(
    '/history',
    response_model=list[HistoryEntry],
    response_model_exclude_unset=True,
    responses={
        200: {'headers': {'X-Next-Cursor': {
            'description': 'Cursor opaco para la página siguiente. Ausente al llegar al final.',
            'schema': {'type': 'string'},
        }}},
    },
)
def history(request: Request, response: Response, query: Annotated[HistoryQuery, Query()]):
    """Orden descendente por fecha y después por ID. Los resultados antiguos conservan sus campos."""
    rows, cursor = request.app.state.repository.page(query.limit, query.cursor)
    if cursor is not None:
        response.headers['X-Next-Cursor'] = cursor
    return rows


@router.delete('/history/{id}', response_model=DeleteResponse)
def remove(request: Request, id: str):
    """El borrado es idempotente y conserva las referencias de los lotes."""
    request.app.state.repository.delete(id)
    return {'ok': True}
