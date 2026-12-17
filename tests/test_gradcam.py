"""Regresión de Grad-CAM contra los mapas y PNG capturados antes de la extracción."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import unittest
from unittest.mock import patch

import numpy as np
import PIL
from PIL import Image
import torch

from backend.assets import clasificador as r2
from backend.gradcam import compose_gradcam, compute_gradcam, gradcam, rgb_png


HERE = Path(__file__).parent
MAPS = json.loads((HERE / 'gradcam_r2.json').read_text(encoding='utf-8'))
SCORES = json.loads((HERE / 'validation_r2.json').read_text(encoding='utf-8'))


def png_bytes(uri: str) -> bytes:
    prefix, data = uri.split(',', 1)
    if prefix != 'data:image/png;base64':
        raise ValueError('Prefijo PNG incorrecto.')
    return base64.b64decode(data, validate=True)


class GradCAMTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.addClassCleanup(torch.set_num_threads, torch.get_num_threads())
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        cls.model, cls.info = r2.load_classifier()
        cls.rgb = r2.decode_image((r2.BASE / SCORES['examples'][0]['file']).read_bytes())

    def tearDown(self):
        self.assertFalse(self.model.layer4._forward_hooks)
        self.assertTrue(all(p.grad is None for p in self.model.parameters()))

    def test_scores_by_id_and_scalar_maps(self):
        self.assertEqual(self.info['checkpoint_sha256'], SCORES['checkpoint_sha256'])
        self.assertEqual(self.info['checkpoint_sha256'], MAPS['checkpoint_sha256'])
        self.assertEqual(self.info['labels'], SCORES['labels'])
        self.assertEqual(len(SCORES['examples']), 10)
        for i, example in enumerate(SCORES['examples']):
            with self.subTest(file=example['file']):
                rgb = r2.decode_image((r2.BASE / example['file']).read_bytes())
                scores = r2.predict(self.model, self.info, rgb)
                self.assertEqual(scores[0]['class_id'], example['top1'])
                self.assertEqual(sorted(s['class_id'] for s in scores), list(range(10)))
                self.assertEqual(len(example['scores']), 10)
                for score in scores:
                    expected = example['scores'][score['class_id']]
                    self.assertLessEqual(abs(score['score'] - expected), 1e-6)

                cam = compute_gradcam(self.model, self.info, rgb, example['top1'])
                self.assertIs(cam.constant, False)
                self.assertEqual(cam.native_shape, (7, 7))
                self.assertEqual(cam.values.shape, (64, 64))
                self.assertEqual(cam.values.dtype, np.float32)
                self.assertTrue(np.isfinite(cam.values).all())
                self.assertGreaterEqual(cam.values.min(), 0)
                self.assertLessEqual(cam.values.max(), 1)
                uri = compose_gradcam(rgb, cam.values)
                self.assertEqual(uri, gradcam(self.model, self.info, rgb, i))
                with Image.open(io.BytesIO(png_bytes(uri))) as image:
                    image.load()
                    self.assertEqual((image.format, image.mode, image.size), ('PNG', 'RGB', (64, 64)))
                self.assertFalse(self.model.layer4._forward_hooks)

    def test_exact_original_maps_and_png_in_reference_environment(self):
        environment = dict(system=platform.system(), machine=platform.machine(),
                           python=platform.python_version(), torch=torch.__version__,
                           numpy=np.__version__, pillow=PIL.__version__,
                           threads=torch.get_num_threads(), device=next(self.model.parameters()).device.type)
        differences = [key for key, value in environment.items() if value != MAPS[key]]
        if differences:
            self.skipTest('Paridad binaria limitada al entorno de referencia. Difiere ' + ', '.join(differences))

        archive = (HERE / 'gradcam_r2.npz').read_bytes()
        self.assertEqual(hashlib.sha256(archive).hexdigest(), MAPS['archive_sha256'])
        self.assertEqual(len(MAPS['examples']), 10)
        with np.load(io.BytesIO(archive), allow_pickle=False) as original:
            for i, entry in enumerate(MAPS['examples']):
                with self.subTest(file=entry['file']):
                    example = SCORES['examples'][i]
                    self.assertEqual(entry['target_id'], example['top1'])
                    self.assertEqual(entry['file'], example['file'])
                    data = (r2.BASE / entry['file']).read_bytes()
                    self.assertEqual(hashlib.sha256(data).hexdigest(), entry['input_sha256'])
                    rgb = r2.decode_image(data)
                    self.assertEqual(hashlib.sha256(rgb.tobytes()).hexdigest(), entry['pixel_sha256'])
                    baseline = original[f'map_{i}']
                    png = original[f'png_{i}'].tobytes()
                    self.assertEqual(hashlib.sha256(baseline.tobytes()).hexdigest(), entry['map_sha256'])
                    self.assertEqual(hashlib.sha256(png).hexdigest(), entry['png_sha256'])
                    cam = compute_gradcam(self.model, self.info, rgb, entry['target_id'])
                    np.testing.assert_array_equal(cam.values, baseline, strict=True)
                    self.assertEqual(cam.values.tobytes(), baseline.tobytes())
                    self.assertEqual(png_bytes(compose_gradcam(rgb, cam.values)), png)

    def test_alternative_target_and_invalid_ids(self):
        winner = compute_gradcam(self.model, self.info, self.rgb, 0)
        alternative = compute_gradcam(self.model, self.info, self.rgb, 1)
        self.assertFalse(np.array_equal(winner.values, alternative.values))
        self.assertEqual(r2.predict(self.model, self.info, self.rgb)[0]['class_id'], 0)
        for invalid in (-1, 10, True, 1.5):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                compute_gradcam(self.model, self.info, self.rgb, invalid)

    def test_constant_positive_activation_and_zero_range(self):
        class Uniform(torch.nn.Module):
            layer4 = torch.nn.Identity()

            def forward(self, x):
                activation = self.layer4(x.new_ones((1, 1, 7, 7), requires_grad=True))
                return activation.sum(dim=(2, 3)).repeat(1, 10)

        model = Uniform()
        cam = compute_gradcam(model, self.info, self.rgb, 0)
        self.assertIs(cam.constant, True)
        np.testing.assert_array_equal(cam.values, np.zeros((64, 64), dtype=np.float32), strict=True)
        self.assertEqual(compose_gradcam(self.rgb, cam.values), rgb_png(self.rgb))
        self.assertFalse(model.layer4._forward_hooks)

    def test_physical_pixels_without_exif(self):
        exif = Image.Exif()
        exif[274] = 6
        buf = io.BytesIO()
        Image.fromarray(self.rgb).save(buf, format='PNG', exif=exif)
        physical = r2.decode_image(buf.getvalue())
        with Image.open(io.BytesIO(png_bytes(rgb_png(physical)))) as original:
            np.testing.assert_array_equal(np.asarray(original), self.rgb)
            self.assertFalse(original.info)

    def test_failed_gradient_releases_hook_and_allows_next_calculation(self):
        with patch.object(torch.autograd, 'grad', side_effect=RuntimeError('gradiente')):
            with self.assertRaisesRegex(RuntimeError, 'gradiente'):
                compute_gradcam(self.model, self.info, self.rgb, 0)
        self.assertFalse(self.model.layer4._forward_hooks)
        self.assertFalse(compute_gradcam(self.model, self.info, self.rgb, 0).constant)

    def test_nonfinite_gradient_must_not_become_a_constant_map(self):
        for value in (np.nan, np.inf, -np.inf):
            gradient = torch.full((1, 512, 7, 7), value)
            with self.subTest(value=value), patch.object(torch.autograd, 'grad', return_value=(gradient,)):
                with self.assertRaisesRegex(ValueError, 'no finitas'):
                    compute_gradcam(self.model, self.info, self.rgb, 0)
                self.assertFalse(self.model.layer4._forward_hooks)

    def test_composition_rejects_invalid_maps(self):
        for value in (np.nan, np.inf, -np.inf, -0.1, 1.1):
            values = np.zeros((64, 64), dtype=np.float32)
            values[0, 0] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                compose_gradcam(self.rgb, values)
        with self.assertRaises(ValueError):
            compose_gradcam(self.rgb, np.zeros((64, 1), dtype=np.float32))
