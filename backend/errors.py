"""Errores públicos de la API y de los elementos de un lote."""
import sqlite3

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError, ResponseValidationError
from fastapi.responses import JSONResponse

from .config import MAX_BATCH, MAX_PAGE
from .inference import InvalidImage
from .persistence import BatchConflict, InvalidCursor, ResultDeleted
from .schemas import BatchFailure, ErrorResponse, FieldIssue


class BatchUnavailable(Exception):
    """La preparación falló antes de procesar el primer elemento."""


FIELD_MESSAGES = {
    'file': 'Seleccione una imagen RGB de 64 × 64 píxeles en el campo file.',
    'files': f'Seleccione de 1 a {MAX_BATCH} imágenes en el campo files.',
    'explain': 'Indique true o false en explain.',
    'target_id': 'Indique un ID de clase entero de 0 a 9 en target_id u omita el campo para explicar la ganadora.',
    'Idempotency-Key': 'Utilice un UUID válido en Idempotency-Key.',
    'limit': f'Indique un límite entero entre 1 y {MAX_PAGE} en limit.',
    'cursor': 'Cursor inválido. Use X-Next-Cursor o vuelva a la primera página.',
    'model_id': 'Indique uno de los sistemas B0, B1, N1, N2, R0, R1, R2 o T1.',
    'seed': 'Indique una semilla entera no negativa. Omita seed para incluir las líneas base.',
    'true_id': 'Indique un ID de clase real entero entre 0 y 9.',
    'pred_id': 'Indique un ID de clase predicha entero entre 0 y 9.',
    'errors_only': 'Indique true o false en errors_only.',
}


def _error_response(request: Request, status: int, body: ErrorResponse) -> JSONResponse:
    headers = {'Cache-Control': 'no-store'} if request.url.path.endswith('/explanations') else None
    return JSONResponse(status_code=status, content=body.model_dump(exclude_none=True), headers=headers)


def _field_error(request: Request, issues: list[FieldIssue]) -> JSONResponse:
    return _error_response(request, 422, ErrorResponse(detail=issues[0].message, issues=issues))


async def _validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    if request.url.path.startswith('/api/geo/'):
        return _field_error(request, [FieldIssue(
            field='selection',
            message='Revise las coordenadas WGS84, dimensiones (1–2048 px), fechas y campos de la consulta.',
        )])
    issues = []
    for error in exc.errors():
        location = error['loc']
        field = str(location[1]) if len(location) > 1 else 'body'
        if field == 'body':
            field = 'files' if request.url.path.endswith('/batch') else 'file'
        if field.lower() == 'idempotency-key':
            field = 'Idempotency-Key'
        message = FIELD_MESSAGES.get(field, 'Revise este campo de la solicitud.')
        if error['type'] == 'duplicate':
            message = f'Envíe una sola vez el campo {field} en el formulario.'
        elif error['type'] == 'extra_forbidden' and request.url.path.endswith('/explanations'):
            message = 'Envíe solo file y el target_id opcional en el formulario multipart, sin parámetros en la URL.'
        elif error['type'] == 'extra_forbidden' and location[0] == 'query':
            message = 'Esta consulta no admite el parámetro indicado.'
        issues.append(FieldIssue(field=field, message=message))
    return _field_error(request, issues)


async def _malformed_request(request: Request, exc: Exception) -> JSONResponse:
    body = ErrorResponse(detail='Revise el formato multipart/form-data y vuelva a enviar los archivos.')
    return _error_response(request, 400, body)


def _failure(exc: Exception) -> tuple[int, str]:
    if isinstance(exc, InvalidImage):
        return 422, str(exc)
    if isinstance(exc, ResultDeleted):
        return 410, 'Este resultado fue eliminado del historial.'
    if isinstance(exc, BatchConflict):
        return 409, 'La clave de reintento pertenece a otro lote. Use una clave nueva.'
    if isinstance(exc, BatchUnavailable):
        return 503, 'No se pudo preparar el lote. Reintente con la misma clave.'
    if isinstance(exc, (sqlite3.Error, OSError)):
        return 503, 'Error de lectura o almacenamiento. Compruebe el acceso a los archivos.'
    return 500, 'No se pudo completar la operación. Revise el servicio local.'


def batch_failure(exc: Exception, filename: str | None, keyed: bool) -> BatchFailure:
    code, message = _failure(exc)
    return BatchFailure(
        ok=False, filename=filename, error=message, code=code, retryable=keyed and code >= 500
    )


async def _api_error(request: Request, exc: Exception) -> JSONResponse:
    if isinstance(exc, InvalidCursor):
        return _field_error(request, [FieldIssue(field='cursor', message=FIELD_MESSAGES['cursor'])])
    if isinstance(exc, InvalidImage):
        return _field_error(request, [FieldIssue(field='file', message=str(exc))])
    status, detail = _failure(exc)
    body = ErrorResponse(detail=detail)
    return _error_response(request, status, body)


def register_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(400, _malformed_request)
    app.add_exception_handler(RequestValidationError, _validation_error)
    for error in (
        InvalidImage, InvalidCursor, BatchConflict, BatchUnavailable,
        sqlite3.Error, OSError, ValueError, RuntimeError, ResponseValidationError,
    ):
        app.add_exception_handler(error, _api_error)
