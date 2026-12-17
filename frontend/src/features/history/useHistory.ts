import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteRecord, getHistory } from '../../api/client';
import type { HistoryEntry, HistoryPage } from '../../api/contracts';

interface Read {
  append: boolean;
  deleted: Set<string>;
}

interface LoadedHistory extends HistoryPage {
  pages: number;
}

const empty: LoadedHistory = { rows: [], nextCursor: null, pages: 0 };

function unique(rows: HistoryEntry[], deleted: Set<string>) {
  const byId = new Map<string, HistoryEntry>();
  for (const row of rows) {
    if (!deleted.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()];
}

// Releer solo las páginas solicitadas. Una inserción en cabecera no debe
// descargar otra página entera por cada POST. El cursor nuevo cubre los desplazados.
async function refreshWindow(previous: LoadedHistory, isCurrent: () => boolean): Promise<LoadedHistory> {
  const rows: HistoryEntry[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = await getHistory(cursor);
    rows.push(...page.rows);
    cursor = page.nextCursor;
    pages++;
  } while (cursor && isCurrent() && pages < previous.pages);
  return { rows, nextCursor: cursor, pages };
}

export function useHistory() {
  const [page, setPage] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState('');
  const latest = useRef(empty);
  const active = useRef<Read | null>(null);

  function publish(value: LoadedHistory) {
    latest.current = value;
    setPage(value);
  }

  const read = useCallback(async (append: boolean) => {
    if (append && (active.current || !latest.current.nextCursor)) return;
    // Una actualización solapada sustituye la lectura antigua y conserva «Cargar más».
    const request: Read = { append: append || !!active.current?.append, deleted: new Set() };
    active.current = request;
    const isCurrent = () => active.current === request;
    setLoading(true);
    setError('');
    try {
      let result = append ? latest.current : await refreshWindow(latest.current, isCurrent);
      if (isCurrent() && request.append && result.nextCursor) {
        const next = await getHistory(result.nextCursor);
        result = {
          rows: result.rows.concat(next.rows),
          nextCursor: next.nextCursor,
          pages: result.pages + 1,
        };
      }
      if (isCurrent()) {
        publish({ ...result, rows: unique(result.rows, request.deleted) });
      }
    } catch (e) {
      if (isCurrent()) setError((e as Error).message);
    } finally {
      if (isCurrent()) {
        active.current = null;
        setLoading(false);
      }
    }
  }, []);

  const refresh = useCallback(() => read(false), [read]);
  useEffect(() => {
    void refresh();
    return () => { active.current = null; };
  }, [refresh]);

  async function remove(id: string) {
    setDeleteError('');
    try {
      await deleteRecord(id);
      // El cursor sigue siendo válido incluso si señala a la fila eliminada.
      active.current?.deleted.add(id);
      const current = latest.current;
      publish({ ...current, rows: current.rows.filter(row => row.id !== id) });
      return true;
    } catch (e) {
      setDeleteError((e as Error).message);
      return false;
    }
  }

  return {
    rows: page.rows, hasMore: !!page.nextCursor, loading, error, deleteError,
    filter, setFilter, category, setCategory, refresh, loadMore: () => read(true), remove,
  };
}

export type HistoryState = ReturnType<typeof useHistory>;
