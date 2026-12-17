"""Cruces de la decisión pretest con la evaluación archivada. Solo para importación."""
from collections import defaultdict
import csv
import hashlib
import io
import json
import math
import statistics

import numpy as np

from .config import ASSETS


SOURCES = {
    'split_file': 'procedencia/particiones.json',
    'decision': 'procedencia/decision_pretest.json',
    'evaluation': 'evaluacion_global/resumen_evaluacion_final.json',
    'val_aggregates': 'consolidacion/comparacion_val_final.csv',
    'test_aggregates': 'evaluacion_global/comparacion_test_final.csv',
    'test_seeds': 'evaluacion_global/resultados_test_por_semilla.csv',
    'latency': 'consolidacion/latencia_resumen.csv',
    'latency_samples': 'consolidacion/latencia_muestras.csv',
    'curves': 'validacion/historial.csv',
    'val_confusion': 'validacion/matriz_val.csv',
    'test_confusion': 'prueba/matriz_test.csv',
    'val_predictions': 'validacion/predicciones_val.csv',
    'test_predictions': 'prueba/predicciones_test.csv',
    'calibration': 'prueba/calibracion_test.csv',
    'category_report': 'prueba/reporte_test.csv',
    'errors': 'errores/resumen_analisis_errores.json',
    'val_metrics': 'validacion/resultado.json',
    'test_metrics': 'prueba/resultado.json',
}
VAL = ('accuracy', 'balanced_accuracy', 'f1_macro', 'precision_macro', 'recall_macro', 'log_loss', 'mcc')
TEST = VAL + ('ece_15', 'brier_multiclass')


def _rows(files: dict[str, bytes], key: str) -> list[dict]:
    return list(csv.DictReader(io.StringIO(files[SOURCES[key]].decode('utf-8-sig'))))


def _check(valid: bool, context: str) -> None:
    if not valid:
        raise ValueError(f'Inconsistencia experimental en {context}.')


def _match(value: float | str | None, expected: float | None, context: str) -> None:
    if expected is None:
        _check(value in (None, ''), context)
    else:
        _check(value not in (None, '') and math.isfinite(float(value))
               and math.isclose(float(value), expected, rel_tol=1e-10, abs_tol=1e-12), context)


def _index(records: list[dict], field: str) -> dict:
    index = {record[field]: record for record in records}
    _check(len(index) == len(records), f'unicidad de {field}')
    return index


def _latencies(files: dict[str, bytes], systems: set[str]) -> dict:
    # La medición incluye el traslado de probabilidades a CPU. No es latency_ms local.
    samples = defaultdict(dict)
    for row in _rows(files, 'latency_samples'):
        group = samples[row['model_id'], row['device']]
        value = float(row['latency_ms'])
        _check(row['path'] not in group and math.isfinite(value) and value >= 0, 'muestras de latencia')
        group[row['path']] = value
    expected = {(model, device) for model in systems for device in ('cpu', 'cuda')
                if device == 'cpu' or model not in ('B0', 'B1')}
    _check(set(samples) == expected, 'dispositivos de latencia')
    summary = defaultdict(list)
    for row in _rows(files, 'latency'):
        model, device = row['model_id'], row['device']
        key = model, device
        _check(key in samples, 'grupo de latencia')
        values = list(samples.pop(key).values())
        _check(len(values) == int(row['n']) == 30, 'repeticiones de latencia')
        stats = {'median_ms': statistics.median(values), 'mean_ms': statistics.fmean(values),
                 'p95_ms': float(np.quantile(values, 0.95))}
        for name, computed in stats.items():
            _match(row[name], computed, f'latencia {model} {device} {name}')
        summary[model].append({'device': device, 'n': len(values),
                               **{name: float(row[name]) for name in stats}})
    _check(not samples, 'cobertura de latencias')
    return summary


def _aggregate(row: dict, runs: list[dict], split: str) -> dict:
    """Validar media y desviación muestral sin sustituir los valores publicados."""
    _check(len(runs) == int(row['n']), 'número de semillas')
    mean, std = {}, {}
    for metric in VAL if split == 'val' else TEST:
        values = [run[split][metric] for run in runs]
        _match(row[metric + '_mean'], statistics.fmean(values), f'{split} media {metric}')
        deviation = statistics.stdev(values) if len(values) > 1 else None
        _match(row[metric + '_std'], deviation, f'{split} dispersión {metric}')
        mean[metric] = float(row[metric + '_mean'])
        std[metric] = float(row[metric + '_std']) if deviation is not None else None
    return {'mean': mean, 'std': std}


