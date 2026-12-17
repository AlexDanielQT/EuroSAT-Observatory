import { useState } from 'react';
import { predictBatch } from '../../api/client';
import type { BatchItem } from '../../api/contracts';

interface BatchRequest {
  key: string;
  files: File[];
}

export function useBatch(onSaved: () => void) {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<BatchRequest | null>(null);
  const [selection, setSelection] = useState<File[]>([]);

  function select(files: File[]) {
    if (busy) return;
    if (files.length > 12) {
      setError('Selecciona hasta 12 imágenes. Se conserva la selección anterior.');
      return;
    }
    setItems([]);
    setError('');
    setPending(null);
    setSelection(files);
  }

  async function run(request: BatchRequest) {
    if (busy) return;
    const { files, key } = request;
    if (!files.length || files.length > 12) {
      setError('Seleccione de 1 a 12 imágenes.');
      return;
    }

    setBusy(true);
    setError('');
    if (key !== pending?.key) setItems([]);
    // Mantener archivos y clave hasta recibir una respuesta definitiva.
    setPending(request);
    try {
      const rows = await predictBatch(files, key);
      setItems(rows);
      if (!rows.some(row => !row.ok && row.retryable)) setPending(null);
      if (rows.some(row => row.ok)) onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return {
    items, busy, error, selection, select,
    start: () => run({ files: selection, key: crypto.randomUUID() }),
    retry: pending ? () => run(pending) : null,
  };
}

export type Batch = ReturnType<typeof useBatch>;
