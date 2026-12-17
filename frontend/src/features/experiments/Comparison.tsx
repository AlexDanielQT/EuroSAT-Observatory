import { useState } from 'react';
import type { Catalog, Partition, Run, System } from '../../api/experimentContracts';
import { DataTable, decimal, partitionLabel } from './shared';

const names: Record<string, string> = {
  f1_macro: 'F1 macro',
  accuracy: 'Exactitud',
  balanced_accuracy: 'Exactitud equilibrada',
  precision_macro: 'Precisión macro',
  recall_macro: 'Sensibilidad macro',
  mcc: 'Coeficiente de Matthews',
  log_loss: 'Pérdida logarítmica',
  ece_15: 'ECE · 15 intervalos',
  brier_multiclass: 'Brier multiclase',
};

function seedName(run: Run) {
  return run.seed == null ? 'Ejecución única' : 'Semilla ' + run.seed;
}

function SpreadNote() {
  return (
    <p className="muted">
      Desviación estándar muestral entre semillas (divisor n − 1). Sin estimación para n = 1.
      El guion indica un valor no disponible. Las diferencias son descriptivas.
    </p>
  );
}

export function SeedComparison({ system, runs, split, selected }: {
  system: System; runs: Run[]; split: Partition; selected: Run;
}) {
  const aggregate = system[split];
  return (
    <details>
      <summary>Métricas por ejecución y dispersión · {system.model_id} · {partitionLabel[split]}</summary>
      <SpreadNote />
      <DataTable
        caption={`Resultados por semilla de ${system.model_id} en ${partitionLabel[split]}`}
        columns={['Métrica', ...runs.map(run => seedName(run) + (run === selected ? ' ✓' : '')), 'Media', 'Desv. estándar']}
        rows={Object.keys(names).filter(key => runs.some(run => run[split][key] != null)).map(key => ({
          key, heading: names[key],
          cells: [...runs.map(run => run === selected
            ? <strong key={run.run_key}>{decimal(run[split][key])}</strong>
            : decimal(run[split][key])), decimal(aggregate.mean[key]), decimal(aggregate.std[key])],
        }))}
      />
    </details>
  );
}

export function SystemComparison({ systems, selected }: { systems: System[]; selected: System }) {
  const [metric, setMetric] = useState('f1_macro');
  return (
    <section className="panel">
      <div className="panel-title">
        <div>
          <h2>Comparación de sistemas</h2>
          <p>Medias y dispersión de las ejecuciones históricas. Cada columna conserva su partición.</p>
        </div>
        <label>Métrica agregada
          <select value={metric} onChange={event => setMetric(event.target.value)}>
            {Object.entries(names).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
      </div>
      <SpreadNote />
      <DataTable
        caption={`${names[metric]} por sistema`}
        columns={['Sistema', 'n', 'Media · Validación', 'Desv. · Validación', 'Media · Prueba', 'Desv. · Prueba']}
        rows={systems.map(system => ({
          key: system.model_id, selected: selected === system,
          heading: <><span className="system-id">{system.model_id}</span>{system.name}</>,
          cells: [system.n, decimal(system.val.mean[metric]), decimal(system.val.std[metric]),
            decimal(system.test.mean[metric]), decimal(system.test.std[metric])],
        }))}
      />
    </section>
  );
}

export function Latencies({ systems, selected, benchmark }: {
  systems: System[]; selected: System; benchmark: Catalog['policy']['benchmark'];
}) {
  const [stat, setStat] = useState<'median_ms' | 'mean_ms' | 'p95_ms'>('median_ms');
  const devices = ['cpu', 'cuda'];
  const max = Math.max(...systems.flatMap(system => system.latencies.map(entry => entry[stat])));
  return (
    <section className="panel">
      <div className="panel-title">
        <div>
          <h2>Latencias históricas</h2>
          <p>Desde RGB decodificado hasta las probabilidades en CPU. Escala común en milisegundos.</p>
        </div>
        <label>Estadístico de latencia
          <select value={stat} onChange={event => setStat(event.target.value as typeof stat)}>
            <option value="median_ms">Mediana</option>
            <option value="mean_ms">Media</option>
            <option value="p95_ms">Percentil 95</option>
          </select>
        </label>
      </div>
      <p className="muted">
        Colab · Linux x86_64 · CPU de {benchmark.cpu_threads} hilos · GPU Tesla T4 · Lote de {benchmark.batch} ·
        {' '}{benchmark.warmup} calentamientos · {benchmark.repetitions} repeticiones · Semilla de muestreo {benchmark.sample_seed}.
        Redes en FP32 y modelos clásicos con la precisión nativa de scikit-learn. El guion indica que falta la medición.
      </p>
      <DataTable
        caption="Comparación de latencias en milisegundos"
        columns={['Sistema', 'CPU (ms)', 'GPU (ms)']}
        rows={systems.map(system => ({
          key: system.model_id, selected: selected === system,
          heading: <><span className="system-id">{system.model_id}</span>{system.name}</>,
          cells: devices.map(device => {
            const value = system.latencies.find(item => item.device === device)?.[stat];
            return value == null ? '—' : (
              <div className="latency-cell" key={device}>
                <div aria-hidden><i style={{ width: max ? value / max * 100 + '%' : '0%' }} /></div>
                {decimal(value, 3)}
              </div>
            );
          }),
        }))}
      />
    </section>
  );
}
