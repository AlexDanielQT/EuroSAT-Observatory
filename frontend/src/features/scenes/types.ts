import type { Provenance, Score } from '../../api/contracts';

export interface ScenePreview {
  scene_id: string;
  width: number;
  height: number;
  input_sha256: string;
  pixel_sha256: string;
  original: string;
  mask: string | null;
  usable_fraction: number;
  metadata: Record<string, unknown> | null;
}

export interface Cell {
  row: number;
  col: number;
  status: 'pending' | 'excluded' | 'failed' | 'ok';
  scores: Score[];
  reasons: string[];
  pixel_sha256: string;
}

export interface SceneJob {
  job_id: string;
  scene_id: string;
  pixel_sha256: string;
  status: 'running' | 'cancelled' | 'completed' | 'completed_with_errors' | 'failed';
  revision: number;
  provenance: Provenance;
  cells: Cell[];
}

export type Mode = 'local' | 'example' | 'geo';

export const labels = {
  running: 'Clasificando', cancelled: 'Análisis cancelado',
  completed: 'Análisis completado', completed_with_errors: 'Completado con errores',
  failed: 'Error de cálculo', pending: 'Pendiente', excluded: 'Excluido', ok: 'Clasificado',
};

export const palette = [
  '#d6a431', '#1b8052', '#85c351', '#847196', '#a46a51',
  '#c4d85b', '#7a883b', '#c97bad', '#49aacc', '#3568ad',
];
const other = { pending: '#7b8994', excluded: '#364653', failed: '#c24141' };

export function cellColor(cell: Cell): string {
  return cell.status === 'ok' ? palette[cell.scores[0].class_id] : other[cell.status];
}

export const STEP = 64;
export function grid({ width, height }: ScenePreview) {
  const cols = Math.floor(width / STEP), rows = Math.floor(height / STEP);
  const total = cols * rows;
  return { cols, rows, total, remainder: width * height - total * STEP * STEP };
}

export function summary({ cells }: SceneJob) {
  const counts = { ok: 0, pending: 0, excluded: 0, failed: 0 };
  const classes = Array<number>(10).fill(0);
  for (const cell of cells) {
    counts[cell.status]++;
    if (cell.status === 'ok') classes[cell.scores[0].class_id]++;
  }
  return { ...counts, classes, processed: cells.length - counts.pending };
}
