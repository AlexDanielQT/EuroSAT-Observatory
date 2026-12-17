import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { ErrorBoundary } from '../../components/Layout';
import { softmax } from '../../utils/format';
import { patch } from './api';
import { grid, labels, STEP, type Cell, type SceneJob, type ScenePreview } from './types';

const Viewer = lazy(() => import('../explanations/ExplanationViewer'));

function Explanation({ job, cell }: { job: SceneJob; cell: Cell }) {
  const [crop, setCrop] = useState<Awaited<ReturnType<typeof patch>>>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function open() {
    const controller = active.current = new AbortController();
    setLoading(true);
    setError('');
    try {
      const result = await patch(job, cell, controller.signal);
      if (!controller.signal.aborted) setCrop(result);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Recorte no disponible.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="panel scene-stack" aria-label="Explicación del parche">
    <div className="scene-row">
      <h3>Grad-CAM · fila {cell.row}, columna {cell.col}</h3>
      <Button variant="outline" disabled={loading} aria-expanded={!!crop}
        onClick={() => crop ? setCrop(undefined) : void open()}>
        <Layers size={17} aria-hidden />
        {crop ? 'Cerrar visor' : loading ? 'Verificando recorte…' : 'Explorar Grad-CAM'}
      </Button>
    </div>
    {error && <div role="alert" className="error">{error}</div>}
    {crop && <ErrorBoundary fallback={<p role="alert">No se pudo abrir el visor.</p>}>
      <Suspense fallback={<p role="status">Cargando visor…</p>}><Viewer {...crop} /></Suspense>
    </ErrorBoundary>}
  </section>;
}

interface Props {
  job: SceneJob;
  preview: ScenePreview;
  selected: number;
  onSelect: (index: number) => void;
}

function Axis({ label, value, size, onChange }:
  { label: string; value: number; size: number; onChange: (n: number) => void }) {
  return <label>{label}
    <select value={value} onChange={e => onChange(Number(e.target.value))}>
      {Array.from({ length: size }, (_, n) => <option key={n} value={n}>{n}</option>)}
    </select>
  </label>;
}

export function Inspector({ job, preview, selected, onSelect }: Props) {
  const { cols, rows } = grid(preview);
  const cell = job.cells[selected];
  const { row, col } = cell;
  const x = STEP * col, y = STEP * row;
  const crop = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  useLayoutEffect(() => {
    image.current = new Image();
    image.current.src = preview.original;
  }, [preview]);
  useLayoutEffect(() => {
    const scene = image.current!;
    const ctx = crop.current!.getContext('2d');
    ctx?.clearRect(0, 0, STEP, STEP);
    const draw = () => ctx?.drawImage(scene, x, y, STEP, STEP, 0, 0, STEP, STEP);
    if (scene.complete && scene.naturalWidth) draw();
    else scene.onload = draw;
    return () => { scene.onload = null; };
  }, [preview, x, y]);

  return <>
    <section className="panel scene-stack">
      <div className="scene-row">
        <h2>Inspeccionar parche</h2>
        <Axis label="Fila" value={row} size={rows} onChange={n => onSelect(n * cols + col)} />
        <Axis label="Columna" value={col} size={cols} onChange={n => onSelect(row * cols + n)} />
      </div>
      <div className="scene-row">
        <canvas className="scene-patch" ref={crop} width={STEP} height={STEP}
          role="img" aria-label={`Parche original de fila ${row}, columna ${col}`} />
        <div>
          <span className="eyebrow">X {x} · Y {y} · 64 × 64 px</span>
          <h3 role="status">{cell.scores[0]?.label ?? labels[cell.status]}</h3>
          <p>{cell.reasons.join(' · ')}</p>
        </div>
      </div>
      {cell.status === 'ok' && <>
        <p className="muted">Puntuaciones softmax sin calibrar, con el ID de cada clase.</p>
        <ol className="scores">{cell.scores.map(score => <li key={score.class_id}>
          <span>{score.class_id} · {score.label}</span>
          <span className="score-track" aria-hidden><i style={{ width: (100 * score.score) + '%' }} /></span>
          <b>{softmax(score.score)}</b>
        </li>)}</ol>
      </>}
      <details className="provenance">
        <summary>SHA-256 del parche</summary><p>{cell.pixel_sha256}</p>
      </details>
    </section>
    {cell.status === 'ok' && <Explanation key={job.job_id + '-' + selected} job={job} cell={cell} />}
  </>;
}
