"""Controles del detalle histórico de R2. Solo recibe bytes ya verificados."""
import csv
from hashlib import sha256
from io import StringIO
import json
import math
import re

import numpy as np


Files = dict[str, bytes]
IDS = range(10)
SPLITS = {'train': 18896, 'val': 4054, 'test': 4050}
CURVE_FIELDS = ['epoch', 'train_loss', 'train_accuracy', 'val_loss', 'val_accuracy',
                'val_f1_macro', 'seconds', 'peak_gpu_bytes']


class _Mismatch(ValueError):
    """Solo se incluyen mensajes constantes, nunca valores de las fuentes."""


def _check(ok: bool, field: str) -> None:
    if not ok:
        raise _Mismatch(f'Detalle R2 incompatible. Revise {field}.')


def _close(actual: float, expected: float) -> bool:
    # Criterio de verificación de métricas archivadas del cuaderno 06.
    return (math.isfinite(actual) and math.isfinite(expected)
            and abs(actual - expected) <= 1e-10 + 1e-10 * abs(expected))


def _digest(data: object) -> str:
    return sha256(json.dumps(data, ensure_ascii=False, sort_keys=True,
                             separators=(',', ':')).encode('utf-8')).hexdigest()


def _rows(data: bytes, columns: list[str]) -> list[dict[str, str]]:
    reader = csv.DictReader(StringIO(data.decode('utf-8-sig'), newline=''), strict=True)
    _check(reader.fieldnames == columns, 'las columnas del CSV')
    rows = list(reader)
    _check(all(None not in row and None not in row.values() for row in rows), 'el formato del CSV')
    return rows


def _uint(value: str) -> int:
    _check(value.isascii() and value.isdecimal(), 'los enteros no negativos')
    return int(value)


def _partitions(data: dict, manifest: dict) -> dict[str, dict[str, tuple[int, str]]]:
    fingerprint = manifest['split_sha256']
    _check(data['split_sha256'] == _digest(data['records']) == fingerprint, 'la partición')
    labels = manifest['labels']
    _check(data['class_to_idx'] == dict(zip(labels, IDS, strict=True)), 'el orden de clases')
    result = {key: {} for key in SPLITS}
    paths, pixels, groups = set(), set(), {}
    for item in data['records']:
        split, group = item['split'], item['group_id']
        path, pixel, idx = item['path'], item['pixel_sha256'], item['class_id']
        _check(type(idx) is int and idx in IDS and labels[idx] == item['class_name'], 'las etiquetas')
        _check(split in SPLITS and groups.setdefault(group, split) == split, 'los grupos de partición')
        _check(path not in paths and pixel not in pixels and re.fullmatch('[0-9a-f]{64}', pixel) is not None,
               'la unicidad de muestras')
        paths.add(path)
        pixels.add(pixel)
        token = sha256(f'eurosat:sample:v1:{fingerprint}:{pixel}'.encode('utf-8')).hexdigest()
        result[split][path] = (idx, token)
    _check({k: len(v) for k, v in result.items()} == data['counts'] == SPLITS, 'los tamaños')
    return result


def _curves(data: bytes, val: dict) -> list[dict]:
    rows = _rows(data, CURVE_FIELDS)
    _check(len(rows) == val['epochs_completed'] == 20, 'las épocas registradas')
    curves = []
    for epoch, row in enumerate(rows, 1):
        point = {k: _uint(v) if k in ('epoch', 'peak_gpu_bytes') else float(v)
                 for k, v in row.items()}
        _check(point['epoch'] == epoch and all(math.isfinite(x) and x >= 0 for x in point.values())
               and all(point[k] <= 1 for k in ('train_accuracy', 'val_accuracy', 'val_f1_macro')),
               'las curvas por época')
        curves.append(point)
    best = curves[val['best_epoch'] - 1]
    _check(best['val_f1_macro'] == max(p['val_f1_macro'] for p in curves)
           and all(best['val_' + k] == val['metrics'][k] for k in ('loss', 'accuracy', 'f1_macro')),
           'la época seleccionada en validación')
    return curves


