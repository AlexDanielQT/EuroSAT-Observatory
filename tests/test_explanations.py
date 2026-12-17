"""Explicaciones efímeras sobre R2 real y un historial desechable por prueba."""
import asyncio
import base64
from datetime import datetime, timedelta
from hashlib import sha256
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import UUID

import numpy as np
from PIL import Image
import torch

from backend import gradcam, main
from backend.assets.clasificador import decode_image
from backend.config import LIMIT
from test_api import request


URL = '/api/explanations'
EXAMPLES = json.loads(Path(__file__).with_name('validation_r2.json').read_text(encoding='utf-8'))['examples']


async def explain(data, target=None, **options):
    form = () if target is None else [('target_id', str(target))]
    return await request('POST', URL, [('privado.jpg', data)], field='file', form=form, **options)


class ExplanationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(main, 'DB', Path(folder) / 'explanations.sqlite3'))
        await self.enterAsyncContext(main.lifespan(main.app))
        self.state = main.app.state
        self.files = [(main.ASSETS / ex['file']).read_bytes() for ex in EXAMPLES]

    def tearDown(self):
        self.assertFalse(self.state.model.layer4._forward_hooks)

    def png(self, uri):
        prefix, encoded = uri.split(',', 1)
        self.assertEqual(prefix, 'data:image/png;base64')
        with Image.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as image:
            image.load()
            self.assertEqual((image.format, image.mode, image.size), ('PNG', 'RGB', (64, 64)))
            self.assertFalse(image.info)
            return np.array(image)

    async def test_default_target_parity_and_no_repository_access(self):
        ids = set()
        for example, data in zip(EXAMPLES, self.files, strict=True):
            with self.subTest(file=example['file']):
                status, prediction = await request('POST', '/api/predict', [('test.jpg', data)], field='file')
                self.assertEqual(status, 200)
                headers = {}
                with patch.object(self.state.repository, 'connect', side_effect=AssertionError('SQLite')):
                    status, result = await explain(data, response_headers=headers)
                self.assertEqual(status, 200)
                self.assertEqual(headers['cache-control'], 'no-store')
                ids.add(UUID(result['analysis_id']))
                self.assertEqual(datetime.fromisoformat(result['created']).utcoffset(), timedelta(0))
                self.assertEqual((result['schema_version'], result['origin']), (1, 'local_inference'))
                self.assertNotIn('filename', result)
                self.assertEqual(result['input_sha256'], sha256(data).hexdigest())
                self.assertEqual(result['pixel_sha256'], example['pixel_sha256'])
                self.assertEqual(result['provenance'], prediction['provenance'])
                self.assertEqual(result['scores'], prediction['scores'])
                self.assertEqual(result['winner_id'], example['top1'])
                self.assertEqual(result['target_id'], result['winner_id'])
                for score in result['scores']:
                    self.assertAlmostEqual(score['score'], example['scores'][score['class_id']], delta=1e-6)
                self.assertEqual((result['method'], result['layer']), ('Grad-CAM', 'layer4'))
                self.assertEqual((result['native_shape'], result['shape']), ([7, 7], [64, 64]))
                self.assertEqual(result['normalization'], 'minmax')
                self.assertIs(result['constant'], False)
                values = np.asarray(result['values'], dtype=np.float32)
                self.assertEqual(values.shape, (64, 64))
                self.assertTrue(np.isfinite(values).all() and values.min() >= 0 and values.max() <= 1)
                rgb = self.png(result['original'])
                np.testing.assert_array_equal(rgb, decode_image(data))
                self.assertEqual(result['gradcam'], prediction['gradcam'])
                self.assertEqual(gradcam.compose_gradcam(rgb, values), result['gradcam'])
                self.png(result['gradcam'])
        self.assertEqual(len(ids), 10)
        self.assertEqual(len(main.history()), 10)

    async def test_physical_exif6_pixels_and_target_zero(self):
        rgb = decode_image(self.files[1])
        exif = Image.Exif()
        exif[274] = 6
        buf = io.BytesIO()
        Image.fromarray(rgb).save(buf, format='PNG', exif=exif)
        data = buf.getvalue()
        status, result = await explain(data, 0)
        self.assertEqual(status, 200)
        self.assertEqual(result['input_sha256'], sha256(data).hexdigest())
        self.assertEqual(result['pixel_sha256'], sha256(rgb.tobytes()).hexdigest())
        np.testing.assert_array_equal(self.png(result['original']), rgb)
        self.assertEqual((result['winner_id'], result['target_id']), (1, 0))
        expected = gradcam.compute_gradcam(self.state.model, self.state.info, rgb, 0)
        np.testing.assert_array_equal(result['values'], expected.values)
        self.assertEqual(result['gradcam'], gradcam.compose_gradcam(rgb, expected.values))
        status, winner = await explain(self.files[1])
        self.assertEqual(status, 200)
        self.assertEqual(result['scores'], winner['scores'])
        self.assertNotEqual(result['values'], winner['values'])
        self.assertEqual(main.history(), [])

    async def test_invalid_fields_and_image_limits_before_inference(self):
        data = self.files[0]
        file = ('test.jpg', data)
        wrong = io.BytesIO()
        Image.new('RGBA', (64, 64)).save(wrong, 'PNG')
        cases = [
            ('file', [], (), ''),
            ('file', [file, file], (), ''),
            ('file', [('corrupto.jpg', b'bad')], (), ''),
            ('file', [('alfa.png', wrong.getvalue())], (), ''),
            ('file', [('grande.jpg', data.ljust(LIMIT + 1, b'\0'))], (), ''),
            ('target_id', [file], [('target_id', '0'), ('target_id', '2')], ''),
            ('target_id', [file], (), '?target_id=99'),
            ('target_id', [file], [('target_id', '1')], '?target_id=0'),
            ('other', [file], [('other', '0')], ''),
            ('other', [file], (), '?other=0'),
            *(('target_id', [file], [('target_id', value)], '')
              for value in ('-1', '10', '1.5', '2.0', '', 'true', 'null', 'NaN')),
        ]
        with patch.object(main, 'predict', side_effect=AssertionError('predict')):
            for field, files, form, query in cases:
                with self.subTest(field=field, form=form, query=query):
                    headers = {}
                    status, body = await request('POST', URL + query, files, field='file',
                                                 form=form, response_headers=headers)
                    self.assertEqual(status, 422)
                    self.assertEqual(headers['cache-control'], 'no-store')
                    self.assertEqual(body['issues'][0]['field'], field)
                    self.assertEqual(body['detail'], body['issues'][0]['message'])
            # El parser multipart limita los campos de texto antes de validar su contenido.
            status, body = await explain(data, 'x' * (1024 * 1024 + 1))
            self.assertEqual(status, 400)
            self.assertIn('multipart/form-data', body['detail'])
        status, result = await explain(data.ljust(LIMIT, b'\0'), 9)
        self.assertEqual((status, result['target_id']), (200, 9))
        self.assertEqual(main.history(), [])

    async def test_failure_cleanup_and_recovery(self):
        for where, attr, failure, code in [
            (torch.autograd, 'grad', RuntimeError('private path'), 500),
            (self.state.inference, 'explain', OSError('private path'), 503),
        ]:
            with self.subTest(code=code), patch.object(where, attr, side_effect=failure):
                headers = {}
                status, body = await explain(self.files[0], response_headers=headers)
                self.assertEqual(status, code)
                self.assertEqual(headers['cache-control'], 'no-store')
                self.assertNotIn('private path', body['detail'])
                self.assertFalse(self.state.model.layer4._forward_hooks)
        self.assertEqual((await explain(self.files[1]))[0], 200)
        self.assertEqual(main.history(), [])

    async def test_parallel_predictions_and_explanations(self):
        async def predict(index):
            return await request('POST', '/api/predict', [('test.jpg', self.files[index])], field='file')

        compute = gradcam.compute_gradcam

        def fail_target_four(model, info, rgb, class_id):
            if class_id == 4:
                with patch.object(torch.autograd, 'grad', side_effect=RuntimeError('gradiente')):
                    return compute(model, info, rgb, class_id)
            return compute(model, info, rgb, class_id)

        calls = [(0, 1), (1, 0), (8, 9), (0, None)]
        serial = [await explain(self.files[index], target) for index, target in calls]
        winners = {index: await explain(self.files[index]) for index in {0, 1, 8}}
        with patch.object(gradcam, 'compute_gradcam', side_effect=fail_target_four):
            failed, *parallel = await asyncio.gather(explain(self.files[7], 4), *(
                operation for index, target in calls
                for operation in (predict(index), explain(self.files[index], target))
            ))
        self.assertEqual(failed[0], 500)
        for i, (index, target) in enumerate(calls):
            with self.subTest(index=index, target=target):
                status, prediction = parallel[2*i]
                self.assertEqual(status, 200)
                status, result = parallel[2*i + 1]
                self.assertEqual(status, 200)
                self.assertEqual(serial[i][0], 200)
                self.assertEqual(result['scores'], prediction['scores'])
                self.assertEqual(result['pixel_sha256'], EXAMPLES[index]['pixel_sha256'])
                self.assertEqual(result['target_id'], index if target is None else target)
                for field in ('values', 'gradcam', 'original', 'scores'):
                    self.assertEqual(result[field], serial[i][1][field])
                self.assertEqual(prediction['gradcam'], winners[index][1]['gradcam'])
        self.assertEqual(len(main.history()), len(calls))
