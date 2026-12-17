"""Regresión de agregados históricos, sin datos individuales en el repositorio."""
import json
import os
from pathlib import Path
import unittest

from backend.config import ASSETS
from backend.lab_summary import SOURCES, VAL, _aggregate, build_summary


class AggregationTests(unittest.TestCase):
    def test_standard_deviation_is_sample_or_absent(self):
        for values, std in [([0.5], ''), ([0.25, 0.5, 0.75], 0.25)]:
            runs = [{'val': dict.fromkeys(VAL, value)} for value in values]
            row = {'n': len(values), **{metric + '_mean': 0.5 for metric in VAL},
                   **{metric + '_std': std for metric in VAL}}
            result = _aggregate(row, runs, 'val')
            self.assertEqual(result['std']['f1_macro'], std or None)
            for key, wrong in [('n', 2), ('f1_macro_std', 0), ('accuracy_mean', 'nan')]:
                with self.subTest(key=key, n=len(values)), self.assertRaises(ValueError):
                    _aggregate({**row, key: wrong}, runs, 'val')


@unittest.skipUnless(os.getenv('EUROSAT_RESOURCES'), 'Se requiere el paquete institucional')
class OriginalSummaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(os.environ['EUROSAT_RESOURCES']) / 'originales'
        cls.files = {path: (root / path).read_bytes() for path in SOURCES.values()}
        cls.manifest = json.loads((ASSETS / 'modelo.json').read_text(encoding='utf-8'))

    def test_all_systems_preserve_their_measurement_unit(self):
        summary = build_summary(self.files, self.manifest)
        runs, systems = summary['runs'], summary['systems']
        self.assertEqual((len(systems), len(runs)), (8, 20))
        self.assertEqual(sum(run['representative'] for run in runs), 8)
        self.assertEqual(sum(t['n'] for s in systems for t in s['latencies']), 420)
        deployed, = [run for run in runs if run['deployed']]
        self.assertTrue(deployed['representative'])
        self.assertEqual(deployed['evaluation_ids']['val'], 'R2-2-val')
        self.assertEqual(deployed['test']['f1_macro'], 0.9831145638448346)
        r2, = [s for s in systems if s['model_id'] == 'R2']
        self.assertEqual(r2['test']['mean']['f1_macro'], 0.9815516907105962)
        self.assertFalse(summary['policy']['test_access'])

    def test_missing_rows_and_duplicate_identities_rejected(self):
        for source in ('latency', 'test_aggregates', 'test_seeds'):
            path = SOURCES[source]
            lines = self.files[path].splitlines(keepends=True)
            for last in (b'', lines[1]):
                files = {**self.files, path: b''.join(lines[:-1]) + last}
                with self.subTest(source=source, duplicate=bool(last)), self.assertRaises(ValueError):
                    build_summary(files, self.manifest)