def _matrix(data: bytes, split: str, labels: list[str]) -> list[list[int]]:
    axis = 'clase' if split == 'val' else 'true_class'
    rows = _rows(data, [axis, *labels])
    _check([r[axis] for r in rows] == labels, 'el eje real de la matriz')
    return [[_uint(row[label]) for label in labels] for row in rows]


def _predictions(data: bytes, split: str, samples: dict[str, tuple[int, str]],
                 counts: list[list[int]]) -> list[dict]:
    fields = [f'p_{i}' for i in IDS]
    extra = ['confidence', 'correct'] if split == 'test' else []
    rows = _rows(data, ['path', 'y_true', 'y_pred', *extra, *fields])
    remaining = samples.copy()
    observed = [[0] * 10 for _ in IDS]
    predictions = []
    for row in rows:
        _check(row['path'] in remaining, 'la pertenencia y unicidad de muestras')
        true, token = remaining.pop(row['path'])
        pred = _uint(row['y_pred'])
        scores = [float(row[k]) for k in fields]
        confidence = max(scores)
        _check(_uint(row['y_true']) == true and pred == scores.index(confidence), 'los ID de predicción')
        _check(all(0 <= x <= 1 for x in scores) and abs(sum(scores) - 1) <= 1e-6,
               'las probabilidades')
        if split == 'test':
            _check(float(row['confidence']) == confidence and row['correct'] == str(pred == true),
                   'la confianza y los aciertos')
        observed[true][pred] += 1
        predictions.append(dict(sample_id=token, true_id=true, pred_id=pred,
                                confidence=confidence, scores=scores))
    _check(not remaining and observed == counts, 'la cobertura y las 100 celdas de la matriz')
    return predictions


def _categories(counts: list[list[int]], metrics: dict) -> list[dict]:
    n = sum(map(sum, counts))
    correct = sum(counts[i][i] for i in IDS)
    support = list(map(sum, counts))
    predicted = list(map(sum, zip(*counts)))
    categories = []
    for i in IDS:
        tp, s, p = counts[i][i], support[i], predicted[i]
        categories.append(dict(class_id=i, support=s, correct=tp, errors=s - tp,
                               precision=tp / p if p else 0., recall=tp / s if s else 0.,
                               f1=2 * tp / (s + p) if s + p else 0.))
    expected = {k + '_macro': sum(c[k] for c in categories) / 10 for k in ('precision', 'recall', 'f1')}
    denom = math.sqrt((n**2 - sum(p**2 for p in predicted)) * (n**2 - sum(s**2 for s in support)))
    covariance = correct * n - sum(p * s for p, s in zip(predicted, support))
    expected.update(accuracy=correct / n, balanced_accuracy=expected['recall_macro'],
                    mcc=covariance / denom if denom else 0.)
    _check(all(_close(v, metrics[k]) for k, v in expected.items()), 'las métricas de la matriz')
    return categories


def _calibration(data: bytes, confidence: np.ndarray, correct: np.ndarray, ece: float) -> list[dict]:
    rows = _rows(data, ['bin', 'lower', 'upper', 'count', 'accuracy', 'confidence'])
    _check(len(rows) == 15, 'los 15 intervalos de calibración')
    bins = np.minimum((confidence * 15).astype(int), 14)
    calibration = []
    total = 0.
    for i, row in enumerate(rows):
        mask = bins == i
        count = _uint(row['count'])
        lower, upper = float(row['lower']), float(row['upper'])
        _check(_uint(row['bin']) == i and count == mask.sum() and lower == i / 15
               and upper == (i + 1) / 15, 'los límites y recuentos de calibración')
        accuracy = average = None
        if count:
            accuracy, average = float(row['accuracy']), float(row['confidence'])
            _check(_close(accuracy, correct[mask].mean()) and _close(average, confidence[mask].mean()),
                   'las medias de calibración')
            total += count * abs(accuracy - average)
        else:
            _check(row['accuracy'] == row['confidence'] == '', 'los intervalos vacíos')
        calibration.append(dict(bin=i, lower=lower, upper=upper, count=count,
                                accuracy=accuracy, confidence=average))
    _check(_close(total / len(correct), ece), 'el ECE de 15 intervalos')
    return calibration


