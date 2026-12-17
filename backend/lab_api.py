"""Lectura diferida de experimentos congelados, independiente de la inferencia local."""
import base64
from contextlib import contextmanager
from hashlib import sha256
import json
import sqlite3
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import TypeAdapter

from .lab_catalog import INVENTORY_SHA256, SCHEMA_VERSION, catalog_path, read_catalog
from .lab_models import (
    Confusion, Epoch, ExperimentFilters, Experiments, HistoricalPrediction, NoFilters, PredictionFilters, Run,
)
from .persistence import InvalidCursor
from .schemas import ErrorResponse


VERSION = {'X-Catalog-Version': {
    'description': 'SHA-256 del inventario verificado.', 'schema': {'type': 'string'},
}}
PAGING = {
    **VERSION,
    'X-Next-Cursor': {'description': 'Ausente en la última página.', 'schema': {'type': 'string'}},
    'X-Total-Count': {'description': 'Total con estos filtros.', 'schema': {'type': 'integer'}},
}
router = APIRouter(prefix='/api', tags=['Laboratorio histórico'], responses={
    200: {'headers': VERSION},
    404: {'model': ErrorResponse, 'description': 'Referencia desconocida o detalle no entregado.'},
    422: {'model': ErrorResponse, 'description': 'Revise los filtros o el cursor.'},
    500: {'model': ErrorResponse, 'description': 'Error del servicio local.'},
    503: {'model': ErrorResponse, 'description': 'Catálogo ausente, ilegible o incompatible.'},
})


@contextmanager
def _catalog(response: Response):
    try:
        with read_catalog(catalog_path()) as db:
            response.headers['X-Catalog-Version'] = INVENTORY_SHA256
            response.headers['Cache-Control'] = 'no-store'
            yield db
    except (OSError, sqlite3.Error, ValueError, TypeError, RecursionError) as exc:
        raise HTTPException(503, 'Catálogo histórico no disponible. Compruebe EUROSAT_CATALOG '
                                'o importe la entrega 4.1 verificada.') from exc


def _summary(db: sqlite3.Connection) -> Experiments:
    summary = Experiments.model_validate_json(db.execute('SELECT summary FROM catalog').fetchone()[0])
    if summary.catalog_version != INVENTORY_SHA256:
        raise ValueError('Versión incompatible.')
    return summary


def _run(db: sqlite3.Connection, key: str) -> Run:
    for run in _summary(db).runs:
        if run.run_key == key:
            return run
    raise HTTPException(404, 'Ejecución desconocida. Consulte las ejecuciones disponibles.')


def _evaluation(db: sqlite3.Connection, evaluation_id: str) -> Confusion:
    row = db.execute('SELECT confusion FROM evaluations WHERE evaluation_id=?', (evaluation_id,)).fetchone()
    if row is None:
        raise HTTPException(404, 'Evaluación no disponible. Solo hay detalle para R2-2-val y R2-2-test.')
    matrix = Confusion.model_validate_json(row[0])
    if matrix.evaluation_id != evaluation_id:
        raise ValueError('Partición incompatible.')
    return matrix


@router.get('/experiments', response_model=Experiments)
def experiments(response: Response, query: Annotated[ExperimentFilters, Query()]):
    """Hasta 20 ejecuciones. Los filtros conservan el agregado original de cada sistema incluido."""
    with _catalog(response) as db:
        summary = _summary(db)
        summary.runs = [r for r in summary.runs if (query.model_id is None or r.model_id == query.model_id)
                        and (query.seed is None or r.seed == query.seed)]
        selected = {r.model_id for r in summary.runs}
        summary.systems = [s for s in summary.systems if s.model_id in selected]
        return summary


@router.get('/experiments/{run_key}', response_model=Run)
def experiment(run_key: str, response: Response, query: Annotated[NoFilters, Query()]):
    """Identidad y métricas de una ejecución. Las evaluaciones añaden -val o -test a su clave."""
    with _catalog(response) as db:
        return _run(db, run_key)


@router.get('/experiments/{run_key}/curves', response_model=list[Epoch])
def curves(run_key: str, response: Response, query: Annotated[NoFilters, Query()]):
    """Épocas originales de entrenamiento y validación en orden, sin interpolar."""
    with _catalog(response) as db:
        if not _run(db, run_key).detail:
            raise HTTPException(404, 'No se entregaron curvas para esta ejecución. Consulte R2-2.')
        return TypeAdapter(list[Epoch]).validate_json(db.execute('SELECT curves FROM catalog').fetchone()[0])


@router.get('/evaluations/{evaluation_id}/confusion', response_model=Confusion)
def confusion(evaluation_id: str, response: Response, query: Annotated[NoFilters, Query()]):
    """Conteos originales por clase real y predicha. Los intervalos de calibración solo constan en prueba."""
    with _catalog(response) as db:
        return _evaluation(db, evaluation_id)


def _cursor(sample_id: str, evaluation_id: str, query: PredictionFilters) -> str:
    context = [SCHEMA_VERSION, INVENTORY_SHA256, evaluation_id, 'sample_id ASC',
               query.true_id, query.pred_id, query.errors_only]
    key = bytes.fromhex(sample_id)
    digest = sha256(json.dumps(context).encode('utf-8') + key).digest()
    return base64.urlsafe_b64encode(key + digest).decode('ascii').rstrip('=')


def _boundary(evaluation_id: str, query: PredictionFilters) -> str:
    if query.cursor is None:
        return ''
    try:
        sample_id = base64.urlsafe_b64decode(query.cursor + '==')[:32].hex()
    except ValueError as exc:
        raise InvalidCursor from exc
    if len(sample_id) != 64 or _cursor(sample_id, evaluation_id, query) != query.cursor:
        raise InvalidCursor
    return sample_id


@router.get('/evaluations/{evaluation_id}/predictions', response_model=list[HistoricalPrediction],
            responses={200: {'headers': PAGING}})
def predictions(evaluation_id: str, response: Response, query: Annotated[PredictionFilters, Query()]):
    """Muestras seudónimas en orden ascendente de ID. Reutilice el cursor con los mismos filtros."""
    with _catalog(response) as db:
        _evaluation(db, evaluation_id)
        start = _boundary(evaluation_id, query)
        condition = ' WHERE evaluation_id=?'
        params = [evaluation_id]
        if query.true_id is not None:
            condition += ' AND true_id=?'
            params.append(query.true_id)
        if query.pred_id is not None:
            condition += ' AND pred_id=?'
            params.append(query.pred_id)
        if query.errors_only:
            condition += ' AND true_id<>pred_id'
        count = db.execute('SELECT count(*) FROM predictions' + condition, params).fetchone()[0]
        rows = db.execute(
            'SELECT sample_id,true_id,pred_id,confidence,scores FROM predictions' + condition +
            ' AND sample_id>? ORDER BY sample_id LIMIT ?', (*params, start, query.limit + 1)
        ).fetchall()
        response.headers['X-Total-Count'] = str(count)
        if len(rows) > query.limit:
            rows.pop()
            response.headers['X-Next-Cursor'] = _cursor(rows[-1][0], evaluation_id, query)
        return [HistoricalPrediction(sample_id=token, true_id=real, pred_id=predicted,
                                     confidence=confidence, scores=json.loads(scores))
                for token, real, predicted, confidence, scores in rows]
