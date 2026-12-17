import { useState } from 'react';
import { Database, Fingerprint } from 'lucide-react';
import type { Model } from '../../api/contracts';
import type { Catalog, Partition, Run, System } from '../../api/experimentContracts';
import { getCatalog } from '../../api/experiments';
import { ErrorBoundary } from '../../components/Layout';
import { Latencies, SeedComparison, SystemComparison } from './Comparison';
import { Evaluation } from './Evaluation';
import { decimal, partitionLabel, ReadState } from './shared';
import { useExperimentData } from './useExperimentData';
import '../../styles/experiments.css';

const sourceLabels: Record<string, string> = {
  split_records: 'Particiones · registros canónicos', split_file: 'Particiones · archivo',
  decision: 'Decisión previa a prueba', evaluation: 'Evaluación final',
  val_aggregates: 'Agregados de validación', test_aggregates: 'Agregados de prueba',
  test_seeds: 'Prueba por semilla', latency: 'Resumen de latencias', latency_samples: 'Muestras de latencia',
  curves: 'Curvas', val_confusion: 'Matriz de validación', test_confusion: 'Matriz de prueba',
  val_predictions: 'Predicciones de validación', test_predictions: 'Predicciones de prueba',
  calibration: 'Calibración de prueba', category_report: 'Informe por categoría', errors: 'Errores',
  val_metrics: 'Métricas de validación', test_metrics: 'Métricas de prueba',
};

function Sources({ catalog, run, system, split }: {
  catalog: Catalog; run: Run; system: System; split: Partition;
}) {
  const { train, val, test } = catalog.counts;
  return (
    <details>
      <summary><Fingerprint className="inline mr-2" size={17} aria-hidden />Procedencia y huellas SHA-256</summary>
      <p className="muted">
        EuroSAT RGB · {train} muestras de entrenamiento · {val} de validación · {test} de prueba.
        Las huellas permiten contrastar los resultados con los archivos locales del catálogo.
      </p>
      <dl className="identifiers">
        <div><dt>Sistema y partición</dt><dd>{system.model_id} · {system.name} · {partitionLabel[split]}</dd></div>
        <div><dt>Parámetros</dt><dd>{system.parameters.toLocaleString('es')}</dd></div>
        <div><dt>Artefacto seleccionado (bytes)</dt><dd>{run.model_bytes.toLocaleString('es')}</dd></div>
        <div><dt>Representante para latencias</dt><dd>{run.representative ? 'Sí' : 'No'}</dd></div>
        <div><dt>Resolución (px)</dt><dd>{run.transform.resolution.join(' × ')}</dd></div>
        <div><dt>Clave de ejecución</dt><dd>{run.run_key}</dd></div>
        <div><dt>Ejecución</dt><dd>{run.run_id}</dd></div>
        <div><dt>Experimento</dt><dd>{run.experiment_id ?? '—'}</dd></div>
        <div><dt>Semilla</dt><dd>{run.seed ?? '—'}</dd></div>
        <div><dt>Mejor época</dt><dd>{run.best_epoch ?? '—'}</dd></div>
        <div><dt>SHA-256 del artefacto</dt><dd>{run.checkpoint_sha256}</dd></div>
        <div><dt>Evaluación de esta partición</dt><dd>{run.evaluation_ids[split]}</dd></div>
        <div><dt>Ejecución de decisión previa</dt><dd>{catalog.decision_run_id}</dd></div>
        <div><dt>Ejecución de evaluación final</dt><dd>{catalog.evaluation_run_id}</dd></div>
        <div><dt>Versión del catálogo · SHA-256 del inventario</dt><dd>{catalog.catalog_version}</dd></div>
      </dl>
      <h3 className="mt-5">Selección previa a la prueba</h3>
      <p className="muted">
        Sistema por F1 macro medio de validación. Checkpoint por F1 macro de validación,
        con desempate por menor pérdida logarítmica y después por menor semilla.
      </p>
      {Object.keys(run.hyperparameters).length > 0 && (
        <>
          <h3 className="mt-5">Hiperparámetros registrados</h3>
          <dl className="identifiers">
            {Object.entries(run.hyperparameters).map(([name, value]) => (
              <div key={name}><dt>{name}</dt><dd>{value == null ? '—' : String(value).replace('.', ',')}</dd></div>
            ))}
          </dl>
        </>
      )}
      <h3 className="mt-5">Fuentes del catálogo completo</h3>
      <p className="muted">Los archivos de detalle corresponden solo a R2, semilla 2.</p>
      <dl className="identifiers">
        {Object.entries(catalog.sources).map(([alias, hash]) => (
          <div key={alias}><dt>{sourceLabels[alias] ?? alias}</dt><dd>{hash}</dd></div>
        ))}
      </dl>
    </details>
  );
}

