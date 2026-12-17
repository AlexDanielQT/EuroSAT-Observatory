import { ArrowRight, ArrowUpRight, Cpu, Layers, Satellite, ScanLine } from 'lucide-react';
import type { Example, Metric, Model } from '../api/contracts';
import { percent } from '../utils/format';

interface Props {
  model: Model | null;
  metrics: Metric[];
  examples: Example[];
  loadingExamples: boolean;
  loadingMetrics: boolean;
}

function Deployment({ model }: { model: Model }) {
  return (
    <section className="panel deployment">
      <div className="flex items-center gap-3">
        <Cpu size={21} aria-hidden="true" />
        <h2>Modelo desplegado</h2>
      </div>
      <p className="model-name">ResNet18 <span>{model.model_id}</span></p>
      <p>Ajuste fino · Inferencia local</p>
      <dl className="model-specs">
        <div><dt>Motor</dt><dd>CPU · FP32</dd></div>
        <div><dt>Parámetros</dt><dd>{model.parameters.toLocaleString('es')}</dd></div>
        <div><dt>Semilla</dt><dd>{model.seed}</dd></div>
        <div><dt>Mejor época</dt><dd>{model.best_epoch}</dd></div>
      </dl>
    </section>
  );
}

function Overview({ model }: { model: Model }) {
  return (
    <section className="panel stats" aria-label="Métricas del checkpoint desplegado">
      <div>
        <h2>Prueba del checkpoint</h2>
        <p>{model.model_id} · Semilla {model.seed} · CUDA AMP</p>
      </div>
      <dl>
        <div><dt>Exactitud</dt><dd>{percent(model.test_metrics.accuracy)}</dd></div>
        <div><dt>F1 macro</dt><dd>{percent(model.test_metrics.f1_macro)}</dd></div>
        <div><dt>Imágenes de prueba</dt><dd>{model.test_n.toLocaleString('es', { useGrouping: true })}</dd></div>
        <div><dt>Categorías</dt><dd>{model.labels.length}</dd></div>
      </dl>
    </section>
  );
}

function Comparison({ metrics, loading, motorId }: { metrics: Metric[]; loading: boolean; motorId?: string }) {
  return (
    <section className="panel comparison">
      <div className="panel-title">
        <div>
          <h2>F1 macro por arquitectura</h2>
          <p>Resultados agregados · Tres semillas para las redes neuronales</p>
        </div>
        <a className="text-link" href="#/laboratorio">Ver laboratorio <ArrowUpRight size={16} aria-hidden="true" /></a>
      </div>
      {metrics.length ? (
        <table className="mini-chart">
          <caption className="sr-only">Comparación de F1 macro en validación y prueba</caption>
          <thead>
            <tr>
              <th scope="col">Sistema</th>
              <th aria-hidden="true" />
              <th scope="col"><i className="swatch validation" />Validación</th>
              <th scope="col"><i className="swatch test" />Prueba</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map(metric => (
              <tr key={metric.id} className={metric.id === motorId ? 'selected' : undefined}>
                <th scope="row"><span>{metric.id}</span> {metric.name}</th>
                <td aria-hidden="true">
                  <i className="validation" style={{ width: metric.val * 100 + '%' }} />
                  <i className="test" style={{ width: metric.test * 100 + '%' }} />
                </td>
                <td>{percent(metric.val)}</td>
                <td>{percent(metric.test)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p role="status">{loading ? 'Cargando métricas…' : 'Métricas no disponibles.'}</p>
      )}
    </section>
  );
}

export function HomePage({ model, metrics, examples, loadingExamples, loadingMetrics }: Props) {
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow"><Satellite size={17} aria-hidden="true" />Observación terrestre</span>
          <h1>Clasifica la <em>cobertura del suelo</em></h1>
          <p>Analiza imágenes satelitales con ResNet18. Sube un parche RGB o utiliza un ejemplo de EuroSAT.</p>
          <div className="hero-actions flex flex-wrap gap-3">
            <a href="#/clasificador" className="primary">
              <ScanLine size={18} aria-hidden="true" />Nueva clasificación <ArrowRight size={17} aria-hidden="true" />
            </a>
            <a href="#/explorador" className="secondary">
              <Layers size={17} aria-hidden="true" />Ver ejemplos
            </a>
          </div>
        </div>
        <figure className="sample-strip">
          {examples.length ? (
            <>
              <div className="mosaic" aria-hidden="true">
                {examples.map(example => (
                  <img key={example.class_id} src={example.url} width="64" height="64" alt="" />
                ))}
              </div>
              <figcaption className="flex flex-wrap justify-between gap-2">
                <span>EuroSAT · Validación</span><span>RGB / 64 × 64 px</span>
              </figcaption>
            </>
          ) : (
            <p className="empty" role="status">{loadingExamples ? 'Cargando ejemplos…' : 'Ejemplos no disponibles.'}</p>
          )}
        </figure>
      </section>
      {model && <Overview model={model} />}
      <div className="analysis-grid">
        <Comparison metrics={metrics} loading={loadingMetrics} motorId={model?.model_id} />
        {model && <Deployment model={model} />}
      </div>
    </>
  );
}
