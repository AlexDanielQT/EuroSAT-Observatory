import { useEffect, useRef, useState } from 'react';
import { downloadExample, predict } from '../../api/client';
import type { Example, Prediction } from '../../api/contracts';

export function useClassifier(onSaved: () => void) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [result, setResult] = useState<Prediction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [validating, setValidating] = useState(false);
  const [loadingExample, setLoadingExample] = useState(false);
  const selection = useRef(0);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function reset(message = '') {
    selection.current++;
    setFile(null);
    setPreview('');
    setResult(null);
    setValidating(false);
    setBusy(false);
    setLoadingExample(false);
    setError(message);
  }

  async function select(next: File) {
    reset();
    if (!next.size || next.size > 10 * 1024 * 1024) {
      setError('Selecciona un archivo con contenido de hasta 10 MiB.');
      return;
    }
    const current = selection.current;
    setValidating(true);
    try {
      // Solo inspeccionar. Se envían los bytes originales, que valida el servidor.
      const bitmap = await createImageBitmap(next);
      const { width, height } = bitmap;
      bitmap.close();
      if (current !== selection.current) return;
      if (width !== 64 || height !== 64) {
        setError(`La imagen mide ${width} × ${height} px. Elige un parche de 64 × 64 px.`);
        return;
      }
      setFile(next);
      setPreview(URL.createObjectURL(next));
    } catch {
      if (current === selection.current) setError('Imagen ilegible. Comprueba el formato y el archivo.');
    } finally {
      if (current === selection.current) setValidating(false);
    }
  }

  function leave() {
    if (loadingExample || validating) reset();
  }

  async function openExample(example: Example) {
    reset();
    const current = selection.current;
    setLoadingExample(true);
    try {
      const image = await downloadExample(example);
      if (current === selection.current) select(image);
    } catch (e) {
      if (current === selection.current) setError((e as Error).message);
    } finally {
      if (current === selection.current) setLoadingExample(false);
    }
  }

  async function run() {
    if (!file || busy) return;
    const current = selection.current;
    setBusy(true);
    setError('');
    setResult(null);
    const started = performance.now();
    try {
      const prediction = await predict(file);
      if (current === selection.current) {
        setElapsed(performance.now() - started);
        setResult(prediction);
      }
      // Incluso una respuesta desfasada puede haberse guardado en el servidor.
      onSaved();
    } catch (e) {
      if (current === selection.current) setError((e as Error).message);
    } finally {
      if (current === selection.current) setBusy(false);
    }
  }

  return {
    file, preview, result, busy, error, elapsed, loadingExample, validating,
    select, reset, leave, openExample, run,
  };
}

export type Classifier = ReturnType<typeof useClassifier>;