def _probability_metrics(predictions: list[dict], metrics: dict, calibration: bytes | None) -> list[dict]:
    # 04 guardó la softmax FP32 en validación. 06 guardó probabilidades FP64
    # normalizadas en prueba. Los valores del CSV permanecen intactos en la respuesta.
    dtype = np.float32 if calibration is None else np.float64
    q = np.array([p['scores'] for p in predictions], dtype=dtype).astype(np.float64)
    q /= q.sum(axis=1, keepdims=True)
    y = np.array([p['true_id'] for p in predictions])
    eps = np.finfo(np.float64).eps
    loss = -np.log(np.clip(q[np.arange(len(y)), y], eps, 1 - eps)).mean()
    _check(_close(loss, metrics['log_loss']), 'la pérdida logarítmica')
    if calibration is None:
        return []
    brier = ((q - np.eye(10)[y]) ** 2).sum(axis=1).mean()
    _check(_close(brier, metrics['brier_multiclass']), 'el Brier multiclase')
    return _calibration(calibration, q.max(axis=1), q.argmax(axis=1) == y, metrics['ece_15'])


def _report(files: Files, labels: list[str], test: dict) -> None:
    report = _rows(files['prueba/reporte_test.csv'], ['class', 'precision', 'recall', 'f1-score', 'support'])
    errors = _rows(files['errores/errores_por_clase.csv'],
                   ['class', 'support', 'correct', 'errors', 'error_rate', 'f1'])
    by_label = {row['class']: row for row in errors}
    _check([r['class'] for r in report] == [*labels, 'accuracy', 'macro avg', 'weighted avg']
           and len(errors) == len(by_label) == 10, 'las categorías del informe')
    categories = test['categories']
    for i, category in enumerate(categories):
        row, error = report[i], by_label[labels[i]]
        _check(float(row['support']) == category['support']
               and all(_uint(error[k]) == category[k] for k in ('support', 'correct', 'errors'))
               and _close(float(error['error_rate']), 1 - category['recall'])
               and _close(float(error['f1']), category['f1']), 'los errores por categoría')
        for field in ('precision', 'recall', 'f1'):
            value = float(row['f1-score' if field == 'f1' else field])
            _check(_close(value, category[field]), 'el informe de prueba')
            category[field] = value
    accuracy, macro, weighted = report[-3:]
    n = sum(test['support'])
    correct = sum(c['correct'] for c in categories)
    _check(float(macro['support']) == float(weighted['support']) == n
           and all(_close(float(accuracy[k]), correct / n) for k in accuracy if k != 'class'),
           'los totales del informe')
    for metric in ('precision', 'recall', 'f1'):
        column = 'f1-score' if metric == 'f1' else metric
        _check(_close(float(macro[column]), sum(c[metric] for c in categories) / 10)
               and _close(float(weighted[column]), sum(c[metric] * c['support'] for c in categories) / n),
               'los promedios del informe')
    pairs = _rows(files['errores/pares_confusion.csv'], ['true_class', 'predicted_class', 'count'])
    observed = {(r['true_class'], r['predicted_class']): _uint(r['count']) for r in pairs}
    expected = {(labels[i], labels[j]): test['counts'][i][j]
                for i in IDS for j in IDS if i != j and test['counts'][i][j]}
    _check(len(pairs) == len(observed) and observed == expected, 'los pares de confusión')


