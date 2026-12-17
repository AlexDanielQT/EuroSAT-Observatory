"""Escenas temporales con el motor R2 real y solo los ejemplos de validación."""
import asyncio
import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import tempfile
from threading import Event
from time import monotonic, sleep
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException
import numpy as np
from PIL import Image

from backend import main
from backend.assets.clasificador import decode_image
from backend.scenes import SceneService, SceneStart
from backend.scenes_images import MAX_FILE, MAX_MASK, decode, grid, png
from test_api import request


def rgb(width=64, height=64):
    return np.arange(width * height * 3, dtype=np.uint8).reshape(height, width, 3)


def read_uri(uri):
    return base64.b64decode(uri.split(',')[1], validate=True)


def select(preview):
    return SceneStart(scene_id=preview.scene_id, pixel_sha256=preview.pixel_sha256)


def wait(service, job):
    deadline = monotonic() + 20
    while job.status == 'running':
        if monotonic() >= deadline:
            raise TimeoutError('Trabajo sin confirmar.')
        sleep(.005)
        next_state = service.snapshot(job.job_id)
        assert next_state.revision >= job.revision
        assert sum(c.status == 'pending' for c in next_state.cells) <= sum(c.status == 'pending' for c in job.cells)
        job = next_state
    return job


async def post(path, body, headers):
    scope = dict(type='http', asgi={'version': '3.0', 'spec_version': '2.4'},
                 method='POST', path=path, scheme='http', query_string=b'', headers=headers,
                 http_version='1.1', server=('localhost', 80), client=('127.0.0.1', 12345))
    events = []

    async def receive():
        return {'type': 'http.request', 'body': body, 'more_body': False}

    async def send(event):
        events.append(event)

    await main.app(scope, receive, send)
    return events[0]['status'], dict(events[0]['headers']), json.loads(b''.join(e['body'] for e in events[1:]))


async def start(selection, key):
    headers = [(b'content-type', b'application/json'), (b'idempotency-key', str(key).encode())]
    return await post('/api/scenes', json.dumps(selection).encode(), headers)


