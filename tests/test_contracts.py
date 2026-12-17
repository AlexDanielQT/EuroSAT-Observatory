"""Contratos públicos de la API con SQLite temporal y datos de validación."""
import asyncio
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlencode
import uuid

from backend import main
from test_api import request


class ContractTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(main, 'DB', Path(folder)/'contracts.sqlite3'))
        await self.enterAsyncContext(main.lifespan(main.app))
        self.files = [(name, (main.ASSETS/'ejemplos'/name).read_bytes())
                      for name in ('AnnualCrop.jpg', 'Forest.jpg', 'River.jpg')]

    async def test_openapi_contracts(self):
        status, spec = await request('GET', '/openapi.json')
        self.assertEqual(status, 200)
        paths = spec['paths']
        legacy = {'/api/' + p for p in (
            'model', 'examples', 'metrics', 'predict', 'batch', 'history', 'history/{id}')}
        lab = {'/api/' + p for p in (
            'experiments', 'experiments/{run_key}', 'experiments/{run_key}/curves',
            'evaluations/{evaluation_id}/confusion', 'evaluations/{evaluation_id}/predictions')}
        geo = {'/api/geo/' + path for path in ('status', 'selection', 'catalog', 'acquire')}
        scenes = {'/api/scenes' + path for path in ('', '/preview', '/example', '/{job_id}',
                                                    '/{job_id}/cancel', '/{job_id}/cells/{row}/{col}')}
        self.assertEqual(set(paths), legacy | lab | geo | scenes | {'/api/explanations'})
        for path in lab:
            self.assertEqual(set(paths[path]), {'get'})
            responses = paths[path]['get']['responses']
            self.assertIn('X-Catalog-Version', responses['200']['headers'])
            self.assertEqual(responses['404']['content']['application/json']['schema']['$ref'],
                             '#/components/schemas/ErrorResponse')
        samples = paths['/api/evaluations/{evaluation_id}/predictions']['get']
        self.assertEqual(set(samples['responses']['200']['headers']),
                         {'X-Catalog-Version', 'X-Total-Count', 'X-Next-Cursor'})
        fields = {p['name']: p['schema'] for p in samples['parameters']}
        self.assertEqual(set(fields), {'evaluation_id', 'limit', 'cursor', 'true_id', 'pred_id', 'errors_only'})
        self.assertEqual((fields['limit']['minimum'], fields['limit']['maximum']), (1, 200))
        for path, operations in paths.items():
            for operation in operations.values():
                with self.subTest(path=path):
                    responses = operation['responses']
                    success = responses['200']['content']['application/json']['schema']
                    self.assertTrue(success.get('$ref') or success.get('items'))
                    for code in ('422', '500', '503'):
                        error = responses[code]['content']['application/json']['schema']
                        self.assertEqual(error['$ref'], '#/components/schemas/ErrorResponse')
        history = paths['/api/history']['get']
        self.assertIn('X-Next-Cursor', history['responses']['200']['headers'])
        params = {p['name']: p['schema'] for p in history['parameters']}
        self.assertEqual(params['limit']['maximum'], 200)
        self.assertEqual(params['limit']['minimum'], 1)
        self.assertIn('cursor', params)
        for route, field in [('predict','file'), ('batch','files')]:
            op = paths['/api/'+route]['post']
            schema = op['requestBody']['content']['multipart/form-data']['schema']
            fields = spec['components']['schemas'][schema['$ref'].rsplit('/',1)[1]]
            self.assertIn(field, fields['required'])
        self.assertIn('409', paths['/api/batch']['post']['responses'])
        self.assertIn('provenance', spec['components']['schemas']['Prediction']['required'])
        self.assertNotIn('provenance', spec['components']['schemas']['HistoryEntry']['required'])

        self.assertEqual(set(paths['/api/explanations']), {'post'})
        op = paths['/api/explanations']['post']
        self.assertNotIn('parameters', op)
        self.assertTrue(op['requestBody']['required'])
        schema = op['requestBody']['content']['multipart/form-data']['schema']
        self.assertEqual(schema['$ref'], '#/components/schemas/ExplanationRequest')
        schemas = spec['components']['schemas']
        upload = schemas['ExplanationRequest']
        self.assertEqual(upload['required'], ['file'])
        self.assertFalse(upload['additionalProperties'])
        self.assertEqual(set(upload['properties']), {'file', 'target_id'})
        self.assertEqual(upload['properties']['file']['format'], 'binary')
        target = upload['properties']['target_id']['anyOf'][0]
        self.assertEqual((target['type'], target['minimum'], target['maximum']), ('integer', 0, 9))
        responses = op['responses']
        self.assertEqual(responses['400']['content']['application/json']['schema']['$ref'],
                         '#/components/schemas/ErrorResponse')
        self.assertEqual(responses['200']['headers']['Cache-Control']['schema']['const'], 'no-store')
        self.assertEqual(responses['200']['content']['application/json']['schema']['$ref'],
                         '#/components/schemas/Explanation')
        result = schemas['Explanation']
        self.assertEqual(set(result['required']), {
            'schema_version', 'analysis_id', 'created', 'origin', 'input_sha256', 'pixel_sha256',
            'provenance', 'scores', 'winner_id', 'target_id', 'method', 'layer', 'native_shape',
            'shape', 'normalization', 'constant', 'values', 'gradcam', 'original',
        })
        fields = result['properties']
        self.assertEqual(set(fields), set(result['required']))
        self.assertEqual(fields['scores']['items']['$ref'], '#/components/schemas/Score')
        self.assertEqual(set(schemas['Score']['required']), {'class_id', 'class', 'label', 'score'})
        for array in (fields['values'], fields['values']['items']):
            self.assertEqual((array['minItems'], array['maxItems']), (64, 64))
        scalar = fields['values']['items']['items']
        self.assertEqual((scalar['type'], scalar['minimum'], scalar['maximum']), ('number', 0, 1))

    async def test_pagination_with_ties_over_200_and_legacy_records(self):
        # JSON de la forma pública anterior, sin procedencia. IDs deterministas de ensayo.
        scores = [dict(class_id=i, label=name, score=float(i==0),
                       **{'class':main.app.state.info['labels'][i]})
                  for i, name in enumerate(main.app.state.info['labels_es'])]
        rows = [dict(id=str(uuid.UUID(int=i)), created=f'2026-01-0{1+i%3}T00:00:00+00:00',
                     filename=f'patch-{i}.jpg', scores=scores, latency_ms=1.0, gradcam=None)
                for i in range(457)]
        with closing(main.connect()) as con, con:
            con.executemany('INSERT INTO history VALUES (?,?,?,?)', [
                (r['id'], r['created'], r['filename'], json.dumps(r)) for r in rows])
        expected = sorted(rows, key=lambda r:(r['created'], r['id']), reverse=True)
        for limit in (200, 37):
            received = []
            query = {} if limit == 200 else {'limit': limit}
            while True:
                headers = {}
                status, page = await request('GET','/api/history?' + urlencode(query),
                                             response_headers=headers)
                self.assertEqual(status, 200)
                self.assertEqual(len(page), min(limit, len(expected)-len(received)))
                received.extend(page)
                self.assertLessEqual(len(received), len(expected))
                if 'x-next-cursor' not in headers:
                    break
                self.assertTrue(page)
                query['cursor'] = headers['x-next-cursor']
            self.assertEqual(received, expected)
            self.assertEqual(len({row['id'] for row in received}), len(rows))
            self.assertTrue(all('provenance' not in row for row in received))

    async def test_field_errors_and_storage_failure(self):
        cases = [
            ('GET','history?limit=0','limit',{}),
            ('GET','history?limit=201','limit',{}),
            ('GET','history?cursor=bad','cursor',{}),
            ('POST','predict','file',{}),
            ('POST','predict','file',dict(files=[('bad.jpg',b'bad')],field='file')),
            ('POST','predict?explain=maybe','explain',dict(files=self.files[:1],field='file')),
            ('POST','batch','files',dict(files=self.files*5)),
            ('POST','batch','Idempotency-Key',dict(files=self.files,key='bad')),
        ]
        for method, path, field, options in cases:
            with self.subTest(path=path,field=field):
                status, body = await request(method, '/api/'+path, **options)
                self.assertEqual(status, 422)
                self.assertIsInstance(body['detail'], str)
                self.assertEqual(body['issues'][0]['field'], field)
                self.assertTrue(body['issues'][0]['message'])
        with patch.object(main.app.state.repository,'page',side_effect=sqlite3.Error('private path')):
            status, body = await request('GET','/api/history')
            self.assertEqual(status, 503)
            self.assertNotIn('private path', body['detail'])
        self.assertEqual(main.history(), [])

    async def test_phase_one_receipt_with_accented_filename(self):
        # Control calculado independientemente con la implementación original de register_batch y River.jpg.
        digest = '8dff1ee42d23cd7b1752fca3cffa90fd5d67e0efb797acce1b7efc216f992149'
        key = str(uuid.uuid4())
        files = [('Ríos.jpg', self.files[2][1])]
        _, entry = await request('POST', '/api/predict?explain=false', files, field='file')
        del entry['provenance']
        with closing(main.connect()) as con, con:
            con.execute('UPDATE history SET result=? WHERE id=?', (json.dumps(entry), entry['id']))
            con.execute('INSERT INTO batches VALUES (?,?)', (key,digest))
            con.execute('INSERT INTO batch_items VALUES (?,0,?)', (key,entry['id']))
        with patch.object(main, 'predict', side_effect=AssertionError('unexpected inference')):
            status, rows = await request('POST', '/api/batch', files, key)
        self.assertEqual(status, 200)
        self.assertEqual(rows, [{'ok':True, 'result':entry}])
        self.assertEqual(main.history(), [entry])

    async def test_provenance_concurrent_maps_and_legacy_batch_replay(self):
        info = main.app.state.info
        expected = {k:info[k] for k in ('model_id','seed','best_epoch','run_id',
                                           'experiment_id','checkpoint_sha256')}
        key = str(uuid.uuid4())
        _, batch = await request('POST','/api/batch', self.files, key)
        self.assertTrue(all(b['result']['provenance']==expected for b in batch))
        serial = [await request('POST','/api/predict',[file],field='file') for file in self.files]
        parallel = await asyncio.gather(*(request('POST','/api/predict',[file],field='file')
                                          for file in self.files))
        for idx, (status, result) in enumerate(parallel):
            self.assertEqual(status, 200)
            self.assertEqual(result['provenance'], expected)
            self.assertEqual(result['scores'], batch[idx]['result']['scores'])
            self.assertEqual(result['gradcam'], serial[idx][1]['gradcam'])
        self.assertFalse(main.app.state.model.layer4._forward_hooks)
        _, history = await request('GET','/api/history')
        self.assertEqual(len(history), 9)
        self.assertTrue(all(r['provenance']==expected and r['gradcam'] is None for r in history))
        old = batch[0]['result']
        del old['provenance']
        with closing(main.connect()) as con, con:
            con.execute('UPDATE history SET result=? WHERE id=?',(json.dumps(old), old['id']))
        with patch.object(main, 'predict', side_effect=AssertionError('unexpected inference')):
            self.assertEqual(await request('POST','/api/batch',self.files,key), (200,batch))
        self.assertEqual(len(main.history()), 9)
