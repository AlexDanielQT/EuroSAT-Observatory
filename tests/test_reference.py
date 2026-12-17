"""Referencia previa a la estabilización. Nunca se recalcula el fichero de control."""
import base64
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
import torch

from backend import main
from backend.assets import clasificador as r2


REFERENCE = json.loads(Path(__file__).with_name('validation_r2.json').read_text(encoding='utf-8'))


class ReferenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        cls.model, cls.info = r2.load_classifier()

    def test_a03_catalog_and_metrics_utf8(self):
        with patch.object(main.app.state, 'info', self.info, create=True):
            actual = main.examples()
        catalog = json.loads((r2.BASE/'ejemplos.json').read_text(encoding='utf-8'))
        self.assertEqual([x['class_es'] for x in actual], self.info['labels_es'])
        self.assertEqual([x['class_es'] for x in actual], [x['class_es'] for x in catalog])
        self.assertEqual(actual[2]['class_es'], 'Vegetación herbácea')
        self.assertEqual(actual[8]['class_es'], 'Ríos')
        metrics = main.metrics()
        self.assertEqual(metrics[1]['name'], 'HOG + regresión logística')
        self.assertEqual(len(metrics), 8)
        canonical = json.dumps(metrics, sort_keys=True, separators=(',', ':')).encode()
        self.assertEqual(hashlib.sha256(canonical).hexdigest(),
                         '5c505908e0bfd362020d7bad58a715b4f6efad828407486b4e88810b415af1a4')

    def test_a06_scores_and_maps(self):
        self.assertEqual(self.info['checkpoint_sha256'], REFERENCE['checkpoint_sha256'])
        self.assertEqual(self.info['labels'], REFERENCE['labels'])
        self.assertEqual(len(REFERENCE['examples']), 10)
        for i, example in enumerate(REFERENCE['examples']):
            with self.subTest(file=example['file']):
                rgb = r2.decode_image((r2.BASE/example['file']).read_bytes())
                self.assertEqual(hashlib.sha256(rgb.tobytes()).hexdigest(), example['pixel_sha256'])
                scores = r2.predict(self.model, self.info, rgb)
                self.assertEqual(scores[0]['class_id'], example['top1'])
                self.assertEqual(scores[0]['class_id'], i)
                self.assertEqual(sorted(s['class_id'] for s in scores), list(range(10)))
                self.assertEqual(len(example['scores']), 10)
                for s in scores:
                    idx = s['class_id']
                    self.assertEqual(s['class'], REFERENCE['labels'][idx])
                    self.assertEqual(s['label'], self.info['labels_es'][idx])
                    self.assertAlmostEqual(s['score'], example['scores'][idx], delta=1e-6)
                overlay = main.gradcam(self.model, self.info, rgb, i)
                self.assertTrue(overlay.startswith('data:image/png;base64,'))
                with Image.open(io.BytesIO(base64.b64decode(overlay.split(',')[1]))) as image:
                    image.load()
                    self.assertEqual((image.format, image.mode, image.size), ('PNG', 'RGB', (64, 64)))
                self.assertFalse(self.model.layer4._forward_hooks)

    def test_a06_reject_drift_before_loading(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(torch, 'load') as load:
            base = Path(folder)
            for name in ('modelo.json', 'ejemplos.json'):
                shutil.copyfile(r2.BASE/name, base/name)
            with self.assertRaises(FileNotFoundError):
                r2.load_classifier(base)
            (base/'modelo.pt').write_bytes(b'invalid')
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                r2.load_classifier(base)
            for field in ('model_id', 'labels', 'labels_es', 'transform', 'checkpoint_sha256'):
                with self.subTest(field=field):
                    changed = copy.deepcopy(self.info)
                    if field.startswith('labels'):
                        changed[field].reverse()
                    elif field == 'transform':
                        changed[field]['normalization']['mean'][0] = 0
                    else:
                        changed[field] = 'invalid'
                    (base/'modelo.json').write_text(json.dumps(changed), encoding='utf-8')
                    with self.assertRaisesRegex(ValueError, 'Manifiesto'):
                        r2.load_classifier(base)
            shutil.copyfile(r2.BASE/'modelo.json', base/'modelo.json')
            shutil.copyfile(r2.BASE/'modelo.pt', base/'modelo.pt')
            (base/'ejemplos.json').write_text('[]', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'catálogo'):
                r2.load_classifier(base)
            shutil.copyfile(r2.BASE/'ejemplos.json', base/'ejemplos.json')
            (base/'ejemplos').mkdir()
            shutil.copyfile(r2.BASE/'ejemplos/Forest.jpg', base/'ejemplos/AnnualCrop.jpg')
            with self.assertRaisesRegex(ValueError, 'Píxeles'):
                r2.load_classifier(base)
            load.assert_not_called()
