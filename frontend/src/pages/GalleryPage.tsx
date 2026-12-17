import { ArrowUpRight, Layers, LoaderCircle } from 'lucide-react';
import type { Example } from '../api/contracts';

interface Props {
  examples: Example[];
  loading: boolean;
  openExample: (example: Example) => void;
}

export function GalleryPage({ examples, loading, openExample }: Props) {
  return (
    <>
      <div className="heading">
        <span className="eyebrow"><Layers size={16} aria-hidden="true" />EuroSAT RGB</span>
        <h1>Explorador de categorías</h1>
        <p>Un parche de validación por categoría, en RGB de 64 × 64 píxeles. Elige uno para abrirlo en el clasificador.</p>
      </div>
      {!examples.length && (
        <div className="empty panel" role="status">
          {loading ? <><LoaderCircle className="spin" aria-hidden="true" />Cargando ejemplos…</> : 'Sin ejemplos disponibles.'}
        </div>
      )}
      <ul className="gallery" aria-label="Ejemplos de validación">
        {examples.map(example => (
          <li key={example.class_id}>
            <button
              type="button" className="gallery-card" onClick={() => openExample(example)}
            >
              <span className="gallery-image">
                <img src={example.url} width="64" height="64" alt="" />
              </span>
              <span className="gallery-label">
                <span className="sample-id">Clase {String(example.class_id).padStart(2, '0')}</span>
                <strong>{example.class_es}</strong>
                <span className="gallery-action">
                  Abrir en clasificador <ArrowUpRight size={16} aria-hidden="true" />
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
