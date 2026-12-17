import { useCallback, useState } from 'react';
import type { Sample, SampleFilters } from '../../api/experimentContracts';
import { getSamples, pageSize } from '../../api/experiments';
import { Button } from '../../components/ui/button';
import { softmax } from '../../utils/format';
import { DataTable, ReadState } from './shared';
import { useExperimentData } from './useExperimentData';

interface Props {
  id: string;
  version: string;
  labels: string[];
  filters: SampleFilters;
}

function Scores({ sample, labels }: { sample: Sample; labels: string[] }) {
  return (
    <details>
      <summary>Ver puntuaciones</summary>
      <ol>
        {sample.scores.map((score, i) => (
          <li key={i}>{i} · {labels[i]} · {softmax(score)}</li>
        ))}
      </ol>
    </details>
  );
}

function SamplePage({ id, version, labels, filters }: Props) {
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1) ?? null;
  const read = useCallback((signal: AbortSignal) => getSamples(id, version, filters, cursor, signal),
    [id, version, filters, cursor]);
  const result = useExperimentData(read);
  const { data } = result;
  const start = cursors.length * pageSize;
  const next = data?.next;

  return (
    <>
      <div className="exp-navigation my-4">
        <p role="status">
          {data && (data.total
            ? `${start + 1}–${start + data.rows.length} de ${data.total} predicciones`
            : 'No hay predicciones con estos filtros. Prueba a limpiarlos.')}
        </p>
        <div className="exp-toggle">
          <Button variant="outline" aria-disabled={!cursor} onClick={() => {
            if (cursor) setCursors(cursors.slice(0, -1));
          }}>Anterior</Button>
          <Button variant="outline" aria-disabled={!next} onClick={() => {
            if (next) setCursors([...cursors, next]);
          }}>Siguiente</Button>
        </div>
      </div>
      {!data ? <ReadState {...result} name="la página de predicciones" /> : data.rows.length > 0 && (
        <DataTable
          caption="Predicciones individuales"
          columns={['ID seudónimo', 'Real', 'Predicción', 'Softmax superior', 'Vector por ID']}
          rows={data.rows.map(sample => ({
            key: sample.sample_id,
            heading: <code>{sample.sample_id}</code>,
            cells: [
              sample.true_id + ' · ' + labels[sample.true_id],
              sample.pred_id + ' · ' + labels[sample.pred_id],
              softmax(sample.confidence),
              <Scores sample={sample} labels={labels} />,
            ],
          }))}
        />
      )}
    </>
  );
}

export function Samples({ change, clear, ...props }: Props & {
  change: (filters: SampleFilters) => void; clear: () => void;
}) {
  const { filters, labels } = props;
  return (
    <section className="exp-samples mt-5">
      <h3>Predicciones individuales</h3>
      <p className="muted mt-2">Muestras seudónimas con puntuaciones softmax sin calibrar, ordenadas por ID de clase.</p>
      <div className="exp-fields mt-4">
        {(['true_id', 'pred_id'] as const).map(key => (
          <label key={key}>{key === 'true_id' ? 'Clase real' : 'Clase predicha'}
            <select value={filters[key]} onChange={event => change({ ...filters, [key]: event.target.value })}>
              <option value="">Todas</option>
              {labels.map((label, i) => <option value={i} key={i}>{i} · {label}</option>)}
            </select>
          </label>
        ))}
        <label className="exp-check">
          <input type="checkbox" checked={filters.errors_only}
            onChange={event => change({ ...filters, errors_only: event.target.checked })} />
          Solo errores
        </label>
        <Button variant="outline" onClick={clear}>Limpiar filtros</Button>
      </div>
      <SamplePage key={JSON.stringify(filters)} {...props} />
    </section>
  );
}
