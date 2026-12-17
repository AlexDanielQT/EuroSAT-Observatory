import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { FileImage, Grid2X2, MapPin, Play } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { ErrorBoundary } from '../../components/Layout';
import { percent } from '../../utils/format';
import { Results } from './Results';
import { grid, labels, STEP, summary, type ScenePreview } from './types';
import { useScene } from './useScene';
import './scenes.css';

const GeoPanel = lazy(() => import('../geo/GeoPanel'));

function Details({ preview }: { preview: ScenePreview }) {
  const { width, height, metadata } = preview;
  const { total, remainder, cols, rows } = grid(preview);
  return <div className="scene-preview">
    <img src={preview.original} width={width} height={height} alt="Vista previa de la escena RGB" />
    <div className="scene-stack">
      <div>
        <span className="eyebrow">{width} × {height} px · RGB</span>
        <h2>{total} {total === 1 ? 'parche completo' : 'parches completos'} · {cols} × {rows}</h2>
      </div>
      {remainder > 0 && <p>Se descartan {remainder} píxeles en los bordes. Sobran {width % STEP} columnas
        a la derecha y {height % STEP} filas abajo.</p>}
      {!metadata && <p>Sensor y resolución espacial desconocidos.</p>}
      <p>{preview.mask ? 'Píxeles utilizables · ' + percent(preview.usable_fraction) +
        '. Se excluye el parche entero si contiene algún píxel no válido.' : 'Calidad sin evaluar. No se proporcionó máscara.'}</p>
      <details className="provenance">
        <summary>Identidad de la escena</summary>
        <dl>
          <dt>Archivo · SHA-256</dt><dd>{preview.input_sha256}</dd>
          <dt>Píxeles RGB · SHA-256</dt><dd>{preview.pixel_sha256}</dd>
        </dl>
      </details>
    </div>
  </div>;
}

export default function ScenePanel() {
  const { preview, mode, job, error, busy, locked, running, load, submit, replace, key, expired } = useScene();
  const [selected, onSelect] = useState(0);
  const [opacity, setOpacity] = useState(.7);
  const [filter, setFilter] = useState<number | null>(null);
  const image = useRef<HTMLInputElement>(null);
  const mask = useRef<HTMLInputElement>(null);
  const [masked, setMasked] = useState(false);
  const counts = job && summary(job);

  const reset = useCallback(() => {
    onSelect(0);
    setFilter(null);
    setOpacity(.7);
  }, []);
  const onPreview = useCallback((next: ScenePreview | null) => {
    reset();
    replace(next, 'geo');
  }, [replace, reset]);

  function clearMask() {
    if (mask.current) mask.current.value = '';
    setMasked(false);
  }

  return <div className="scene-stack">
    <section className="panel scene-stack">
      <div>
        <h2>Analizar una escena</h2>
        <p>R2 clasifica parches de 64 × 64 píxeles sin solapamiento. El resultado es exploratorio.
          No representa segmentación semántica ni superficies verificadas.</p>
      </div>
      <div className="scene-row" role="group" aria-label="Origen de la escena">
        <Button disabled={locked} variant="outline" aria-pressed={mode === 'local'} onClick={() => {
          if (mode !== 'local') { clearMask(); reset(); replace(null, 'local'); }
        }}><FileImage size={18} aria-hidden />Cargar imagen local</Button>
        <Button disabled={locked} variant="outline" aria-pressed={mode === 'geo'} onClick={() => {
          if (mode !== 'geo') { reset(); replace(null, 'geo'); }
        }}><MapPin size={18} aria-hidden />Seleccionar región geográfica</Button>
        <Button disabled={locked} variant="outline" aria-pressed={mode === 'example'}
          onClick={() => { reset(); void load(); }}>
          <Grid2X2 size={18} aria-hidden />Probar mosaico de ejemplo
        </Button>
      </div>
      {mode === 'local' && <form className="scene-stack" onSubmit={e => {
        e.preventDefault();
        const file = image.current?.files?.[0];
        if (file) { reset(); void load(file, mask.current?.files?.[0]); }
      }} onChange={() => { reset(); replace(null); }}>
        <p>PNG o JPEG RGB de 8 bits, entre 64 y 2048 px por eje y hasta 16 MiB. Se respeta el orden
          físico de los píxeles, sin giros EXIF ni cambio de escala.</p>
        <div className="scene-row">
          <label>Imagen RGB<input required disabled={locked} ref={image} type="file" accept="image/png,image/jpeg"
            onChange={clearMask} /></label>
          <label>Máscara opcional<input disabled={locked} ref={mask} type="file" accept="image/png"
            onChange={e => setMasked(!!e.target.files?.length)} /></label>
          {masked && <Button type="button" variant="outline" disabled={locked}
            onClick={() => { clearMask(); reset(); replace(null); }}>Quitar máscara</Button>}
          <Button type="submit" disabled={locked} variant="outline">Previsualizar escena</Button>
        </div>
        <details className="muted">
          <summary>Requisitos de la máscara de calidad</summary>
          PNG de 8 bits en escala de grises, hasta 5 MiB, de idénticas dimensiones y alineación.
          0 válido · 1 sin datos · 2 defectuoso · 3 sombra · 4 nube · 5 otra exclusión.
        </details>
      </form>}
      {mode === 'example' && <p>Diez ejemplos de validación colocados en una cuadrícula artificial,
        sin continuidad geográfica.</p>}
      <p className="muted">El análisis es temporal y no se añade al historial. Exporta los resultados
        antes de cambiar de escena o recargar la página.</p>
    </section>
    {mode === 'geo' && <ErrorBoundary fallback={
      <p role="alert" className="error">No se pudo abrir el mapa. Puedes cargar una escena local.</p>}>
      <Suspense fallback={<p role="status">Cargando mapa…</p>}>
        <GeoPanel {...{ preview, job, selected, onSelect, opacity, filter, onPreview }} disabled={locked} />
      </Suspense>
    </ErrorBoundary>}
    {busy === 'preparing' && <p role="status">Preparando la escena…</p>}
    {error && <div role="alert" className="error">
      {error}
      {running && <Button variant="outline" onClick={() => { reset(); replace(null); }}>
        Desvincular sin cancelar el trabajo
      </Button>}
    </div>}
    {preview && <section className="panel scene-stack">
      <Details preview={preview} />
      {job && counts && <>
        <div className="scene-row">
          <h3 role="status">{expired ? 'Última revisión disponible' : labels[job.status]} · {counts.processed} de {job.cells.length}</h3>
          <progress aria-label="Progreso de la escena" max={job.cells.length} value={counts.processed} />
        </div>
        <p>Clasificados {counts.ok} · Excluidos {counts.excluded} · Fallidos {counts.failed} · Pendientes {counts.pending}.
          Cobertura clasificada · {percent(counts.ok * STEP ** 2 / (preview.width * preview.height))} de los píxeles.</p>
      </>}
      {!expired && (!job || running) && <div className="scene-row">
        <Button variant={running ? 'outline' : 'default'} disabled={!!busy} onClick={submit}>
          {!job && <Play size={17} aria-hidden />}
          {busy === 'starting' ? 'Iniciando…' : busy === 'cancelling' ? 'Cancelando…'
            : running ? 'Cancelar análisis' : key ? 'Reintentar análisis' : 'Clasificar escena'}
        </Button>
      </div>}
    </section>}
    {job && preview && <Results {...{ preview, job, selected, onSelect, filter, opacity, setFilter, setOpacity }} />}
  </div>;
}
