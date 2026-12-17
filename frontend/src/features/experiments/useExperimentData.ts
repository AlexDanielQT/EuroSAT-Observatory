import { useEffect, useState } from 'react';

type Read<T> = (signal: AbortSignal) => Promise<T>;
type Result<T> = { data: T; error?: never } | { data?: never; error: true };

// La identidad del lector incluye la selección. Oculta los datos anteriores
// durante el propio render, incluso antes de cancelar la petición en curso.
export function useExperimentData<T>(read: Read<T>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ read: Read<T>; attempt: number } & Result<T>>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    read(signal).then(data => {
      if (!signal.aborted) setResult({ read, attempt, data });
    }).catch(() => {
      if (!signal.aborted) setResult({ read, attempt, error: true });
    });
    return () => controller.abort();
  }, [read, attempt]);

  const current = result?.read === read && result.attempt === attempt ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    retry: () => setAttempt(value => value + 1),
  };
}
