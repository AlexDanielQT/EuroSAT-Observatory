import { useLayoutEffect, useRef, useState } from 'react';
import { Provenance } from '../../components/Provenance';
import { Button } from '../../components/ui/button';
import { percent } from '../../utils/format';
import { draw, mosaicPNG, sceneCSV, sceneJSON } from './mosaic';
import { grid, labels, palette, STEP, summary, type SceneJob, type ScenePreview } from './types';
import { Inspector } from './Inspector';

interface Props {
  preview: ScenePreview;
  job: SceneJob;
  selected: number;
  onSelect: (index: number) => void;
  opacity: number;
  filter: number | null;
  setOpacity: (n: number) => void;
  setFilter: (n: number | null) => void;
}

export function Results(props: Props) {
  const { preview, job, selected, onSelect, opacity, filter, setOpacity, setFilter } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [showRows, setShowRows] = useState(false);
  const { cols, rows } = grid(preview);
  const counts = summary(job);
  const classes = [...(job.cells.find(c => c.status === 'ok')?.scores ?? [])].sort((a,b) => a.class_id - b.class_id);
  const cell = job.cells[selected];

  useLayoutEffect(() => {
    draw(canvas.current!, preview, job, filter, selected);
  }, [preview, job, filter, selected]);

  return <>
    <div className="scene-results">
      <section className="panel scene-stack">
        <h2>Mosaico por categoría</h2>
        <div className="scene-row">
          <label>Categoría visible
            <select value={filter ?? ''} onChange={e => setFilter(e.target.value === '' ? null : Number(e.target.value))}>
              <option value="">Todas las categorías</option>
              {classes.map(c => <option key={c.class_id} value={c.class_id}>{c.class_id} · {c.label}</option>)}
            </select>
          </label>
          <label>Opacidad del mosaico · {Math.round(opacity * 100)} %
            <input aria-label="Opacidad del mosaico" type="range" value={Math.round(opacity * 100)}
              min={0} max={100} onChange={e => setOpacity(e.target.valueAsNumber / 100)} />
          </label>
        </div>
        <div className="scene-frame" style={{ maxWidth: preview.width * 2 }}>
          <img src={preview.original} alt="Escena física bajo el mosaico" />
          <canvas ref={canvas} width={preview.width} height={preview.height}
            style={{ opacity }} aria-hidden
            onClick={e => {
              const rect = e.currentTarget.getBoundingClientRect();
              const col = Math.floor((e.clientX - rect.left) * preview.width / rect.width / STEP);
              const row = Math.floor((e.clientY - rect.top) * preview.height / rect.height / STEP);
              if (col >= 0 && col < cols && row >= 0 && row < rows) onSelect(row * cols + col);
            }} />
        </div>
        <p className="muted">Pulsa una celda o usa los selectores de fila y columna desde 0.
          El filtro afecta solo al color de las clasificadas. Selección actual · {cell.row}, {cell.col}.</p>
        <p className="muted">× Excluido · ! Fallido · … Pendiente · Franja oscura sin clasificar</p>
        {classes.length > 0 && <>
          <h3>Distribución de los {counts.ok} parches clasificados</h3>
          <ul className="scene-legend">{classes.map(({ class_id: id, label }) =>
            <li key={id}>
              <span className="scene-chip" style={{ background: palette[id] }} aria-hidden />
              <span>{id} · {label}</span>
              <b>{counts.classes[id]} · {percent(counts.classes[id] / counts.ok)}</b>
            </li>)}</ul>
        </>}
        <details onToggle={e => setShowRows(e.currentTarget.open)}>
          <summary>Tabla de los {job.cells.length} parches</summary>
          {showRows && <div className="scene-table"><table>
            <thead><tr><th>Fila, col.</th><th>Resultado</th><th>Motivo</th></tr></thead>
            <tbody>{job.cells.map((c, i) =>
              <tr key={i}>
                <td><button aria-label={`Inspeccionar fila ${c.row}, columna ${c.col}`}
                  aria-pressed={selected === i} onClick={() => onSelect(i)}>{c.row}, {c.col}</button></td>
                <td>{c.scores[0]?.label ?? labels[c.status]}</td>
                <td>{c.reasons.join(' · ') || '—'}</td>
              </tr>)}</tbody>
          </table></div>}
        </details>
      </section>
      <Inspector {...props} />
    </div>
    <section className="panel scene-stack">
      <h2>Exportar análisis</h2>
      <p>Los archivos contienen los {job.cells.length} parches de la revisión {job.revision}, incluidos los que no tienen
        predicción. El filtro y la opacidad solo cambian la visualización. {job.status !== 'completed' && 'Resultado parcial.'}</p>
      <div className="scene-row">
        <Button variant="outline" onClick={() => sceneCSV(preview, job)}>Exportar CSV</Button>
        <Button variant="outline" onClick={() => sceneJSON(preview, job)}>Exportar JSON</Button>
        <Button variant="outline" onClick={() => mosaicPNG(preview, job)}>Mosaico PNG</Button>
      </div>
      <p className="muted">Trabajo · {job.job_id}</p>
      <Provenance source={job.provenance} />
    </section>
  </>;
}
