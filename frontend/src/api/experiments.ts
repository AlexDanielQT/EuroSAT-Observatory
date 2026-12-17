import { request } from './client';
import type { Catalog, Confusion, Epoch, Sample, SampleFilters } from './experimentContracts';

function requireValid(valid: boolean) {
  if (!valid) throw new Error('Datos experimentales incoherentes.');
}

async function read(path: string, signal: AbortSignal, version: string) {
  const response = await request(path, { signal });
  const catalog = response.headers.get('X-Catalog-Version');
  requireValid(catalog === version);
  return response;
}

export async function getCatalog(signal: AbortSignal) {
  const response = await request('/api/experiments', { signal });
  const data: Catalog = await response.json();
  const version = response.headers.get('X-Catalog-Version');
  requireValid(data.schema_version === 1 && !!data.catalog_version &&
    version === data.catalog_version &&
    data.systems.length > 0 && data.systems.every(system =>
      data.runs.some(run => run.model_id === system.model_id)) &&
    data.runs.some(run => run.deployed));
  return data;
}

export async function getCurves(runKey: string, version: string, signal: AbortSignal) {
  const response = await read(`/api/experiments/${encodeURIComponent(runKey)}/curves`, signal, version);
  const rows: Epoch[] = await response.json();
  requireValid(rows.length === 20 && rows.every((row, i) => row.epoch === i + 1 &&
    [row.train_loss, row.train_accuracy, row.val_loss, row.val_accuracy, row.val_f1_macro,
      row.seconds, row.peak_gpu_bytes].every(Number.isFinite)));
  return rows;
}

function evaluationPath(id: string) {
  return '/api/evaluations/' + encodeURIComponent(id);
}

export async function getConfusion(id: string, version: string, n: number, accuracy: number, signal: AbortSignal) {
  const response = await read(evaluationPath(id) + '/confusion', signal, version);
  const data: Confusion = await response.json();
  const { counts, support, categories } = data;
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  requireValid(data.evaluation_id === id && data.n === n &&
    data.class_ids.length === 10 && data.class_ids.every((value, i) => value === i) &&
    counts.length === 10 && support.length === 10 && categories.length === 10 &&
    counts.every((row, i) => {
      const category = categories[i];
      return row.length === 10 && row.every(v => Number.isInteger(v) && v >= 0) &&
        sum(row) === support[i] && category.class_id === i && category.support === support[i] &&
        category.correct === row[i] && category.errors === support[i] - row[i];
    }) && sum(support) === n && Math.abs(sum(counts.map((row, i) => row[i])) / n - accuracy) < 1e-6);
  return data;
}

export const pageSize = 20;

export async function getSamples(id: string, version: string, filters: SampleFilters,
  cursor: string | null, signal: AbortSignal) {
  const query = new URLSearchParams({ limit: String(pageSize) });
  if (filters.true_id) query.set('true_id', filters.true_id);
  if (filters.pred_id) query.set('pred_id', filters.pred_id);
  if (filters.errors_only) query.set('errors_only', 'true');
  if (cursor) query.set('cursor', cursor);
  const response = await read(evaluationPath(id) + '/predictions?' + query, signal, version);
  const rows: Sample[] = await response.json();
  const next = response.headers.get('X-Next-Cursor');
  const total = Number(response.headers.get('X-Total-Count') ?? NaN);
  const isId = (id: number) => Number.isInteger(id) && id >= 0 && id < 10;
  requireValid(Number.isInteger(total) && total >= rows.length && rows.length <= pageSize &&
    new Set(rows.map(row => row.sample_id)).size === rows.length &&
    rows.every(row => /^[0-9a-f]{64}$/.test(row.sample_id) && isId(row.true_id) && isId(row.pred_id) &&
      (!filters.true_id || row.true_id === Number(filters.true_id)) &&
      (!filters.pred_id || row.pred_id === Number(filters.pred_id)) &&
      (!filters.errors_only || row.true_id !== row.pred_id) &&
      row.scores.length === 10 && row.scores.every(score => Number.isFinite(score) && score >= 0 && score <= 1) &&
      Math.abs(row.scores.reduce((a, b) => a + b, 0) - 1) <= 1e-6 &&
      Math.abs(Math.max(...row.scores) - row.scores[row.pred_id]) < 1e-6 &&
      Math.abs(row.scores[row.pred_id] - row.confidence) < 1e-6));
  return { rows, total, next };
}
