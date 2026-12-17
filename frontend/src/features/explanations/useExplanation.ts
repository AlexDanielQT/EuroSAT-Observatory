import { useEffect, useState } from 'react';
import type { Prediction } from '../../api/contracts';
import { explain } from '../../api/explanations';
import { prepareImages, type Images } from './images';

// Una predicción pertenece a una única selección. Al soltarla se liberan sus mapas.
const cache = new WeakMap<Prediction, Map<number, Images>>();

export function useExplanation(file: File, prediction: Prediction) {
  const [query, setQuery] = useState<{ target?: number }>({});
  const [result, setResult] = useState<{ query: typeof query; images?: Images; error?: string }>();
  const target = query.target ?? prediction.scores[0].class_id;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const maps = cache.get(prediction) ?? new Map<number, Images>();
      let images = maps.get(target);
      if (!images) {
        const data = await explain(file, prediction, query.target, signal);
        if (signal.aborted) return;
        images = await prepareImages(data);
        if (signal.aborted) return;
        maps.set(target, images);
        cache.set(prediction, maps);
      }
      setResult({ query, images });
    }
    load().catch(error => {
      if (!signal.aborted) setResult({ query, error: error.message || 'Error de lectura.' });
    });
    return () => controller.abort();
  }, [file, prediction, query, target]);

  // Al cambiar de clase, retirar en el mismo render el mapa y sus descargas.
  const current = result?.query === query ? result : undefined;
  return {
    target, images: current?.images, error: current?.error,
    select: (id: number) => setQuery({ target: id }),
  };
}
