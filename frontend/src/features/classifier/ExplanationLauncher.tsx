import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Layers, X } from 'lucide-react';
import type { Prediction } from '../../api/contracts';
import { ErrorBoundary } from '../../components/Layout';
import { Button } from '../../components/ui/button';

const Viewer = lazy(() => import('../explanations/ExplanationViewer'));

interface Props {
  file: File;
  prediction: Prediction;
}

export function ExplanationLauncher(props: Props) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'start' });
  }, [open]);

  return (
    <section ref={panel} tabIndex={-1} aria-labelledby="cam-title" className="panel mt-(--gap) scroll-mt-4">
      <div className="panel-title" style={{ marginBottom: open ? '1rem' : 0 }}>
        <div>
          <span className="eyebrow">Explicación local · {props.prediction.provenance.model_id}</span>
          <h2 id="cam-title">Visor Grad-CAM</h2>
          <p>Explora la activación de cada clase sin añadir otra fila al historial.</p>
        </div>
        <Button variant={open ? 'outline' : 'default'} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <><X size={17} aria-hidden />Cerrar visor</> :
            <><Layers size={17} aria-hidden />Abrir visor Grad-CAM</>}
        </Button>
      </div>
      {open && <ErrorBoundary fallback={
        <p role="alert" className="error">No se pudo abrir el visor. La comparación original sigue disponible.</p>
      }>
        <Suspense fallback={<p role="status">Cargando visor…</p>}>
          <Viewer {...props} />
        </Suspense>
      </ErrorBoundary>}
    </section>
  );
}
