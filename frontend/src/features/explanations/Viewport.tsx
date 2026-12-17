import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Downloads } from './Downloads';
import { INITIAL_OPACITY, type Images } from './images';

const modes = ['Comparación', 'Original', 'Mapa', 'Superposición'] as const;
const initial = { zoom: 1, x: 0, y: 0 };
const maxZoom = 8;

function frame(zoom: number, x: number, y: number) {
  const limit = (zoom - 1) / 2;
  const clamp = (v: number) => Math.max(-limit, Math.min(limit, v));
  return { zoom, x: clamp(x), y: clamp(y) };
}

export function Viewport({ images }: { images: Images }) {
  const [mode, setMode] = useState<typeof modes[number]>('Comparación');
  const [opacity, setOpacity] = useState(INITIAL_OPACITY);
  const [view, setView] = useState(initial);
  const drag = useRef<{ id: number; x: number; y: number; start: typeof view } | null>(null);
  const overlay = useMemo(() => images.overlay(opacity), [images, opacity]);
  const { zoom, x, y } = view;

  function magnify(delta: number) {
    const next = Math.max(1, Math.min(maxZoom, zoom + delta));
    setView(frame(next, x * next / zoom, y * next / zoom));
  }

  function reset() {
    setView(initial);
    setOpacity(INITIAL_OPACITY);
  }

  function keyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case 'ArrowLeft': setView(frame(zoom, x - 0.1, y)); break;
      case 'ArrowRight': setView(frame(zoom, x + 0.1, y)); break;
      case 'ArrowUp': setView(frame(zoom, x, y - 0.1)); break;
      case 'ArrowDown': setView(frame(zoom, x, y + 0.1)); break;
      case '+': case '=': magnify(1); break;
      case '-': magnify(-1); break;
      case 'Home': reset(); break;
      default: return;
    }
    event.preventDefault();
  }

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (zoom === 1 || event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: view };
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const { left, top, width } = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    // Un toque centra ese punto y permite recorrer la imagen sin arrastrar.
    if (event.type === 'pointerup' && Math.hypot(dx, dy) < 3) {
      setView(frame(zoom, x + 0.5 - (event.clientX - left) / width, y + 0.5 - (event.clientY - top) / width));
    } else {
      setView(frame(zoom, start.start.x + dx / width, start.start.y + dy / width));
    }
  }

  function figure(src: string, alt: string, caption: string) {
    return (
      <figure key={alt}>
        <div className="cam-crop" data-zoomed={zoom > 1}
          onPointerDown={begin} onPointerMove={move} onPointerUp={move}
          onLostPointerCapture={() => { drag.current = null; }}>
          <img src={src} alt={alt} draggable={false}
            style={{ transform: `translate(${x * 100}%, ${y * 100}%) scale(${zoom})` }} />
        </div>
        <figcaption>{caption}</figcaption>
      </figure>
    );
  }

  return (
    <div className="cam-workspace">
      <div className="cam-display">
        <div className="cam-modes mode-switch" role="group" aria-label="Vista del mapa">
          {modes.map(item => (
            <button key={item} type="button" aria-pressed={mode === item}
              data-state={mode === item ? 'active' : 'inactive'} onClick={() => setMode(item)}>
              {item}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Encuadre" tabIndex={0} aria-describedby="cam-help"
          className="cam-pair" onKeyDown={keyDown}>
          {(mode === 'Comparación' || mode === 'Original') &&
            figure(images.data.original, 'Original RGB', 'Original RGB')}
          {mode === 'Mapa' && figure(images.map, 'Mapa de activación', 'Activación relativa')}
          {(mode === 'Comparación' || mode === 'Superposición') &&
            figure(overlay, 'Superposición Grad-CAM', 'Superposición · ' + opacity + ' %')}
        </div>
        <div className="cam-tools flex flex-wrap items-center justify-center gap-2">
          <Button variant="outline" aria-label="Alejar" disabled={zoom === 1} onClick={() => magnify(-1)}>
            <Minus size={18} aria-hidden />
          </Button>
          <span role="status" aria-label="Ampliación">{zoom}×</span>
          <Button variant="outline" aria-label="Acercar" disabled={zoom === maxZoom} onClick={() => magnify(1)}>
            <Plus size={18} aria-hidden />
          </Button>
          <Button variant="outline" onClick={reset}><RotateCcw size={16} aria-hidden />Restablecer</Button>
        </div>
        <p id="cam-help" className="muted">
          Acerca con + y aleja con −. Toca, arrastra o usa las flechas sobre el encuadre ampliado.
          Inicio restablece encuadre y opacidad.
        </p>
      </div>
      <div className="cam-info">
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="cam-opacity">Opacidad</label>
            <strong>{opacity} %</strong>
          </div>
          <input type="range" id="cam-opacity" min="0" max="100" step="1" value={opacity}
            aria-valuetext={opacity + ' %'} onChange={e => setOpacity(e.currentTarget.valueAsNumber)} />
          <p className="muted">Afecta solo a la superposición, en proporción a la intensidad.</p>
        </div>
        <div>
          <h3>Intensidad relativa</h3>
          <div className="cam-scale" aria-hidden />
          <div className="flex justify-between muted"><span>0 · Mínima</span><span>1 · Máxima</span></div>
          <p>
            Cada mapa se normaliza por separado para esta entrada y clase. No compares magnitudes
            absolutas entre mapas. No representa probabilidades por píxel, no equivale a segmentación
            semántica y no demuestra causalidad.
          </p>
        </div>
        <Downloads images={images} overlay={overlay} opacity={opacity} />
      </div>
    </div>
  );
}
