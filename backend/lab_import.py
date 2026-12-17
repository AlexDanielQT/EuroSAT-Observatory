"""Importación local y explícita de la entrega 4.1. Nunca se ejecuta al iniciar ASGI."""
import argparse
from collections import Counter
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
import tempfile

from pydantic import TypeAdapter, ValidationError

from .assets.clasificador import verify_assets
from .config import ASSETS, BASE
from .lab_catalog import (
    APPLICATION_ID, INVENTORY_SHA256, SCHEMA_VERSION, catalog_path, external_path, read_catalog,
)
from .lab_models import Confusion, Epoch, Experiments, HistoricalPrediction
from .lab_science import SPLITS, build_detail
from .lab_summary import build_summary


VERIFICATION_SHA256 = '94e7797bbc224196297f879dcc066b3164c881d2f4c30d2406743e852bbf3d26'


def _checked_bytes(root: Path, name: str, digest: str, size: int) -> bytes:
    path = root / name
    if path.resolve() != path or not path.is_relative_to(root) or not path.is_file():
        raise ValueError(f'Falta una copia local íntegra de {name}.')
    with path.open('rb') as source:
        content = source.read(size + 1)
    if len(content) != size or sha256(content).hexdigest() != digest:
        raise ValueError(f'Tamaño o SHA-256 incorrecto en {name}.')
    return content


def verified_files(root: Path, manifest: dict) -> dict[str, bytes]:
    """Los adaptadores reciben exactamente los bytes comprobados, sin reabrir los originales."""
    root = root.resolve()
    inventory = json.loads(_checked_bytes(root, 'INVENTARIO.json', INVENTORY_SHA256, 27009))
    verification = json.loads(_checked_bytes(root, 'VERIFICACION.json', VERIFICATION_SHA256, 16084))
    if (len(inventory['files']) != 45 or len(verification['checks']) != 59
            or not all(check['passed'] is True for check in verification['checks'])):
        raise ValueError('Inventario o controles incompletos para la entrega 4.1.')
    files = {}
    for entry in inventory['files']:
        name = entry['path']
        key = name.removeprefix('originales/')
        if key == name or key in files or entry.get('reference_sha256', entry['sha256']) != entry['sha256']:
            raise ValueError('Referencia incompatible o repetida en el inventario.')
        files[key] = _checked_bytes(root, name, entry['sha256'], entry['bytes'])

    split = json.loads(files['procedencia/particiones.json'])
    records = split['records']
    canonical = json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')
    if (sha256(canonical).hexdigest() != manifest['split_sha256']
            or split['counts'] != SPLITS or Counter(row['split'] for row in records) != SPLITS
            or len({row['path'] for row in records}) != len(records)
            or split['class_to_idx'] != {name: i for i, name in enumerate(manifest['labels'])}):
        raise ValueError('G03 incompatible con los registros canónicos de R2.')
    if sha256(files['procedencia/decision_pretest.json']).hexdigest() != manifest['decision_sha256']:
        raise ValueError('G04 incompatible con la decisión de R2.')
    if (sha256(files['evaluacion_global/resumen_evaluacion_final.json']).hexdigest()
            != manifest['evaluation_summary_sha256']):
        raise ValueError('G05 incompatible con la evaluación de R2.')
    return files


