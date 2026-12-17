"""Controles sintéticos y, con EUROSAT_RESOURCES, contraste local de R2."""
from hashlib import sha256
import json
import os
from pathlib import Path
import unittest

import numpy as np

from backend import lab_science as science


class DetailChecks(unittest.TestCase):
    def test_predictions_preserve_id_order_and_hide_source(self):
        header = 'path,y_true,y_pred,' + ','.join(f'p_{i}' for i in range(10)) + '\n'
        row = 'privado,2,1,0,0.5,0.5,0,0,0,0,0,0,0\n'
        counts = [[0] * 10 for _ in range(10)]
        counts[2][1] = 1
        samples = {'privado': (2, 'a' * 64)}

        def parse(body):
            return science._predictions((header + body).encode(), 'val', samples, counts)

        self.assertEqual(parse(row), [dict(sample_id='a' * 64, true_id=2, pred_id=1,
                                          confidence=.5, scores=[0., .5, .5] + [0.] * 7)])
        for invalid in ('', row * 2, row.replace('privado', 'otra_particion'),
                        row.replace(',2,1,', ',1,1,'), row.replace(',2,1,', ',2,2,'),
                        row.replace('0.5', 'nan'), row.replace('0.5', '0.6'),
                        row.replace('0.5,0.5', '1.1,-0.1')):
            with self.subTest(body=invalid), self.assertRaises(ValueError) as raised:
                parse(invalid)
            self.assertNotIn('privado', str(raised.exception))
        counts[2][1], counts[1][2] = 0, 1
        with self.assertRaises(ValueError):
            parse(row)

    def test_matrix_requires_both_axes_and_100_integer_counts(self):
        labels = list('ABCDEFGHIJ')
        data = 'clase,' + ','.join(labels) + '\n'
        data += ''.join(name + ',0' * 10 + '\n' for name in labels)
        self.assertEqual(science._matrix(data.encode(), 'val', labels), [[0] * 10] * 10)
        for bad in (data.replace('A,B', 'B,A'), data.replace('J,0', 'A,0'),
                    data.replace(',0', ',-1', 1), data.replace(',0', ',0.0', 1),
                    data.rstrip()[:-2]):
            with self.assertRaises(ValueError):
                science._matrix(bad.encode(), 'val', labels)

    def test_curves_do_not_fill_gaps_or_replace_best_epoch(self):
        rows = [f'{i},1,0,1,0,{int(i == 18)},2,3' for i in range(1, 21)]
        val = dict(epochs_completed=20, best_epoch=18, metrics=dict(loss=1, accuracy=0, f1_macro=1))

        def parse(body):
            data = '\n'.join([','.join(science.CURVE_FIELDS), *body])
            return science._curves(data.encode(), val)

        self.assertEqual(parse(rows)[17]['epoch'], 18)
        for bad in (rows[:-1], [rows[1], *rows[1:]], [rows[0].replace(',1,', ',inf,', 1), *rows[1:]]):
            with self.assertRaises(ValueError):
                parse(bad)
        val['best_epoch'] = 19
        with self.assertRaises(ValueError):
            parse(rows)

    def test_calibration_includes_one_and_preserves_empty_bins(self):
        header = 'bin,lower,upper,count,accuracy,confidence\n'
        data = header + ''.join(f'{i},{i/15},{(i+1)/15},0,,\n' for i in range(14))
        data += f'14,{14/15},1.0,1,1,1\n'
        metrics = dict(brier_multiclass=0., log_loss=0., ece_15=0.)
        records = [dict(true_id=9, scores=[0.] * 9 + [1.])]
        calibration = science._probability_metrics(records, metrics, data.encode())
        self.assertIsNone(calibration[0]['confidence'])
        self.assertIsNone(calibration[0]['accuracy'])
        self.assertEqual(calibration[-1]['count'], 1)
        for invalid in (data.replace('0,,', '0,0,0'), data.replace('1,1,1', '1,0,1'), header):
            with self.assertRaises(ValueError):
                science._probability_metrics(records, metrics, invalid.encode())
        for metric in metrics:
            with self.assertRaises(ValueError):
                science._probability_metrics(records, {**metrics, metric: .01}, data.encode())

    def test_zero_division_is_zero_in_macro_metrics(self):
        counts = [[1] + [0] * 9 for _ in range(10)]
        metrics = dict(accuracy=.1, balanced_accuracy=.1, recall_macro=.1, precision_macro=.01,
                       f1_macro=2 / 110, mcc=0.)
        categories = science._categories(counts, metrics)
        self.assertEqual([r['precision'] for r in categories], [.1] + [0.] * 9)
        with self.assertRaises(ValueError):
            science._categories(counts, {**metrics, 'accuracy': .9})

    def test_invalid_source_is_not_echoed(self):
        with self.assertRaises(ValueError) as raised:
            science.build_detail({'procedencia/particiones.json': b'privado'}, {})
        self.assertNotIn('privado', str(raised.exception))


@unittest.skipUnless(os.environ.get('EUROSAT_RESOURCES'), 'Sin paquete externo configurado')
class VerifiedDetail(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from backend.assets.clasificador import BASE, verify_assets
        from backend.lab_import import verified_files

        cls.manifest = verify_assets(BASE)
        cls.files = verified_files(Path(os.environ['EUROSAT_RESOURCES']), cls.manifest)

    def test_frozen_detail_and_pseudonyms(self):
        detail = science.build_detail(self.files, self.manifest)
        self.assertEqual(len(detail['curves']), 20)
        self.assertEqual(detail['curves'][17]['val_f1_macro'], .9876118697685424)
        identifiers = set()
        for split, n, correct, bins in (('val', 4054, 4006, 0), ('test', 4050, 3985, 15)):
            group = detail[split]
            self.assertEqual(sum(group['support']), n)
            self.assertEqual(np.trace(group['counts']), correct)
            self.assertEqual(len(group['calibration']), bins)
            self.assertEqual(len(group['predictions']), n)
            self.assertEqual(sum(c['errors'] for c in group['categories']), n - correct)
            for record in group['predictions']:
                self.assertEqual(set(record), {'sample_id', 'true_id', 'pred_id', 'confidence', 'scores'})
                self.assertRegex(record['sample_id'], '^[0-9a-f]{64}$')
                identifiers.add(record['sample_id'])
        self.assertEqual(len(identifiers), 8104)
        self.assertNotIn('.jpg', json.dumps(detail, allow_nan=False))
        for record in json.loads(self.files['procedencia/particiones.json'])['records']:
            token = f"eurosat:sample:v1:{self.manifest['split_sha256']}:{record['pixel_sha256']}"
            self.assertEqual(sha256(token.encode()).hexdigest() in identifiers, record['split'] != 'train')

    def test_inconsistent_in_memory_copy_is_rejected(self):
        for name in ('validacion/historial.csv', 'validacion/matriz_val.csv', 'prueba/reporte_test.csv',
                     'prueba/predicciones_test.csv', 'errores/pares_confusion.csv'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                science.build_detail({**self.files, name: b''}, self.manifest)
