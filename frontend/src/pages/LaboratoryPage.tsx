import { lazy, Suspense, useState } from 'react';
import { ChartNoAxesCombined, Fingerprint } from 'lucide-react';
import type { Metric, Model } from '../api/contracts';
import { ErrorBoundary } from '../components/Layout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { percent } from '../utils/format';

const MetricChart = lazy(() => import('../components/MetricChart').then(m => ({ default: m.MetricChart })));
const Experiments = lazy(() => import('../features/experiments/Experiments'));
const milliseconds = new Intl.NumberFormat('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Checkpoint({ model }: { model: Model }) {
  return (
    <section className="panel deployment">
      <div className="flex items-center gap-3">
        <Fingerprint size={21} aria-hidden="true" />
        <h2>Checkpoint desplegado</h2>
      </div>
      <p className="model-name">ResNet18 <span>{model.model_id}</span></p>
      <p>Semilla {model.seed} · Mejor época {model.best_epoch}</p>
      <dl className="model-specs">
        <div><dt>F1 macro de prueba</dt><dd>{percent(model.test_metrics.f1_macro)}</dd></div>
        <div><dt>Exactitud de prueba</dt><dd>{percent(model.test_metrics.accuracy)}</dd></div>
        <div><dt>Evaluación</dt><dd>CUDA AMP · T4</dd></div>
        <div><dt>Inferencia local</dt><dd>CPU · FP32</dd></div>
      </dl>
      <details>
        <summary>Identificadores y huella</summary>
        <dl className="identifiers">
          <div><dt>Ejecución</dt><dd>{model.run_id}</dd></div>
          <div><dt>Experimento</dt><dd>{model.experiment_id}</dd></div>
          <div><dt>SHA-256</dt><dd>{model.checkpoint_sha256}</dd></div>
        </dl>
      </details>
    </section>
  );
}

function Results({ metrics, motorId }: { metrics: Metric[]; motorId?: string }) {
  return (
    <section className="panel lab-results">
      <h2>Métricas y latencias</h2>
      <p>Medianas de latencia registradas en Colab. El guion indica que falta la medición.</p>
      <table className="lab-table">
        <caption className="sr-only">Resultados experimentales por sistema y latencias en milisegundos</caption>
        <thead>
          <tr>
            <th scope="col">Sistema</th>
            <th scope="col">F1 macro<br />Validación</th>
            <th scope="col">F1 macro<br />Prueba</th>
            <th scope="col">Exactitud<br />Prueba</th>
            <th scope="col">Parámetros</th>
            <th scope="col">CPU (ms)</th>
            <th scope="col">GPU (ms)</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(metric => (
            <tr key={metric.id} className={metric.id === motorId ? 'selected' : undefined}>
              <th scope="row">
                <span className="system-id">{metric.id}</span>
                <span>{metric.name}</span>
                {metric.id === motorId && <small>Arquitectura desplegada</small>}
              </th>
              <td><span aria-hidden>F1 · Validación</span>{percent(metric.val)}</td>
              <td><span aria-hidden>F1 · Prueba</span>{percent(metric.test)}</td>
              <td><span aria-hidden>Exactitud · Prueba</span>{percent(metric.accuracy)}</td>
              <td><span aria-hidden>Parámetros</span>{metric.parameters.toLocaleString('es')}</td>
              <td><span aria-hidden>CPU (ms)</span>{milliseconds.format(metric.cpu)}</td>
              <td><span aria-hidden>GPU (ms)</span>{metric.gpu === null ? '—' : milliseconds.format(metric.gpu)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface Props {
  model: Model | null;
  metrics: Metric[];
  loading: boolean;
}

function Overview({ model, metrics, loading }: Props) {
  return (
    <div className="grid gap-(--gap)">
      <div className="analysis-grid">
        <section className="panel chart-panel">
          <div className="panel-title">
            <div>
              <h2>F1 macro por arquitectura</h2>
              <p>Resultados agregados · Tres semillas para las redes neuronales</p>
            </div>
            <div className="chart-legend flex flex-wrap gap-4">
              <span><i className="swatch validation" />Validación</span>
              <span><i className="swatch test" />Prueba</span>
            </div>
          </div>
          {metrics.length ? (
            <ErrorBoundary fallback={
              <p className="error" role="alert">No se pudo cargar el gráfico. Los valores están disponibles en la tabla de métricas.</p>
            }>
              <Suspense fallback={<p className="empty" role="status">Cargando gráfico…</p>}>
                <MetricChart metrics={metrics} />
              </Suspense>
            </ErrorBoundary>
          ) : (
            <p className="empty" role="status">{loading ? 'Cargando métricas…' : 'Métricas no disponibles.'}</p>
          )}
        </section>
        {model && <Checkpoint model={model} />}
      </div>
      {metrics.length > 0 && <Results metrics={metrics} motorId={model?.model_id} />}
    </div>
  );
}

export function LaboratoryPage(props: Props) {
  const [visited, setVisited] = useState(false);
  return (
    <Tabs defaultValue="overview" className="grid gap-(--gap) min-w-0"
      onValueChange={value => { if (value === 'experiments') setVisited(true); }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="heading">
          <span className="eyebrow"><ChartNoAxesCombined size={16} aria-hidden="true" />Evaluación experimental</span>
          <h1>Laboratorio neuronal</h1>
          <p>Compara los resultados históricos de validación y prueba. Solo el checkpoint desplegado procesa imágenes en este equipo.</p>
        </div>
        <TabsList aria-label="Laboratorio neuronal">
          <TabsTrigger value="overview">Vista general</TabsTrigger>
          <TabsTrigger value="experiments">Experimentos</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="overview" className="min-w-0"><Overview {...props} /></TabsContent>
      <TabsContent value="experiments" forceMount={visited || undefined} className="min-w-0 data-[state=inactive]:hidden">
        <ErrorBoundary fallback={
          <p className="error" role="alert">No se pudo abrir Experimentos. Puedes consultar la Vista general.</p>
        }>
          <Suspense fallback={<p className="empty" role="status">Cargando experimentos…</p>}>
            <Experiments model={props.model} />
          </Suspense>
        </ErrorBoundary>
      </TabsContent>
    </Tabs>
  );
}
