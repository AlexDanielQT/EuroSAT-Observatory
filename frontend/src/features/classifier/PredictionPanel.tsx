import { ChartNoAxesColumn, Download, LoaderCircle, ScanLine } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Provenance } from '../../components/Provenance';
import { exportPrediction } from '../../utils/exports';
import { millis, softmax } from '../../utils/format';
import type { Classifier } from './useClassifier';

export function PredictionPanel({ classifier }: { classifier: Classifier }) {
  const { result, busy, file, elapsed } = classifier;
  const winner = result?.scores[0];

  return (
    <section className="panel inference">
      <div className="panel-title">
        <h2>Resultado de inferencia</h2>
        {result && <Button variant="outline" size="sm" onClick={() => exportPrediction(result)}>
          <Download size={16} aria-hidden /> Exportar JSON
        </Button>}
      </div>
      <div role="status" className="sr-only">
        {busy ? 'Clasificando imagen…' : winner && result &&
          [result.filename, winner.label, softmax(winner.score)].join(' · ')}
      </div>
      {winner && result ? (
        <>
          <div className="prediction">
            <span className="eyebrow">Categoría predicha</span>
            <div className="flex flex-wrap justify-between gap-2">
              <h3>{winner.label}</h3><strong>{softmax(winner.score)}</strong>
            </div>
            <p>{result.filename} · {winner.class}</p>
          </div>
          <div>
            <h3>Puntuaciones softmax</h3>
            <p className="muted text-sm">Distribución sin calibrar · De mayor a menor puntuación</p>
          </div>
          <ol className="scores">
            {result.scores.map(score => (
              <li key={score.class_id}>
                <span>{score.label}</span>
                <span className="score-track" aria-hidden><i style={{ width: (100 * score.score) + '%' }} /></span>
                <b>{softmax(score.score)}</b>
              </li>
            ))}
          </ol>
          <div className="timing">
            <dl className="flex flex-wrap gap-x-8 gap-y-2">
              <div><dt>Tiempo de predicción</dt><dd>{millis(result.latency_ms)}</dd></div>
              <div><dt>Solicitud completa</dt><dd>{millis(elapsed)}</dd></div>
            </dl>
            <p className="muted text-sm">La solicitud incluye red, espera, predicción y Grad-CAM. La predicción mide solo el cálculo del modelo con preprocesamiento y softmax.</p>
            <Provenance source={result.provenance} />
          </div>
        </>
      ) : (
        <div className="empty grow">
          {busy ? <LoaderCircle size={34} className="spin" aria-hidden /> :
            file ? <ScanLine size={34} aria-hidden /> : <ChartNoAxesColumn size={38} aria-hidden />}
          <h3>{busy ? 'Calculando puntuaciones…' : file ? 'Imagen lista para clasificar' : 'Esperando una imagen'}</h3>
          <p>{busy ? 'Preparando la predicción y Grad-CAM.' : file
            ? 'Pulsa «Clasificar imagen» para iniciar el análisis.'
            : 'Sube un parche o elige un ejemplo para ver la categoría predicha y la distribución de puntuaciones.'}</p>
        </div>
      )}
    </section>
  );
}
