import { useRef, useState } from 'react';
import { FileImage, LoaderCircle, ScanLine, UploadCloud } from 'lucide-react';
import type { Example } from '../../api/contracts';
import { Button } from '../../components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../components/ui/tooltip';
import type { Classifier } from './useClassifier';

export function Requirements() {
  return <p className="muted text-sm">RGB estática de 64 × 64 px · JPG, PNG o WebP · Hasta 10 MiB por archivo</p>;
}

interface Props {
  classifier: Classifier;
  examples: Example[];
}

export function ImagePicker({ classifier, examples }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { file, preview, busy, loadingExample, validating, error, select, openExample, run, result } = classifier;
  const map = result?.gradcam;

  return (
    <section className="panel image-picker">
      <div>
        <h2>{map ? 'Original y Grad-CAM' : 'Imagen de entrada'}</h2>
        <Requirements />
      </div>
      <div
        className="drop" data-dragging={dragging}
        onDragOver={event => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => {
          event.preventDefault();
          setDragging(false);
          const files = event.dataTransfer.files;
          if (files.length === 1) void select(files[0]);
          else classifier.reset('Elige una sola imagen o cambia a Lote para procesar varias.');
        }}
      >
        {preview ? (
          <div className={map ? 'cam' : 'preview'}>
            <figure>
              <img src={preview} alt="Imagen seleccionada" />
              {map && <figcaption>Original</figcaption>}
            </figure>
            {map && <figure><img src={map} alt="Mapa Grad-CAM" /><figcaption>Grad-CAM</figcaption></figure>}
          </div>
        ) : (
          <>
            <span className="upload-mark"><UploadCloud size={28} aria-hidden /></span>
            <strong>Arrastra una imagen aquí</strong>
          </>
        )}
        <div role="status" className="file-name">
          {loadingExample ? 'Cargando ejemplo…' : validating ? 'Comprobando imagen…' : file && (
            <><FileImage size={15} aria-hidden /><span>{file.name}</span></>
          )}
        </div>
        <input
          hidden type="file" ref={picker} accept="image/jpeg,image/png,image/webp"
          onChange={event => {
            if (event.target.files?.[0]) void select(event.target.files[0]);
            event.target.value = '';
          }}
        />
        <Button variant="outline" onClick={() => picker.current?.click()}>
          {preview ? 'Cambiar imagen' : 'Seleccionar archivo'}
        </Button>
      </div>
      {error && <div role="alert" className="error">{error}</div>}
      {map && <p className="muted text-sm">Activación relativa para «{result.scores[0].label}» sobre el original.
        El color no indica probabilidad por píxel, segmentación ni causalidad.</p>}
      <Button className="w-full" disabled={!file || busy} onClick={run}>
        {busy ? <LoaderCircle className="spin" size={18} aria-hidden /> : <ScanLine size={18} aria-hidden />}
        {busy ? 'Clasificando…' : 'Clasificar imagen'}
      </Button>
      {!!examples.length && (
        <div>
          <h3>Ejemplos de validación</h3>
          <TooltipProvider delayDuration={300}>
            <div className="thumbs">
              {examples.map(example => (
                <Tooltip key={example.class_id}>
                  <TooltipTrigger asChild>
                    <button aria-label={'Cargar ejemplo · ' + example.class_es} onClick={() => openExample(example)}>
                      <img src={example.url} alt="" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{example.class_es}</TooltipContent>
                </Tooltip>
              ))}
            </div>
          </TooltipProvider>
        </div>
      )}
    </section>
  );
}
