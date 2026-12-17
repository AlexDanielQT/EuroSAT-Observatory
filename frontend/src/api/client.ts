import type { ApiError, BatchItem, Example, HistoryPage, Metric, Model, Prediction } from './contracts';

function describeError(error: ApiError): string {
  const { detail, issues } = error;
  if (Array.isArray(detail)) {
    // Formato de validación de FastAPI usado antes de la fase 2.
    return detail.map(issue => [issue.loc?.join('.'), issue.msg].filter(Boolean).join(': ')).join(' · ');
  }
  if (issues?.length) {
    return issues.map(issue => `${issue.field}: ${issue.message}`).join(' · ');
  }
  return typeof detail === 'string' ? detail : '';
}

export async function request(path: string, options?: RequestInit): Promise<Response> {
  const response = await fetch(path, options);
  if (!response.ok) {
    const message = await response.json().then(describeError).catch(() => '');
    throw new Error(message || `Error ${response.status}`);
  }
  return response;
}

async function json<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await request(path, options);
  return response.json();
}

export const getModel = () => json<Model>('/api/model');
export const getMetrics = () => json<Metric[]>('/api/metrics');
export const getExamples = () => json<Example[]>('/api/examples');

export async function downloadExample(example: Example): Promise<File> {
  const response = await fetch(example.url);
  if (!response.ok) throw new Error('Ejemplo no disponible');
  const name = example.file.split('/').pop() || 'ejemplo.jpg';
  return new File([await response.blob()], name, { type: 'image/jpeg' });
}

export function predict(file: File) {
  const body = new FormData();
  body.append('file', file);
  return json<Prediction>('/api/predict', { method: 'POST', body });
}

export function predictBatch(files: File[], key: string) {
  const body = new FormData();
  files.forEach(file => body.append('files', file));
  return json<BatchItem[]>('/api/batch', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body,
  });
}

export async function getHistory(cursor: string | null = null): Promise<HistoryPage> {
  const query = cursor ? '?' + new URLSearchParams({ cursor }) : '';
  const response = await request('/api/history' + query);
  return {
    rows: await response.json(),
    nextCursor: response.headers.get('X-Next-Cursor'),
  };
}

export function deleteRecord(id: string) {
  return json<{ ok: true }>('/api/history/' + encodeURIComponent(id), { method: 'DELETE' });
}
