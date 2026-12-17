import { useRef, useState } from 'react';
import { FileImage, History, LoaderCircle, Search, SearchX, Trash2 } from 'lucide-react';
import type { HistoryEntry } from '../api/contracts';
import { ExportCsvButton } from '../components/ExportCsvButton';
import { Provenance } from '../components/Provenance';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from '../components/ui/alert-dialog';
import { Button } from '../components/ui/button';
import type { HistoryState } from '../features/history/useHistory';
import { millis, softmax } from '../utils/format';

const date = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'medium' });
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function HistoryPage({ records }: { records: HistoryState }) {
  const { rows, hasMore, filter, setFilter, category, setCategory, loading, error, deleteError, remove, loadMore } = records;
  const search = normalize(filter.trim());
  const labels = new Set(rows.map(row => row.scores[0].label));
  if (category) labels.add(category);
  const categories = [...labels].sort((a, b) => a.localeCompare(b, 'es'));
  const filtered = rows.filter(row =>
    (!category || row.scores[0].label === category) && normalize(row.filename + ' ' + row.scores[0].label).includes(search)
  );
  const [target, setTarget] = useState<HistoryEntry | null>(null);
  const [notice, setNotice] = useState('');
  const trigger = useRef<HTMLButtonElement | null>(null);
  const field = useRef<HTMLInputElement>(null);

  function clear() {
    setFilter('');
    setCategory('');
    field.current?.focus();
  }

  async function confirm(record: HistoryEntry) {
    // El disparador desaparecerá con la fila. El cierre devuelve el foco al buscador.
    trigger.current = null;
    setNotice('Eliminando registro…');
    const removed = await remove(record.id);
    setNotice(removed ? 'Registro eliminado · ' + record.filename : '');
  }

  return (
    <>
      <div className="heading">
        <span className="eyebrow">Archivo local · SQLite</span>
        <h1>Historial de clasificaciones</h1>
        <p>Consulta las predicciones guardadas en este equipo. Las imágenes no se almacenan.</p>
      </div>
      <section className="panel history">
        <div className="filters">
          <label>Buscar
            <span className="search-field">
              <Search size={17} aria-hidden />
              <input ref={field} type="search" placeholder="Filtrar por archivo o categoría"
                value={filter} onChange={event => setFilter(event.target.value)} />
            </span>
          </label>
          <label>Categoría predicha
            <select value={category} onChange={event => setCategory(event.target.value)}>
              <option value="">Todas las categorías</option>
              {categories.map(label => <option key={label}>{label}</option>)}
            </select>
          </label>
          <ExportCsvButton name="historial.csv" rows={filtered} />
        </div>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <p role="status"><strong>{filtered.length} visibles de {rows.length} cargados</strong>
            {hasMore && ' · Hay más registros'} · Filtros y CSV solo sobre los registros cargados.</p>
          {(filter || category) && <button className="text-link" onClick={clear}>Limpiar filtros</button>}
        </div>
        <div role="status" className="history-notice">{notice}</div>
        {deleteError && <div role="alert" className="error">{deleteError}</div>}
        {!!filtered.length && (
          <>
            <table className="records">
              <caption className="sr-only">Clasificaciones locales en orden cronológico inverso</caption>
              <thead>
                <tr>
                  <th scope="col">Archivo y fecha local</th><th scope="col">Categoría</th>
                  <th scope="col">Softmax</th><th scope="col">Predicción</th>
                  <th scope="col">Procedencia</th><th scope="col"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(row => (
                  <tr key={row.id}>
                    <th scope="row">
                      <div className="flex items-center gap-2"><FileImage size={16} aria-hidden /><span>{row.filename}</span></div>
                      <time dateTime={row.created}>{date.format(new Date(row.created))}</time>
                    </th>
                    <td><span aria-hidden>Categoría</span>{row.scores[0].label}</td>
                    <td><span aria-hidden>Softmax</span>{softmax(row.scores[0].score)}</td>
                    <td><span aria-hidden>Predicción</span>{millis(row.latency_ms)}</td>
                    <td><span aria-hidden>Procedencia</span><Provenance source={row.provenance} /></td>
                    <td>
                      <Button variant="ghost" size="icon" title="Eliminar registro" aria-label={'Eliminar registro de ' + row.filename}
                        onClick={event => { trigger.current = event.currentTarget; setTarget(row); }}>
                        <Trash2 size={17} aria-hidden />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">Tiempo de predicción local con preprocesamiento y softmax. Excluye red, espera y Grad-CAM.</p>
          </>
        )}
        {loading && <p className="flex items-center gap-2" role="status">
          <LoaderCircle className="spin" size={16} aria-hidden /> Actualizando historial…</p>}
        {!loading && !error && !filtered.length && (
          <div className="empty">
            {rows.length || hasMore ? (
              <><SearchX size={32} aria-hidden /><h2>Sin coincidencias.</h2><p>Prueba otra búsqueda o limpia los filtros.</p></>
            ) : (
              <><History size={32} aria-hidden /><h2>Aún no hay clasificaciones.</h2>
                <a className="text-link" href="#/clasificador">Ir al clasificador</a></>
            )}
          </div>
        )}
        {hasMore && <Button variant="outline" className="justify-self-center" disabled={loading} onClick={loadMore}>Cargar más</Button>}
      </section>
      <AlertDialog open={!!target} onOpenChange={open => { if (!open) setTarget(null); }}>
        <AlertDialogContent onCloseAutoFocus={event => {
          event.preventDefault();
          (trigger.current?.isConnected ? trigger.current : field.current)?.focus();
        }}>
          <AlertDialogTitle>¿Eliminar registro?</AlertDialogTitle>
          <AlertDialogDescription>
            Se eliminará la clasificación de <strong>{target?.filename}</strong> del {target && date.format(new Date(target.created))}
            {' '}({target?.scores[0].label}). Esta acción no se puede deshacer.
            <span className="block font-mono text-sm mt-2">ID · {target?.id}</span>
          </AlertDialogDescription>
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialogCancel asChild><Button variant="outline">Cancelar</Button></AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button variant="destructive" onClick={() => target && confirm(target)}>Eliminar</Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
