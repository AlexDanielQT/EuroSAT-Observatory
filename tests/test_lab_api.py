"""Catálogo externo en directorios efímeros. EUROSAT_RESOURCES activa el ensayo de la entrega completa."""
import asyncio
from contextlib import closing
import errno
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

from backend import lab_import
from backend.lab_catalog import INVENTORY_SHA256, content_sha256, read_catalog
from test_api import request


TEST = '/api/evaluations/R2-2-test/'
VAL = '/api/evaluations/R2-2-val/'


def synthetic_catalog(path: Path) -> str:
    """Cada grupo tiene 217 filas, con errores en las posiciones pares."""
    splits = dict(train=0, val=217, test=217)
    runs = [dict(model_id='R2', run_key=f'R2-{seed}', seed=seed, deployed=seed == 2, detail=seed == 2,
                 evaluation_ids={}, transform={}, hyperparameters={}, model_bytes=0, representative=seed == 2,
                 run_id='abc', experiment_id='def', checkpoint_sha256='a' * 64, best_epoch=18,
                 val={}, test={}) for seed in (0, 2)]
    aggregate = dict(mean={}, std={})
    system = dict(model_id='R2', name='Ensayo', n=2, parameters=0, size=0,
                  val=aggregate, test=aggregate, latencies=[])
    summary = dict(systems=[system], runs=runs, sources={}, counts=splits, evaluation_run_id='ghi',
                   decision_run_id='jkl', policy={})
    epochs = [dict(epoch=i, train_loss=1., train_accuracy=0., val_loss=1., val_accuracy=0.,
                   val_f1_macro=0., seconds=1., peak_gpu_bytes=1) for i in range(1, 21)]
    rows = [dict(sample_id=f'{i:064x}', true_id=0, pred_id=1 - i % 2, confidence=1.,
                 scores=[float(i % 2), float(1 - i % 2)] + [0.] * 8) for i in range(217)]
    counts = [[108, 109] + [0] * 8] + [[0] * 10 for _ in range(9)]
    categories = [dict(class_id=i, support=sum(row), correct=row[i], errors=sum(row) - row[i],
                       precision=0., recall=0., f1=0.) for i, row in enumerate(counts)]
    detail = dict(predictions=rows, counts=counts, support=list(map(sum, counts)),
                  categories=categories, calibration=[])
    with patch.object(lab_import, 'SPLITS', splits), closing(sqlite3.connect(path)) as db, db:
        lab_import._write(db, summary, dict(curves=epochs, val=detail, test=detail))
        return content_sha256(db)


