"""Catálogo opcional de la entrega 4.1. Sin migraciones ni conexión al historial."""
from contextlib import closing, contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
from threading import Lock

from .config import BASE, DB


INVENTORY_SHA256 = 'ee19f2b846a578148dc8d606d43f78b7751b9907483f67dfa5a5de347141bc6c'
CONTENT_SHA256 = '1e07a1ca71c32ef522d682cb53ea237fd5dcfc95d5024a9392013448e5c7dded'
SCHEMA_VERSION = 1
APPLICATION_ID = int.from_bytes(b'ES41')
DEFAULT_CATALOG = BASE.parent.parent / 'EuroSAT_Laboratorio_4_1.sqlite3'
_lock = Lock()
_verified = None


def content_sha256(db: sqlite3.Connection) -> str:
    """JSON canónico por fila en orden de clave. Independiente de las páginas físicas de SQLite."""
    digest = sha256()

    def add(*row):
        data = json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)
        digest.update((data + '\n').encode('utf-8'))

    for version, summary, curves in db.execute('SELECT version,summary,curves FROM catalog ORDER BY version'):
        add(version, json.loads(summary), json.loads(curves))
    for key, matrix in db.execute('SELECT evaluation_id,confusion FROM evaluations ORDER BY evaluation_id'):
        add(key, json.loads(matrix))
    rows = db.execute('SELECT evaluation_id,sample_id,true_id,pred_id,confidence,scores FROM predictions '
                      'ORDER BY evaluation_id,sample_id')
    for key, sample, real, pred, confidence, scores in rows:
        add(key, sample, real, pred, confidence, json.loads(scores))
    return digest.hexdigest()


def _identity(path: Path) -> tuple:
    stat = path.stat()
    return path, stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


def _verify(db: sqlite3.Connection, path: Path, identity: tuple) -> None:
    # Una lectura completa por instalación o cambio del archivo, incluso con solicitudes concurrentes.
    global _verified
    with _lock:
        if _verified != identity:
            if (db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]
                    or content_sha256(db) != CONTENT_SHA256):
                raise ValueError('El contenido del catálogo no coincide con la entrega verificada.')
        if _identity(path) != identity:
            raise ValueError('El catálogo cambió durante su apertura.')
        _verified = identity


def catalog_path() -> Path:
    return Path(os.getenv('EUROSAT_CATALOG', DEFAULT_CATALOG))


def external_path(path: Path) -> Path:
    if path.is_symlink():
        raise ValueError('Seleccione directamente el archivo del catálogo.')
    path = path.resolve()
    if path.is_relative_to(BASE.parent) or path == DB.resolve():
        raise ValueError('El catálogo debe estar fuera del proyecto y separado del historial.')
    if path.exists() and (not path.is_file() or path.stat().st_nlink != 1):
        raise ValueError('Elija un archivo de catálogo independiente.')
    return path


@contextmanager
def read_catalog(path: Path):
    path = external_path(path)
    identity = _identity(path)
    # La aplicación nunca crea el archivo ni diarios auxiliares, incluso si falta el catálogo.
    uri = path.as_uri() + '?mode=ro&immutable=1'
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.execute('PRAGMA trusted_schema=OFF')
        if (db.execute('PRAGMA application_id').fetchone()[0] != APPLICATION_ID
                or db.execute('PRAGMA user_version').fetchone()[0] != SCHEMA_VERSION
                or db.execute('SELECT version FROM catalog').fetchall() != [(INVENTORY_SHA256,)]):
            raise ValueError('Catálogo incompatible. Seleccione la entrega 4.1 verificada.')
        _verify(db, path, identity)
        yield db