function CatalogView({ catalog, model }: { catalog: Catalog; model: Model | null }) {
  const deployed = catalog.runs.find(run => run.deployed)!;
  const [run, setRun] = useState(deployed);
  const [split, setSplit] = useState<Partition>('test');
  const system = catalog.systems.find(item => item.model_id === run.model_id)!;
  const runs = catalog.runs.filter(item => item.model_id === system.model_id);
  const n = catalog.counts[split];
  const evaluationId = run.evaluation_ids[split];

  function chooseSystem(id: string) {
    setRun(id === deployed.model_id ? deployed : catalog.runs.find(item => item.model_id === id)!);
  }

  return (
    <div className="experiments exp-stack">
      <section className="panel exp-catalog">
        <div className="panel-title">
          <h2 className="flex items-center gap-3"><Database size={20} aria-hidden />Catálogo histórico</h2>
          <p>{catalog.systems.length} sistemas · {catalog.runs.length} ejecuciones</p>
        </div>
        <div className="exp-fields">
          <label>Sistema
            <select value={system.model_id} onChange={event => chooseSystem(event.target.value)}>
              {catalog.systems.map(item => (
                <option value={item.model_id} key={item.model_id}>{item.model_id} · {item.name}</option>
              ))}
            </select>
          </label>
          <label>Ejecución y semilla
            <select value={run.run_key} onChange={event => setRun(runs.find(item => item.run_key === event.target.value)!)}>
              {runs.map(item => (
                <option value={item.run_key} key={item.run_key}>
                  {item.seed == null ? 'Sin semilla' : 'Semilla ' + item.seed} · {item.run_id}
                </option>
              ))}
            </select>
          </label>
          <label>Partición
            <select value={split} onChange={event => setSplit(event.target.value as Partition)}>
              <option value="val">Validación</option>
              <option value="test">Prueba</option>
            </select>
          </label>
        </div>
        <div className="exp-selection" role="status">
          <h3>
            {system.model_id} · {system.name}
            {run.seed != null && ' · Semilla ' + run.seed}
            {run.best_epoch != null && ' · Mejor época ' + run.best_epoch}
            {run.deployed && ' · Checkpoint desplegado'}
          </h3>
          <dl>
            <div><dt>F1 macro · ejecución</dt><dd>{decimal(run[split].f1_macro)}</dd></div>
            <div><dt>Exactitud · ejecución</dt><dd>{decimal(run[split].accuracy)}</dd></div>
            <div><dt>{partitionLabel[split]} · muestras</dt><dd>{n}</dd></div>
            <div><dt>F1 medio · {system.model_id} (n = {system.n})</dt><dd>{decimal(system[split].mean.f1_macro)}</dd></div>
          </dl>
        </div>
        <SeedComparison system={system} runs={runs} split={split} selected={run} />
        <Sources catalog={catalog} run={run} system={system} split={split} />
      </section>
      {run.detail ? (
        <ErrorBoundary key={run.run_key} fallback={
          <p className="error" role="alert">No se pudo abrir el detalle. Las comparaciones siguen disponibles.</p>
        }>
          <Evaluation id={evaluationId} version={catalog.catalog_version} run={run} split={split} n={n}
            labels={model?.labels_es} />
        </ErrorBoundary>
      ) : (
        <section className="panel heading" role="status">
          <h2>Detalle no disponible para esta ejecución</h2>
          <p>Solo R2, semilla 2 incluye curvas, matrices, métricas por categoría, errores, calibración y predicciones individuales.</p>
        </section>
      )}
      <SystemComparison systems={catalog.systems} selected={system} />
      <Latencies systems={catalog.systems} selected={system} benchmark={catalog.policy.benchmark} />
    </div>
  );
}

export default function Experiments({ model }: { model: Model | null }) {
  const result = useExperimentData(getCatalog);
  if (!result.data) return (
    <ReadState {...result} name="el catálogo experimental"
      hint="El catálogo local es opcional. Comprueba su instalación o consulta la Vista general." />
  );
  return <CatalogView catalog={result.data} model={model} />;
}
