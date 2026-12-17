import { useRef, useState, type KeyboardEvent } from 'react';
import type { Confusion, Partition, SampleFilters } from '../../api/experimentContracts';
import { Button } from '../../components/ui/button';
import { percent } from '../../utils/format';
import { Samples } from './Samples';
import { DataTable, partitionLabel } from './shared';

interface Props {
  id: string;
  version: string;
  labels: string[];
  matrix: Confusion;
  split: Partition;
}

const emptyFilters: SampleFilters = { true_id: '', pred_id: '', errors_only: false };

function Heatmap({ labels, matrix, filters, select }: {
  labels: string[]; matrix: Confusion; filters: SampleFilters; select: (filters: SampleFilters) => void;
}) {
  const [relative, setRelative] = useState(false);
  const [active, setActive] = useState(0);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);

  function move(event: KeyboardEvent<HTMLButtonElement>, row: number, col: number) {
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [row, col - 1], ArrowRight: [row, col + 1],
      ArrowUp: [row - 1, col], ArrowDown: [row + 1, col],
      Home: [row, 0], End: [row, 9],
    };
    const to = directions[event.key];
    if (!to) return;
    event.preventDefault();
    if (to.every(index => index >= 0 && index < 10)) cells.current[to[0] * 10 + to[1]]?.focus();
  }

  return (
    <>
      <div className="panel-title">
        <div>
          <h2>Matriz de confusión</h2>
          <p>Filas reales y columnas predichas por ID. Usa las flechas y pulsa Intro para filtrar predicciones.</p>
        </div>
        <div className="exp-toggle" role="group" aria-label="Unidad de la matriz">
          <Button variant={relative ? 'outline' : 'default'} aria-pressed={!relative} onClick={() => setRelative(false)}>
            Recuentos
          </Button>
          <Button variant={relative ? 'default' : 'outline'} aria-pressed={relative} onClick={() => setRelative(true)}>
            Porcentaje por fila
          </Button>
        </div>
      </div>
      <div className="exp-scroll" role="region" aria-label="Matriz por categoría">
        <table className="confusion">
          <caption className="sr-only">Matriz de confusión, {relative ? 'porcentaje por fila' : 'recuentos'}</caption>
          <thead>
            <tr>
              <th scope="col">Real ↓</th>
              {labels.map((label, i) => <th scope="col" key={i} title={label}>{i}<span className="sr-only"> {label}</span></th>)}
              <th scope="col">Soporte</th>
            </tr>
          </thead>
          <tbody>
            {matrix.counts.map((row, i) => (
              <tr key={i}>
                <th scope="row">{i}<span> · {labels[i]}</span></th>
                {row.map((count, j) => {
                  const index = i * 10 + j;
                  const ratio = matrix.support[i] ? count / matrix.support[i] : null;
                  const value = relative ? (ratio === null ? '—' : percent(ratio)) : count;
                  const selected = filters.true_id === String(i) && filters.pred_id === String(j) &&
                    (!filters.errors_only || i !== j);
                  const name = `Real ${i} ${labels[i]}, predicción ${j} ${labels[j]}, ${value}`;
                  return (
                    <td key={j}>
                      <button type="button" ref={node => { cells.current[index] = node; }}
                        tabIndex={active === index ? 0 : -1} onFocus={() => setActive(index)}
                        onKeyDown={event => move(event, i, j)}
                        aria-pressed={selected} aria-label={name} title={name}
                        className={count ? i === j ? 'hit' : 'miss' : undefined}
                        onClick={() => select({ true_id: String(i), pred_id: String(j), errors_only: false })}>
                        {value}
                      </button>
                    </td>
                  );
                })}
                <td>{matrix.support[i]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted mt-3">Matriz original · Diagonal de aciertos · El guion indica una fila sin soporte.</p>
    </>
  );
}

export function Matrix({ id, version, matrix, labels, split }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [filters, setFilters] = useState(emptyFilters);
  const correct = matrix.categories.reduce((sum, row) => sum + row.correct, 0);
  const errors = matrix.categories.reduce((sum, row) => sum + row.errors, 0);
  const details = filters.true_id && filters.pred_id
    ? `Real ${labels[Number(filters.true_id)]} → Predicción ${labels[Number(filters.pred_id)]}` : '';

  return (
    <div className="exp-stack">
      <section className="panel">
        <Heatmap labels={labels} matrix={matrix} filters={filters} select={next => {
          setFilters(next);
          setExpanded(true);
        }} />
        <div className="exp-navigation mt-4">
          <Button variant="outline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Ocultar predicciones' : 'Explorar predicciones'}
          </Button>
          <p className="muted" role="status">{details}</p>
        </div>
        {expanded && (
          <Samples id={id} version={version} labels={labels} filters={filters}
            change={setFilters} clear={() => setFilters(emptyFilters)} />
        )}
      </section>
      <section className="panel">
        <div className="panel-title">
          <div>
            <h2>Métricas y errores por categoría</h2>
            <p>{partitionLabel[split]} · {correct} aciertos y {errors} errores entre {correct + errors} muestras.</p>
          </div>
        </div>
        <DataTable
          caption="Resultados por categoría"
          columns={['Clase real', 'Soporte', 'Aciertos', 'Errores', 'Precisión', 'Sensibilidad', 'F1']}
          rows={matrix.categories.map(row => ({
            key: row.class_id, heading: row.class_id + ' · ' + labels[row.class_id],
            cells: [row.support, row.correct, row.errors, percent(row.precision), percent(row.recall), percent(row.f1)],
          }))}
        />
      </section>
    </div>
  );
}