class LabAPI(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = self.folder / 'catálogo de ensayo.sqlite3'
        self.enterContext(patch.dict(os.environ, EUROSAT_CATALOG=str(self.path)))

    def install(self):
        self.enterContext(patch('backend.lab_catalog.CONTENT_SHA256', synthetic_catalog(self.path)))

    async def test_absent_or_broken_catalog_is_isolated(self):
        for data in (None, b'private'):
            if data is not None:
                self.path.write_bytes(data)
            code, body = await request('GET', '/api/experiments')
            self.assertEqual(code, 503)
            self.assertIn('EUROSAT_CATALOG', body['detail'])
            self.assertNotIn(str(self.folder), body['detail'])
            self.assertEqual(self.path.exists(), data is not None)
            code, metrics = await request('GET', '/api/metrics')
            self.assertEqual((code, len(metrics)), (200, 8))
        with self.assertRaises((ValueError, sqlite3.Error)):
            lab_import.import_catalog(self.folder.parent / 'absent', self.path)
        self.assertEqual(self.path.read_bytes(), b'private')

    async def test_filters_unavailable_details_and_read_only(self):
        self.install()
        original = self.path.read_bytes()
        with read_catalog(self.path) as db:
            with self.assertRaises(sqlite3.OperationalError):
                db.execute('DELETE FROM predictions')
            self.assertEqual([r[2] for r in db.execute("PRAGMA index_info('by_cell')")],
                             ['evaluation_id', 'true_id', 'pred_id', 'sample_id'])
        code, data = await request('GET', '/api/experiments?model_id=R2&seed=0')
        self.assertEqual(code, 200)
        self.assertEqual([r['run_key'] for r in data['runs']], ['R2-0'])
        self.assertEqual(data['systems'][0]['n'], 2)
        for path in ('/api/experiments/unknown', '/api/experiments/R2-0/curves',
                     '/api/evaluations/R2-0-val/confusion', '/api/evaluations/unknown/predictions'):
            code, body = await request('GET', path)
            self.assertEqual(code, 404)
            self.assertTrue(body['detail'])
        for path in ('/api/experiments/R2-2', '/api/experiments/R2-2/curves',
                     VAL + 'confusion', TEST + 'predictions'):
            headers = {}
            code, body = await request('GET', path, response_headers=headers)
            self.assertEqual((code, headers.get('x-catalog-version')), (200, INVENTORY_SHA256))
            self.assertNotIn('predictions', body)
        self.assertEqual(self.path.read_bytes(), original)

    async def test_keyset_cursor_binds_split_filters_and_order(self):
        self.install()
        headers = {}
        path = TEST + 'predictions'
        code, first = await request('GET', path, response_headers=headers)
        self.assertEqual((code, len(first), headers['x-total-count']), (200, 200, '217'))
        cursor = headers['x-next-cursor']
        headers = {}
        code, rest = await request('GET', path + '?cursor=' + cursor, response_headers=headers)
        self.assertEqual((code, len(rest), headers['x-total-count']), (200, 17, '217'))
        self.assertNotIn('x-next-cursor', headers)
        self.assertEqual([r['sample_id'] for r in first + rest], [f'{i:064x}' for i in range(217)])
        for invalid in (VAL + 'predictions?cursor=' + cursor, path + '?cursor=' + cursor + 'A',
                        path + '?cursor=' + cursor + '&true_id=0', path + '?cursor=' + cursor + '&pred_id=1',
                        path + '?cursor=' + cursor + '&errors_only=true', path + '?cursor=bad'):
            code, body = await request('GET', invalid)
            self.assertEqual((code, body['issues'][0]['field']), (422, 'cursor'))
        for query, total in [('pred_id=0', 108), ('true_id=0&pred_id=1&errors_only=true', 109),
                             ('true_id=0&pred_id=0&errors_only=true', 0)]:
            headers = {}
            code, rows = await request('GET', path + '?' + query, response_headers=headers)
            self.assertEqual((code, len(rows), headers['x-total-count']), (200, total, str(total)))
            self.assertNotIn('x-next-cursor', headers)

    async def test_query_errors(self):
        for path in ('experiments?cursor=bad', 'experiments/R2-2/curves?split=test',
                     'experiments/R2-2?foo=true', 'evaluations/R2-2-test/confusion?split=val'):
            code, body = await request('GET', '/api/' + path)
            self.assertEqual(code, 422)
            self.assertIn('no admite', body['detail'])
        for field, value in [('limit', 0), ('limit', 201), ('true_id', -1), ('pred_id', 10),
                             ('errors_only', 'abc'), ('seed', -1), ('model_id', 'other')]:
            base = '/api/experiments' if field in ('seed', 'model_id') else TEST + 'predictions'
            code, body = await request('GET', base + '?' + urlencode({field: value}))
            self.assertEqual((code, body['issues'][0]['field']), (422, field))

    async def test_changed_or_truncated_catalog_rejected_after_initial_read(self):
        self.install()
        with patch('backend.lab_catalog.content_sha256', wraps=content_sha256) as digest:
            for _ in range(2):
                code, _ = await request('GET', '/api/experiments')
                self.assertEqual(code, 200)
            self.assertEqual(digest.call_count, 1)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('DELETE FROM predictions WHERE true_id=0')
        for path in ('/api/experiments', TEST + 'predictions'):
            status, body = await request('GET', path)
            self.assertEqual(status, 503)
            self.assertNotIn(str(self.folder), body['detail'])
        self.path.write_bytes(self.path.read_bytes()[:4096])
        code, _ = await request('GET', '/api/experiments')
        self.assertEqual(code, 503)

    def test_untrusted_inventory_and_history_destination(self):
        (self.folder / 'INVENTARIO.json').write_text('{}', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'INVENTARIO'):
            lab_import.verified_files(self.folder, {})
        with patch('backend.lab_catalog.DB', self.path), self.assertRaisesRegex(ValueError, 'historial'):
            lab_import.import_catalog(self.folder, self.path)
        self.assertFalse(self.path.exists())


@unittest.skipUnless(os.environ.get('EUROSAT_RESOURCES'), 'Sin paquete externo configurado')
class DeliveredCatalog(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = Path(os.environ['EUROSAT_RESOURCES'])
        cls.folder = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        cls.destination = cls.folder / 'catalog.sqlite3'
        cls.enterClassContext(patch.dict(os.environ, EUROSAT_CATALOG=str(cls.destination)))
        lab_import.import_catalog(cls.source, cls.destination)

    def test_reproducible_and_atomic(self):
        expected = sha256(self.destination.read_bytes()).digest()
        initial = self.destination.stat()
        lab_import.import_catalog(self.source, self.destination)
        self.assertTrue(os.path.samestat(initial, self.destination.stat()))
        with tempfile.TemporaryDirectory() as folder:
            replica = Path(folder) / 'replica.sqlite3'
            lab_import.import_catalog(self.source, replica)
            self.assertEqual(sha256(replica.read_bytes()).digest(), expected)
            concurrent = Path(folder) / 'concurrent.sqlite3'
            write_catalog = lab_import._write

            def concurrent_write(*args):
                write_catalog(*args)
                concurrent.write_bytes(b'independent file')

            with patch.object(lab_import, '_write', concurrent_write), self.assertRaises(FileExistsError):
                lab_import.import_catalog(self.source, concurrent)
            self.assertEqual(concurrent.read_bytes(), b'independent file')
            self.assertEqual(set(Path(folder).iterdir()), {replica, concurrent})
        self.assertEqual(sha256(self.destination.read_bytes()).digest(), expected)
        self.assertNotIn(b'.jpg', self.destination.read_bytes())

    def test_failed_writes_leave_no_published_or_temporary_database(self):
        original = sha256(self.destination.read_bytes()).digest()
        for failure in (OSError(errno.ENOSPC, 'disk full'), KeyboardInterrupt()):
            with self.subTest(failure=type(failure)), tempfile.TemporaryDirectory() as folder:
                with patch.object(lab_import, '_write', side_effect=failure), self.assertRaises(type(failure)):
                    lab_import.import_catalog(self.source, Path(folder) / 'new.sqlite3')
                self.assertEqual(list(Path(folder).iterdir()), [])
                self.assertEqual(sha256(self.destination.read_bytes()).digest(), original)

    async def test_concurrent_reads_do_not_mix_partitions(self):
        async def errors(prefix, count):
            status, items = await request('GET', prefix + 'predictions?errors_only=true')
            self.assertEqual((status, len(items)), (200, count))
            return {item['sample_id'] for item in items}

        results = await asyncio.gather(*(errors(prefix, n) for prefix, n in [(VAL, 48), (TEST, 65)] * 6))
        self.assertTrue(results[0].isdisjoint(results[1]))
        self.assertTrue(all(group == results[i % 2] for i, group in enumerate(results)))

    async def test_catalog_and_all_pages_match_matrices(self):
        code, catalog = await request('GET', '/api/experiments')
        self.assertEqual((code, len(catalog['systems']), len(catalog['runs'])), (200, 8, 20))
        self.assertEqual(catalog['catalog_version'], INVENTORY_SHA256)
        self.assertEqual([r['run_key'] for r in catalog['runs'] if r['detail']], ['R2-2'])
        self.assertNotIn('.jpg', json.dumps(catalog))
        for prefix, size, hits in ((VAL, 4054, 4006), (TEST, 4050, 3985)):
            code, matrix = await request('GET', prefix + 'confusion')
            self.assertEqual((code, matrix['n'], matrix['source']), (200, size, 'original'))
            counts = [[0] * 10 for _ in range(10)]
            last, cursor = '', ''
            while True:
                headers = {}
                status, rows = await request('GET', prefix + 'predictions' + cursor, response_headers=headers)
                self.assertEqual((status, headers['x-total-count']), (200, str(size)))
                self.assertTrue(0 < len(rows) <= 200)
                for sample in rows:
                    self.assertGreater(sample['sample_id'], last)
                    last = sample['sample_id']
                    self.assertAlmostEqual(sum(sample['scores']), 1, delta=1e-6)
                    counts[sample['true_id']][sample['pred_id']] += 1
                if 'x-next-cursor' not in headers:
                    break
                cursor = '?cursor=' + headers['x-next-cursor']
            self.assertEqual(counts, matrix['counts'])
            code, errors = await request('GET', prefix + 'predictions?errors_only=true')
            self.assertEqual((code, len(errors)), (200, size - hits))