def _runs(files: dict[str, bytes], manifest: dict, decision: dict, final: dict) -> list[dict]:
    # Se enlaza por SHA del estado, nunca por el orden físico de las tablas.
    entries = _index(decision['entries'], 'checkpoint_sha256')
    experiments = _index(final['experiments'], 'checkpoint_sha256')
    seeds = _index(_rows(files, 'test_seeds'), 'checkpoint_sha256')
    _check(entries.keys() == experiments.keys() == seeds.keys()
           and len(entries) == final['n_artifacts'] == 20, 'identidades de evaluación')
    _check(entries[manifest['checkpoint_sha256']] == decision['deployment'] == final['deployment'],
           'decisión de despliegue')
    runs = []
    for sha, entry in entries.items():
        result, row = experiments[sha], seeds[sha]
        model, seed = entry['model_id'], entry['seed']
        _check(result['model_id'] == row['model_id'] == model and result['seed'] == seed,
               'identidad por semilla')
        _match(row['seed'], seed, 'semilla')
        _check(entry['run_id'] == decision['source_run_ids'][entry['stage']], 'ejecución de origen')
        _check(result['status'] == 'COMPLETE' and result['n_test'] == int(row['n_test']) == final['n_test']
               and result['decision_sha256'] == manifest['decision_sha256']
               and result['split_sha256'] == manifest['split_sha256'], 'evaluación archivada')
        val, test = entry['metrics'], result['metrics']
        _check(val == result['validation_metrics'] and set(val) == set(VAL)
               and set(test) == set(TEST), 'métricas de ejecución')
        _match(row['f1_macro_val'], val['f1_macro'], 'F1 de validación')
        for metric in TEST:
            _match(row[metric], test[metric], f'prueba por semilla {metric}')
        deployed = sha == manifest['checkpoint_sha256']
        if deployed:
            _check(all(entry[k] == manifest[k] for k in ('model_id', 'seed', 'run_id', 'experiment_id',
                                                        'best_epoch', 'parameters'))
                   and test == manifest['test_metrics'], 'referencia R2')
        key = f"{model}-{seed if seed is not None else 'base'}"
        runs.append({
            'run_key': key, 'evaluation_ids': {split: f'{key}-{split}' for split in ('val', 'test')},
            'transform': entry['transform'], 'hyperparameters': entry['hyperparameters'],
            'model_bytes': entry['model_bytes'], 'representative': decision['representatives'][model] == sha,
            'model_id': model, 'seed': seed, 'run_id': entry['run_id'],
            'experiment_id': entry.get('experiment_id'), 'checkpoint_sha256': sha,
            'best_epoch': entry['best_epoch'], 'deployed': deployed, 'detail': deployed,
            'val': val, 'test': test,
        })
    return runs


def build_summary(files: dict[str, bytes], manifest: dict) -> dict:
    """Proyección mínima del paquete verificado. Las rutas privadas nunca salen del importador."""
    hashes = {key: hashlib.sha256(files[path]).hexdigest() for key, path in SOURCES.items()}
    hashes['split_records'] = manifest['split_sha256']
    decision = json.loads(files[SOURCES['decision']])
    final = json.loads(files[SOURCES['evaluation']])
    _check(hashes['decision'] == manifest['decision_sha256'] == final['decision_sha256']
           and hashes['evaluation'] == manifest['evaluation_summary_sha256']
           and decision['validation_comparison_sha256'] == hashes['val_aggregates']
           and decision['latency_sha256'] == hashes['latency_samples'], 'huellas de procedencia')
    _check(decision['created_before_test'] and not decision['test_evaluated']
           and decision['evaluation_policy']['no_selection_on_test']
           and final['test_evaluated'] and not final['model_selection_on_test']
           and final['decision_run_id'] == decision['run_id'], 'separación validación y prueba')
    _check(decision['class_to_idx'] == {label: i for i, label in enumerate(manifest['labels'])}
           and decision['counts'] == {'train': 18896, 'val': 4054, 'test': manifest['test_n']}
           and final['n_test'] == manifest['test_n'], 'población')
    runs = _runs(files, manifest, decision, final)
    val_rows = _index(_rows(files, 'val_aggregates'), 'model_id')
    test_rows = _index(_rows(files, 'test_aggregates'), 'model_id')
    previous = json.loads((ASSETS / 'metricas.json').read_text(encoding='utf-8'))
    ids = {item['id'] for item in previous}
    _check(ids == set(val_rows) == set(test_rows) == set(final['models']), 'ocho sistemas')
    latencies = _latencies(files, ids)
    systems = []
    for old in previous:
        model = old['id']
        val, test = val_rows[model], test_rows[model]
        seeds = [run for run in runs if run['model_id'] == model]
        expected = [None] if model in ('B0', 'B1') else [0, 1, 2]
        _check([run['seed'] for run in seeds] == expected, f'semillas de {model}')
        representatives = [run for run in seeds if run['representative']]
        _check(len(representatives) == 1 and representatives[0]['model_bytes'] == old['size'],
               f'representante de {model}')
        _match(val['representative_seed'], representatives[0]['seed'], f'representante de {model}')
        _check(val['model'] == test['model'] == old['name'] and int(val['parameters']) == old['parameters']
               and int(val['model_bytes']) == old['size'] and int(test['n_test']) == manifest['test_n'],
               f'catálogo {model}')
        va = _aggregate(val, seeds, 'val')
        te = _aggregate(test, seeds, 'test')
        for value, field in [(va['mean']['f1_macro'], 'val'), (te['mean']['f1_macro'], 'test'),
                             (te['mean']['accuracy'], 'accuracy'), (te['std']['f1_macro'], 'std')]:
            _match(value, old[field], f'catálogo {model} {field}')
        for latency in latencies[model]:
            key = 'cpu' if latency['device'] == 'cpu' else 'gpu'
            _match(latency['median_ms'], old[key], f'catálogo {model} {key}')
        systems.append({'model_id': model, 'name': old['name'], 'n': len(seeds),
                        'parameters': old['parameters'], 'size': old['size'],
                        'val': va, 'test': te, 'latencies': latencies[model]})
    return {'systems': systems, 'runs': runs, 'sources': hashes, 'counts': decision['counts'],
            'evaluation_run_id': final['run_id'], 'decision_run_id': decision['run_id'],
            'policy': decision['policy']}
