import { useRef } from 'react';
import { CheckCircle2, CircleAlert, FileImage, LoaderCircle, Play, UploadCloud } from 'lucide-react';
import { ExportCsvButton } from '../../components/ExportCsvButton';
import { Provenance } from '../../components/Provenance';
import { Button } from '../../components/ui/button';
import { exportFailures } from '../../utils/exports';
import { softmax } from '../../utils/format';
import { Requirements } from '../classifier/ImagePicker';
import type { Batch } from './useBatch';

export function BatchPanel({ batch }: { batch: Batch }) {
  const picker = useRef<HTMLInputElement>(null);
  const { items, busy, error, selection, select, start, retry } = batch;
  const successes = items.flatMap(item => item.ok ? [item.result] : []);
  const failures = items.filter(item => !item.ok);

  return (
    <section className="panel grid gap-5">
      <div className="panel-title">
        <div>
          <h2>Clasificación por lotes</h2>
          <Requirements />
        </div>
        <input
          hidden multiple type="file" ref={picker} accept="image/jpeg,image/png,image/webp"
          onChange={event => {
            if (event.target.files?.length) select(Array.from(event.target.files));
            event.target.value = '';
          }}
        />
        <div className="flex flex-wrap items-center gap-3">
          {!!selection.length && !retry && !busy &&
            <button className="text-link" onClick={() => select([])}>Limpiar selección</button>}
          <Button variant="outline" disabled={busy} onClick={() => picker.current?.click()}>
            <UploadCloud size={17} aria-hidden /> {selection.length ? 'Cambiar lote' : 'Elegir lote'}
          </Button>
        </div>
      </div>
      {error && <div role="alert" className="error">{error}</div>}
      <div className="batch-status">
        <div>
          <h3><span role="status">
            {busy ? 'Procesando lote…' : items.length ? successes.length + ' correctas · ' + failures.length + ' fallidas'
              : selection.length + ' de 12 imágenes seleccionadas'}
          </span></h3>
          <p>{retry && !busy ? 'Reintenta con la misma clave para evitar duplicados. Cambiar el lote inicia otra operación.'
            : 'Hasta 12 imágenes por lote. Para obtener Grad-CAM usa el modo individual.'}</p>
        </div>
        {busy ? <LoaderCircle size={24} className="spin" aria-hidden /> :
          retry ? <Button onClick={retry}>Reintentar lote</Button> :
          !items.length && <Button disabled={!selection.length} onClick={start}><Play size={16} aria-hidden />Procesar lote</Button>}
      </div>
      {!selection.length ? (
        <div className="empty"><FileImage size={32} aria-hidden /><h3>Elige los archivos para revisarlos</h3>
          <p>Podrás comprobar los nombres y el recuento antes de enviarlos.</p>
        </div>
      ) : (
        <ol className="batch-rows" aria-busy={busy}>
          {selection.map((file, index) => {
            const item = items[index];
            return (
              <li key={index}>
                <span className="font-mono muted">{String(index + 1).padStart(2, '0')}</span>
                <span>{file.name}</span>
                {item ? item.ok ? (
                  <>
                    <span className="flex items-center gap-2"><CheckCircle2 size={17} aria-hidden />
                      {item.result.scores[0].label} · {softmax(item.result.scores[0].score)}</span>
                    <Provenance source={item.result.provenance} />
                  </>
                ) : (
                  <span className="batch-error"><CircleAlert size={17} aria-hidden />Error · {item.error}</span>
                ) : <span className="muted">{file.size.toLocaleString('es')} bytes</span>}
              </li>
            );
          })}
        </ol>
      )}
      {!!items.length && (
        <div className="flex flex-wrap gap-3">
          <ExportCsvButton name="lote.csv" rows={successes} />
          {failures.length > 0 && (
            <Button variant="outline" onClick={() => exportFailures(failures)}>
              Exportar errores ({failures.length})
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
