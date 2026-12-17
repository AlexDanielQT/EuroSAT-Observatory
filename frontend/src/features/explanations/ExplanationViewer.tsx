import { useRef } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { Prediction } from '../../api/contracts';
import { Button } from '../../components/ui/button';
import { useExplanation } from './useExplanation';
import { Viewport } from './Viewport';
import '../../styles/explanations.css';

interface Props {
  file: File;
  prediction: Prediction;
}

export default function ExplanationViewer({ file, prediction }: Props) {
  const { images, target, error, select } = useExplanation(file, prediction);
  const selector = useRef<HTMLSelectElement>(null);
  const classes = [...prediction.scores].sort((a, b) => a.class_id - b.class_id);
  const winner = prediction.scores[0];
  const data = images?.data;

  return (
    <>
      <div className="cam-target">
        <div>
          <span className="muted">Clase predicha</span>
          <strong>{winner.label} · ID {winner.class_id}</strong>
        </div>
        <label>
          Clase objetivo
          <select ref={selector} value={target} onChange={e => select(Number(e.target.value))}>
            {classes.map(s => <option key={s.class_id} value={s.class_id}>{s.class_id} · {s.label}</option>)}
          </select>
        </label>
        <div role="status">
          {data && <>
            <span className="muted">Clase explicada</span>
            <strong>{classes[target].label} · ID {target}</strong>
          </>}
          {!data && !error && <span className="inline-flex items-center gap-2">
            <LoaderCircle size={18} className="spin" aria-hidden />Calculando explicación…
          </span>}
        </div>
      </div>
      {error && <div role="alert" className="error flex flex-wrap items-center gap-3">
        <span className="grow min-w-0">No se pudo obtener la explicación. {error}</span>
        <Button variant="outline" onClick={() => { selector.current?.focus(); select(target); }}>
          Reintentar explicación
        </Button>
      </div>}
      {data?.constant && <p role="status" className="cam-constant">
        <strong>Mapa constante.</strong> El rango de activación es nulo. Todos los valores son cero
        y la superposición coincide con el original.
      </p>}
      {images && <Viewport images={images} />}
      {data && <details className="provenance">
        <summary>{data.provenance.model_id} · {data.layer} · Rejilla de 7 × 7 ampliada a 64 × 64 px</summary>
        <dl className="identifiers">
          <div><dt>Análisis local</dt><dd>{data.analysis_id}</dd></div>
          <div><dt>Fecha UTC</dt><dd>{data.created}</dd></div>
          <div><dt>SHA-256 del archivo</dt><dd>{data.input_sha256}</dd></div>
          <div><dt>SHA-256 de los píxeles RGB</dt><dd>{data.pixel_sha256}</dd></div>
          <div><dt>SHA-256 del checkpoint</dt><dd>{data.provenance.checkpoint_sha256}</dd></div>
        </dl>
      </details>}
    </>
  );
}
