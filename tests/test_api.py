"""Ejecuta FastAPI y el modelo real con una base SQLite efímera por prueba."""
import asyncio
from contextlib import closing
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

from backend import main


async def request(method, path, files=(), key=None, field='files', *, response_headers=None, form=()):
    path, _, query = path.partition('?')
    boundary = uuid.uuid4().hex
    body = bytearray()
    headers = []
    for name, data in files:
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"; '
                    f'filename="{name}"\r\nContent-Type: image/jpeg\r\n\r\n'.encode())
        body.extend(data + b'\r\n')
    for name, value in form:
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'
                    f'{value}\r\n'.encode())
    if files or form:
        body.extend(f'--{boundary}--\r\n'.encode())
        headers.append((b'content-type', f'multipart/form-data; boundary={boundary}'.encode()))
    if key:
        headers.append((b'idempotency-key', key.encode()))
    scope = dict(type='http', asgi={'version': '3.0', 'spec_version': '2.4'},
                 method=method, path=path, scheme='http', query_string=query.encode(), headers=headers,
                 http_version='1.1', server=('localhost', 80), client=('127.0.0.1', 12345))
    events = []

    async def send(event):
        events.append(event)

    async def receive():
        return {'type': 'http.request', 'body': bytes(body), 'more_body': False}

    await main.app(scope, receive, send)
    if response_headers is not None:
        response_headers.update({k.decode().lower(): v.decode() for k, v in events[0]['headers']})
    return events[0]['status'], json.loads(b''.join(e['body'] for e in events[1:]))


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(main, 'DB', Path(temp)/'test.sqlite3'))
        await self.enterAsyncContext(main.lifespan(main.app))
        self.files = [(name, (main.ASSETS/'ejemplos'/name).read_bytes())
                      for name in ('AnnualCrop.jpg', 'Forest.jpg', 'River.jpg')]
        self.key = str(uuid.uuid4())

    async def test_a05_rollback_and_retry(self):
        with closing(main.connect()) as con:
            con.execute("""CREATE TRIGGER fail_second BEFORE INSERT ON history
                WHEN NEW.filename='Forest.jpg' BEGIN SELECT RAISE(ABORT, 'simulated'); END""")
        status, first = await request('POST', '/api/batch', self.files, self.key)
        self.assertEqual(status, 200)
        self.assertEqual([r['ok'] for r in first], [True, False, True])
        self.assertTrue(first[1]['retryable'])
        self.assertEqual(first[1]['code'], 503)
        self.assertEqual(len(main.history()), 2)
        with closing(main.connect()) as con:
            con.execute('DROP TRIGGER fail_second')
        with patch.object(main, 'predict', wraps=main.predict) as predict:
            _, second = await request('POST', '/api/batch', self.files, self.key)
            self.assertEqual(predict.call_count, 1)
        self.assertTrue(all(r['ok'] for r in second))
        self.assertEqual(first[0], second[0])
        self.assertEqual(first[2], second[2])
        self.assertEqual(len(main.history()), 3)
        self.assertTrue(all(x['gradcam'] is None for x in main.history()))
        self.assertEqual(await request('POST', '/api/batch', self.files, self.key), (200, second))
        for changed in (self.files[::-1], [('AnnualCrop.jpg', self.files[1][1]), *self.files[1:]]):
            self.assertEqual((await request('POST', '/api/batch', changed, self.key))[0], 409)
        await request('DELETE', '/api/history/' + first[0]['result']['id'])
        _, after_delete = await request('POST', '/api/batch', self.files, self.key)
        self.assertEqual(after_delete[0]['code'], 410)
        self.assertEqual(len(main.history()), 2)

    async def test_concurrent_duplicate_requests(self):
        responses = await asyncio.gather(*(
            request('POST', '/api/batch', self.files[:1] * 2, self.key) for _ in range(2)))
        self.assertEqual(responses[0], responses[1])
        self.assertEqual(len(main.history()), 2)
        self.assertNotEqual(*[row['result']['id'] for row in responses[0][1]])

    async def test_existing_endpoints_and_mixed_batch(self):
        for path, length in [('metrics', 8), ('examples', 10), ('history', 0)]:
            status, body = await request('GET', '/api/' + path)
            self.assertEqual((status, len(body)), (200, length))
        self.assertEqual((await request('GET', '/api/model'))[1]['model_id'], 'R2')
        status, single = await request('POST', '/api/predict', self.files[:1], field='file')
        self.assertEqual(status, 200)
        self.assertTrue(single['gradcam'].startswith('data:image/png;base64,'))
        status, batch = await request('POST', '/api/batch', [self.files[0], ('bad.jpg', b'bad')])
        self.assertEqual(status, 200)
        self.assertEqual(batch[0]['result']['scores'], single['scores'])
        self.assertFalse(batch[1]['retryable'])
        self.assertEqual(batch[1]['code'], 422)
        self.assertEqual((await request('POST', '/api/batch', self.files * 5))[0], 422)
        self.assertEqual(len(main.history()), 2)