class SceneImages(unittest.TestCase):
    def test_grid_geometry_and_edges(self):
        for size, count, remainder in [((64, 64), 1, 0), ((65, 64), 1, 64), ((128, 128), 4, 0),
                                      ((130, 129), 4, 386), ((2048, 2048), 1024, 0)]:
            with self.subTest(size=size):
                matrix = decode(png(rgb(*size)))
                cells = grid(matrix, None)
                self.assertEqual(len(cells), count)
                self.assertEqual(matrix.shape[0] * matrix.shape[1] - count * 4096, remainder)
                for i, cell in enumerate(cells):
                    self.assertEqual((cell.row, cell.col), divmod(i, size[0] // 64))
                    y, x = 64 * cell.row, 64 * cell.col
                    self.assertEqual(cell.pixel_sha256, sha256(matrix[y:y+64, x:x+64].tobytes()).hexdigest())

    def test_limits_and_incompatible_pixels(self):
        for data, mask in [
            (b'broken', False), (png(rgb(63)), False), (png(rgb(64, 2049)), False),
            (png(np.zeros((64, 64), dtype=np.uint8)), False),
            (png(np.zeros((64, 64, 4), dtype=np.uint8)), False),
            (png(rgb())[:-20], False), (png(rgb())[:-1], False), (png(rgb()), True),
            (png(np.full((64, 64), 6, dtype=np.uint8)), True),
        ]:
            with self.assertRaises(HTTPException) as problem:
                decode(data, mask=mask)
            self.assertEqual(problem.exception.status_code, 422)
        for limit, is_mask in [(MAX_FILE, False), (MAX_MASK, True)]:
            with self.assertRaises(HTTPException) as problem:
                decode(bytes(limit + 1), mask=is_mask)
            self.assertEqual(problem.exception.status_code, 413)
        with self.assertRaises(HTTPException):
            grid(rgb(65), np.zeros((64, 64), dtype=np.uint8))

    def test_physical_pixels_ignore_exif(self):
        exif = Image.Exif()
        exif[274] = 6
        data = BytesIO()
        Image.fromarray(rgb(128)).save(data, format='JPEG', exif=exif)
        with Image.open(BytesIO(data.getvalue())) as decoded:
            matrix = decode(data.getvalue())
            self.assertEqual(matrix.shape, (64, 128, 3))
            np.testing.assert_array_equal(matrix, np.asarray(decoded))


class SceneTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(main, 'DB', Path(folder) / 'scene.sqlite3'))
        await self.enterAsyncContext(main.lifespan(main.app))
        self.service = main.app.state.scenes

    async def asyncTearDown(self):
        self.assertEqual(main.history(), [])

    async def test_example_parity_and_live_contract(self):
        reference = json.loads(Path(__file__).with_name('validation_r2.json').read_text(encoding='utf-8'))
        status, preview = await request('POST', '/api/scenes/example')
        self.assertEqual((status, preview['width'], preview['height']), (200, 320, 128))
        rgb = decode(read_uri(preview['original']))
        self.assertEqual(sha256(rgb).hexdigest(), preview['pixel_sha256'])
        payload = {k: preview[k] for k in ('scene_id', 'pixel_sha256')}
        key = uuid4()
        status, headers, job = await start(payload, key)
        self.assertEqual(status, 202)
        self.assertEqual(headers[b'cache-control'], b'no-store')
        path = '/api/scenes/' + job['job_id']
        self.assertEqual(headers[b'location'].decode(), path)
        self.assertEqual((await start(payload, key))[2]['job_id'], job['job_id'])
        for _ in range(250):
            if job['status'] != 'running':
                break
            await asyncio.sleep(.03)
            status, job = await request('GET', path)
        self.assertEqual((status, job['status'], len(job['cells'])), (200, 'completed', 10))
        self.assertEqual(job, (await request('POST', path + '/cancel'))[1])
        self.assertEqual((await start(payload, key))[2], job)
        self.assertEqual((await start(payload, uuid4()))[0], 409)
        self.assertEqual((await request('GET', path + '/cells/0/5'))[0], 404)
        differences = []
        for entry, cell in zip(reference['examples'], job['cells'], strict=True):
            row, col = cell['row'], cell['col']
            status, result = await request('GET', f'{path}/cells/{row}/{col}')
            self.assertEqual((status, result['gradcam'], cell['status']), (200, None, 'ok'))
            self.assertEqual(result['provenance'], job['provenance'])
            self.assertEqual(result['pixel_sha256'], entry['pixel_sha256'])
            self.assertEqual(cell['pixel_sha256'], entry['pixel_sha256'])
            crop = decode_image(read_uri(result['original']))
            np.testing.assert_array_equal(crop, rgb[row*64:(row+1)*64, col*64:(col+1)*64])
            self.assertEqual(result['scores'], cell['scores'])
            self.assertEqual(main.predict(main.app.state.model, main.app.state.info, crop), cell['scores'])
            self.assertEqual(cell['scores'][0]['class_id'], entry['top1'])
            scores = sorted(cell['scores'], key=lambda s: s['class_id'])
            differences.extend(abs(score['score'] - expected)
                               for score, expected in zip(scores, entry['scores'], strict=True))
        self.assertEqual(len(differences), 100)
        self.assertLessEqual(max(differences), 1e-6)
        print('Escena R2, 100 puntuaciones, diferencia absoluta máxima:', max(differences))

    async def test_upload_and_rejection_before_start(self):
        data = png(rgb(130, 129))
        status, preview = await request('POST', '/api/scenes/preview', [('local.png', data)], field='file')
        self.assertEqual((status, preview['mask'], preview['metadata']), (200, None, None))
        self.assertEqual(sha256(data).hexdigest(), preview['input_sha256'])
        payload = {'scene_id': preview['scene_id'], 'pixel_sha256': '0' * 64}
        self.assertEqual((await start(payload, uuid4()))[0], 409)
        self.assertEqual((await start({**payload, 'url': 'unexpected'}, uuid4()))[0], 422)
        for files in [[('bad', b'bad')], [('a', data), ('b', data)]]:
            self.assertEqual((await request('POST', '/api/scenes/preview', files, field='file'))[0], 422)
        status, _ = await request('POST', '/api/scenes/preview', [('a', data)], field='file', form=[('mask', '')])
        self.assertEqual(status, 422)

    async def test_strict_mask_and_no_valid_cells(self):
        mask = np.zeros((64, 128), dtype=np.uint8)
        mask[0, :5] = [1, 2, 3, 4, 5]
        mask[63, 127] = 4
        body = b''
        for name, matrix in [('file', rgb(128)), ('mask', mask)]:
            body += (f'--test\r\nContent-Disposition: form-data; name="{name}"; '
                     f'filename="{name}.png"\r\nContent-Type: image/png\r\n\r\n').encode()
            body += png(matrix) + b'\r\n'
        status, _, preview = await post('/api/scenes/preview', body + b'--test--\r\n',
                                        [(b'content-type', b'multipart/form-data; boundary=test')])
        self.assertEqual(status, 200)
        self.assertEqual(preview['usable_fraction'], 1 - 6 / 8192)
        np.testing.assert_array_equal(decode(read_uri(preview['mask']), mask=True), mask)
        selection = SceneStart(scene_id=preview['scene_id'], pixel_sha256=preview['pixel_sha256'])
        with patch.object(main, 'predict') as predict:
            result = wait(self.service, self.service.start(selection, uuid4()))
        predict.assert_not_called()
        self.assertEqual(result.status, 'completed')
        self.assertEqual([c.status for c in result.cells], ['excluded', 'excluded'])
        self.assertEqual([len(c.reasons) for c in result.cells], [5, 1])
        self.assertFalse(any(c.scores for c in result.cells))
        with self.assertRaises(HTTPException):
            self.service.cell(result.job_id, 0, 0)

    async def test_gradcam_during_scene(self):
        # La escena comparte la exclusión mutua con Grad-CAM. Los hooks solo
        # pertenecen al parche solicitado explícitamente y no quedan registrados.
        data = (main.ASSETS / 'ejemplos' / 'River.jpg').read_bytes()
        selection = select(self.service.preview(png(rgb(512, 128))))
        with patch.object(main, 'gradcam', wraps=main.gradcam) as composed:
            first = self.service.start(selection, uuid4())
            status, explanation = await request('POST', '/api/explanations', [('river.jpg', data)], field='file')
            self.assertEqual(status, 200)
            result = wait(self.service, first)
            composed.assert_not_called()
        self.assertEqual(result.status, 'completed')
        self.assertEqual(explanation['winner_id'], 8)
        self.assertEqual(explanation['pixel_sha256'], sha256(decode_image(data)).hexdigest())
        self.assertFalse(main.app.state.model.layer4._forward_hooks)
        for cell in result.cells:
            self.assertEqual((cell.status, len(cell.scores)), ('ok', 10))

    async def test_failure_on_one_cell(self):
        selection = select(self.service.preview(png(rgb(128))))
        original = main.predict
        count = 0

        def flaky(*args):
            nonlocal count
            count += 1
            if count == 1:
                raise RuntimeError('secret')
            return original(*args)

        with patch.object(main, 'predict', side_effect=flaky):
            result = wait(self.service, self.service.start(selection, uuid4()))
        self.assertEqual(result.status, 'completed_with_errors')
        self.assertEqual([c.status for c in result.cells], ['failed', 'ok'])
        self.assertNotIn('secret', result.model_dump_json())

    async def test_cancel_last_patch_and_busy(self):
        selection = select(self.service.preview(png(rgb(128))))
        another = select(self.service.preview(png(rgb())))
        original = main.predict
        entered, release = Event(), Event()
        count = 0

        def pause(*args):
            nonlocal count
            count += 1
            if count == 2:
                entered.set()
                release.wait(10)
            return original(*args)

        key = uuid4()
        with patch.object(main, 'predict', side_effect=pause):
            try:
                first = self.service.start(selection, key)
                self.assertTrue(entered.wait(10))
                self.assertEqual(self.service.start(selection, key).job_id, first.job_id)
                for token, code in [(key, 409), (uuid4(), 429)]:
                    with self.assertRaises(HTTPException) as problem:
                        self.service.start(another, token)
                    self.assertEqual(problem.exception.status_code, code)
                cancelled = self.service.snapshot(first.job_id, cancel=True)
                self.assertEqual(cancelled.status, 'cancelled')
                self.assertEqual([c.status for c in first.cells], ['pending', 'pending'])
                self.assertEqual([c.status for c in cancelled.cells], ['ok', 'pending'])
                self.assertEqual(cancelled, self.service.snapshot(first.job_id, cancel=True))
            finally:
                release.set()
        for _ in range(200):
            if self.service._active is None:
                break
            await asyncio.sleep(.01)
        self.assertIsNone(self.service._active)
        self.assertEqual(self.service.start(selection, key), cancelled)
        self.assertEqual(wait(self.service, self.service.start(another, uuid4())).status, 'completed')

    async def test_memory_limits_expiration_and_restart(self):
        previews = [self.service.preview(png(rgb())) for _ in range(5)]
        with self.assertRaises(HTTPException) as problem:
            self.service.start(select(previews[0]), uuid4())
        self.assertEqual(problem.exception.status_code, 410)
        job = wait(self.service, self.service.start(select(previews[-1]), uuid4()))
        with patch('backend.scenes_service.monotonic', return_value=monotonic() + 1801):
            with self.assertRaises(HTTPException) as problem:
                self.service.snapshot(job.job_id)
            self.assertEqual(problem.exception.status_code, 410)
        restarted = SceneService(main.app.state.inference)
        self.addCleanup(restarted.close)
        with self.assertRaises(HTTPException):
            restarted.start(select(previews[1]), uuid4())