def _write(db: sqlite3.Connection, summary: dict, detail: dict) -> None:
    experiments = Experiments(schema_version=SCHEMA_VERSION, catalog_version=INVENTORY_SHA256, **summary)
    epochs = TypeAdapter(list[Epoch]).validate_python(detail['curves'])
    if ([e.epoch for e in epochs] != list(range(1, 21))
            or [r.run_key for r in experiments.runs if r.detail] != ['R2-2']
            or len({r.run_key for r in experiments.runs}) != len(experiments.runs)
            or experiments.counts != SPLITS):
        raise ValueError('Cobertura de ejecuciones, épocas o particiones incompatible.')
    db.executescript(f"""
        PRAGMA application_id={APPLICATION_ID};
        PRAGMA user_version={SCHEMA_VERSION};
        PRAGMA foreign_keys=ON;
        CREATE TABLE catalog(version TEXT PRIMARY KEY, summary TEXT NOT NULL, curves TEXT NOT NULL);
        CREATE TABLE evaluations(evaluation_id TEXT PRIMARY KEY, confusion TEXT NOT NULL);
        CREATE TABLE predictions(
            evaluation_id TEXT NOT NULL REFERENCES evaluations, sample_id TEXT NOT NULL,
            true_id INTEGER NOT NULL, pred_id INTEGER NOT NULL, confidence REAL NOT NULL, scores TEXT NOT NULL,
            PRIMARY KEY(evaluation_id, sample_id)
        ) WITHOUT ROWID;
        CREATE INDEX by_cell ON predictions(evaluation_id, true_id, pred_id, sample_id);
    """)
    db.execute('INSERT INTO catalog VALUES (?,?,?)', (
        INVENTORY_SHA256, experiments.model_dump_json(), TypeAdapter(list[Epoch]).dump_json(epochs).decode('utf-8')
    ))
    for split in ('val', 'test'):
        panel = dict(detail[split])
        rows = TypeAdapter(list[HistoricalPrediction]).validate_python(panel.pop('predictions'))
        matrix = Confusion(
            evaluation_id=f'R2-2-{split}', source='original', class_ids=list(range(10)), n=SPLITS[split], **panel
        )
        if len(rows) != matrix.n or sum(matrix.support) != matrix.n:
            raise ValueError('Número de predicciones incompatible con la partición.')
        db.execute('INSERT INTO evaluations VALUES (?,?)', (matrix.evaluation_id, matrix.model_dump_json()))
        db.executemany('INSERT INTO predictions VALUES (?,?,?,?,?,?)', (
            (matrix.evaluation_id, row.sample_id, row.true_id, row.pred_id, row.confidence,
             json.dumps(row.scores, separators=(',', ':'), allow_nan=False)) for row in rows
        ))


def import_catalog(root: Path, destination: Path) -> None:
    root = root.resolve()
    destination = external_path(destination)
    if root.is_relative_to(BASE.parent) or destination.is_relative_to(root):
        raise ValueError('Mantenga el paquete y el catálogo separados y fuera del proyecto.')
    manifest = verify_assets(ASSETS)
    files = verified_files(root, manifest)
    summary = build_summary(files, manifest)
    detail = build_detail(files, manifest)
    if destination.exists():
        # Solo hay una entrega admisible. No sustituir un archivo ya verificado.
        with read_catalog(destination):
            return
    # El temporal comparte volumen con el destino. Un error deja intacta la versión publicada.
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        temporary = Path(folder) / 'catalog.sqlite3'
        with closing(sqlite3.connect(temporary)) as db, db:
            _write(db, summary, detail)
        with read_catalog(temporary):
            pass  # Verifica la integridad física y la huella del contenido canónico.
        # Publicación atómica sin sobrescritura si otro proceso acaba de crear el destino.
        if os.name == 'nt':
            os.rename(temporary, destination)
        else:
            os.link(temporary, destination)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path, help='Directorio externo de la entrega 4.1.')
    parser.add_argument('destination', type=Path, nargs='?', default=catalog_path(),
                        help='Catálogo SQLite externo. Por defecto se usa EUROSAT_CATALOG.')
    args = parser.parse_args()
    try:
        import_catalog(args.package, args.destination)
    except (OSError, sqlite3.Error) as exc:
        parser.error(f'No se pudo leer el paquete o publicar el catálogo ({type(exc).__name__}). '
                     'Compruebe la ubicación, los permisos y el espacio disponible.')
    except (ValidationError, KeyError, TypeError):
        parser.error('El paquete no cumple el esquema de la entrega 4.1.')
    except ValueError as exc:
        parser.error(str(exc))
    print(f'Catálogo 4.1 verificado | SHA-256 del inventario {INVENTORY_SHA256}')


if __name__ == '__main__':
    main()
