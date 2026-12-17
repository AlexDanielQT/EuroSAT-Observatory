import { Suspense, type ReactNode } from 'react';
import { ErrorBoundary } from '../../components/Layout';
import { Button } from '../../components/ui/button';
import type { Partition } from '../../api/experimentContracts';

export const partitionLabel: Record<Partition, string> = { val: 'Validación', test: 'Prueba' };

export function decimal(value: number | null | undefined, digits = 6) {
  return value == null ? '—' : value.toFixed(digits).replace('.', ',');
}

export function ReadState({ error, retry, name, hint }: {
  error?: true; retry: () => void; name: string; hint?: string;
}) {
  if (!error) return <p className="empty" role="status">Cargando {name}…</p>;
  return (
    <div className="error flex flex-wrap items-center gap-3" role="alert">
      <span className="grow min-w-0">No se pudo cargar {name}. {hint}</span>
      <Button variant="outline" onClick={retry}>Reintentar</Button>
    </div>
  );
}

export function Chart({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary fallback={<p className="error" role="alert">Gráfico no disponible. Consulta la tabla de valores.</p>}>
      <Suspense fallback={<p className="empty" role="status">Cargando gráfico…</p>}>
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}

export function DataTable({ caption, columns, rows }: {
  caption: string;
  columns: string[];
  rows: { key: string | number; heading: ReactNode; cells: ReactNode[]; selected?: boolean }[];
}) {
  return (
    <table className="lab-table">
      <caption className="sr-only">{caption}</caption>
      <thead><tr>{columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.key} className={row.selected ? 'selected' : undefined}>
            <th scope="row">{row.heading}</th>
            {row.cells.map((cell, i) => (
              <td key={columns[i + 1]}><span aria-hidden>{columns[i + 1]}</span>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
