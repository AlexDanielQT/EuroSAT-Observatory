import type { Provenance as Source } from '../api/contracts';

export function Provenance({ source }: { source?: Source | null }) {
  if (!source) return <span className="muted">Sin procedencia registrada</span>;
  return (
    <details className="provenance">
      <summary>{source.model_id} · Semilla {source.seed}</summary>
      <dl className="grid gap-2 mt-2">
        <div><dt>Mejor época</dt><dd>{source.best_epoch}</dd></div>
        <div><dt>Ejecución</dt><dd>{source.run_id}</dd></div>
        <div><dt>Experimento</dt><dd>{source.experiment_id}</dd></div>
        <div><dt>SHA-256 del checkpoint</dt><dd>{source.checkpoint_sha256}</dd></div>
      </dl>
    </details>
  );
}