def _build(files: Files, manifest: dict) -> dict:
    parts = _partitions(json.loads(files['procedencia/particiones.json']), manifest)
    val = json.loads(files['validacion/resultado.json'])
    identity = json.loads(files['validacion/identidad.json'])
    test = json.loads(files['prueba/resultado.json'])
    errors = json.loads(files['errores/resumen_analisis_errores.json'])
    deployment = json.loads(files['procedencia/decision_pretest.json'])['deployment']
    final = json.loads(files['evaluacion_global/resumen_evaluacion_final.json'])
    _check(deployment == final['deployment'] and errors['evaluation_run_id'] == final['run_id']
           and deployment['metrics'] == test['validation_metrics']
           and deployment['hyperparameters'] == identity['hp']
           and all(deployment[k] == val[k] for k in ('training_seconds', 'peak_gpu_bytes',
                                                     'parameters', 'trainable_parameters')),
           'la decisión previa a la prueba')
    _check(identity == val['identity'] and _digest(identity)[:20] == val['experiment_id']
           == manifest['experiment_id'] and val['best_epoch'] == manifest['best_epoch']
           and all(identity[k] == manifest[k] for k in ('model_id', 'seed', 'run_id'))
           and val['test_evaluated'] is False, 'la identidad de validación')
    _check(val['status'] == test['status'] == 'COMPLETE'
           and val['checkpoint_sha256'] == test['checkpoint_sha256'] == manifest['checkpoint_sha256']
           and test['model_id'] == errors['model'] == manifest['model_id']
           and all(test[k] == errors[k] == manifest[k] for k in ('seed', 'split_sha256', 'decision_sha256'))
           and errors['evaluation_summary_sha256'] == manifest['evaluation_summary_sha256']
           and errors['test_used_for_selection'] is errors['retrained'] is False
           and test['n_test'] == errors['n_test'] == manifest['test_n'] == SPLITS['test']
           and test['metrics'] == manifest['test_metrics']
           and test['validation_metrics'] == {k: v for k, v in val['metrics'].items() if k != 'loss'},
           'los resultados del checkpoint')
    history = files['validacion/historial.csv']
    _check(sha256(history).hexdigest() == val['history_sha256'], 'la huella del historial de épocas')
    for folder, source, names in (
        ('prueba', test, ('reporte_test', 'matriz_test', 'predicciones_test', 'calibracion_test')),
        ('errores', errors, ('errores_por_clase', 'pares_confusion')),
    ):
        for name in names:
            digest = sha256(files[f'{folder}/{name}.csv']).hexdigest()
            _check(digest == source['artifact_sha256'][name + '.csv'], 'las huellas de las tablas')
    result = {'curves': _curves(history, val)}
    for split, folder, source in (('val', 'validacion', val), ('test', 'prueba', test)):
        counts = _matrix(files[f'{folder}/matriz_{split}.csv'], split, manifest['labels'])
        predictions = _predictions(files[f'{folder}/predicciones_{split}.csv'], split, parts[split], counts)
        categories = _categories(counts, source['metrics'])
        cal = files['prueba/calibracion_test.csv'] if split == 'test' else None
        result[split] = dict(counts=counts, support=list(map(sum, counts)), categories=categories,
                             calibration=_probability_metrics(predictions, source['metrics'], cal),
                             predictions=predictions)
    _report(files, manifest['labels'], result['test'])
    _check(errors['errors'] == sum(c['errors'] for c in result['test']['categories'])
           and errors['correct'] + errors['errors'] == errors['n_test'], 'el total de errores')
    return result


def build_detail(files: Files, manifest: dict) -> dict:
    """Valida los dos conjuntos en memoria sin propagar rutas ni filas privadas."""
    try:
        return _build(files, manifest)
    except _Mismatch:
        raise
    except (KeyError, IndexError, TypeError, ValueError, ArithmeticError, csv.Error, AttributeError):
        raise ValueError('Formato de detalle R2 incompatible.') from None
