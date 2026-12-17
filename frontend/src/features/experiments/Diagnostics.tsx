import { lazy, useCallback, useState } from 'react';
import type { Interval, Metrics, Partition, Run } from '../../api/experimentContracts';
import { getCurves } from '../../api/experiments';
import { Chart, DataTable, decimal, partitionLabel, ReadState } from './shared';
import { useExperimentData } from './useExperimentData';

const CurveChart = lazy(() => import('./Plots').then(module => ({ default: module.CurveChart })));
const CalibrationPlots = lazy(() => import('./Plots').then(module => ({ default: module.CalibrationPlots })));

const metrics = { loss: 'Pérdida', accuracy: 'Exactitud', f1_macro: 'F1 macro' };
export type CurveMetric = keyof typeof metrics;
const original = (value: number) => String(value).replace('.', ',');

export function Curves({ run, version }: { run: Run; version: string }) {
  const [metric, setMetric] = useState<CurveMetric>('loss');
  const [series, setSeries] = useState('both');
  const read = useCallback((signal: AbortSignal) => getCurves(run.run_key, version, signal), [run.run_key, version]);
  const result = useExperimentData(read);
  const rows = result.data;
  if (!rows) return <ReadState {...result} name="las curvas" hint="Se requiere la serie original completa de 20 épocas." />;
  const train = metric !== 'f1_macro' && series !== 'val';
  const validation = metric === 'f1_macro' || series !== 'train';
  return (
    <section className="panel">
      <div className="panel-title">
        <div>
          <h2>Curvas de entrenamiento</h2>
          <p>{rows.length} épocas registradas · Mejor época {run.best_epoch} · Sin suavizado ni datos de prueba.</p>
        </div>
        <div className="exp-toggle">
          <label>Métrica de la curva
            <select value={metric} onChange={event => setMetric(event.target.value as CurveMetric)}>
              {Object.entries(metrics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label>Series
            <select value={metric === 'f1_macro' ? 'val' : series} disabled={metric === 'f1_macro'}
              onChange={event => setSeries(event.target.value)}>
              <option value="both">Ambas</option>
              <option value="train">Entrenamiento</option>
              <option value="val">Validación</option>
            </select>
          </label>
        </div>
      </div>
      <div className="chart-legend flex flex-wrap gap-4">
        {train && <span><i className="swatch test" />Entrenamiento</span>}
        {validation && <span><i className="swatch validation" />Validación</span>}
      </div>
      {metric === 'f1_macro' && <p className="muted mt-2">Solo se registró el F1 macro de validación.</p>}
      <Chart>
        <CurveChart rows={rows} metric={metric} label={metrics[metric]} train={train} validation={validation} />
      </Chart>
      <p className="muted text-center">Época · {metrics[metric]} {metric === 'loss' ? 'registrada durante el entrenamiento' : '(proporción)'}</p>
      <details className="mt-4">
        <summary>Tabla de épocas y recursos</summary>
        <DataTable
          caption="Valores originales por época"
          columns={['Época', 'Pérdida · Entrenamiento', 'Exactitud · Entrenamiento', 'Pérdida · Validación',
            'Exactitud · Validación', 'F1 macro · Validación', 'Tiempo (s)', 'Pico GPU (bytes)']}
          rows={rows.map(row => ({
            key: row.epoch, selected: row.epoch === run.best_epoch, heading: row.epoch,
            cells: [row.train_loss, row.train_accuracy, row.val_loss, row.val_accuracy,
              row.val_f1_macro, row.seconds, row.peak_gpu_bytes].map(original),
          }))}
        />
      </details>
    </section>
  );
}

export function Calibration({ intervals, metrics, split }: {
  intervals: Interval[]; metrics: Metrics; split: Partition;
}) {
  if (!intervals.length) return (
    <p className="panel" role="status">
      Sin calibración registrada para {partitionLabel[split]}. El diagrama está disponible en la partición de prueba de R2, semilla 2.
    </p>
  );
  return (
    <section className="panel">
      <div className="panel-title">
        <div>
          <h2>Calibración descriptiva · {partitionLabel[split]}</h2>
          <p>ECE de 15 intervalos · {decimal(metrics.ece_15)} &nbsp; Brier multiclase · {decimal(metrics.brier_multiclass)}</p>
        </div>
      </div>
      <p>Se compara la puntuación softmax superior media con la fracción de aciertos.
        Las puntuaciones siguen sin calibrar. Este análisis no permite ajustar umbrales con la prueba.</p>
      <Chart><CalibrationPlots intervals={intervals} /></Chart>
      <details className="mt-4">
        <summary>Tabla de intervalos</summary>
        <p className="muted">Intervalos de igual amplitud. El último incluye 1. Los intervalos vacíos carecen de medias.</p>
        <DataTable
          caption="Calibración por intervalo"
          columns={['Intervalo', 'Desde', 'Hasta', 'Muestras', 'Softmax media', 'Exactitud']}
          rows={intervals.map(row => ({
            key: row.bin, heading: row.bin,
            cells: [decimal(row.lower, 4), decimal(row.upper, 4), row.count, decimal(row.confidence), decimal(row.accuracy)],
          }))}
        />
      </details>
    </section>
  );
}
