import { request } from '../../api/client';
import type { Prediction } from '../../api/contracts';
import { sha256 } from '../../api/explanations';
import { grid, STEP, type Cell, type SceneJob, type ScenePreview } from './types';

const base = '/api/scenes';
const path = (id: string) => base + '/' + encodeURIComponent(id);

async function verifyRGB(url: string, width: number, height: number, digest: string) {
  const mismatch = new Error('El PNG no coincide con los píxeles RGB de la escena.');
  if (!url.startsWith('data:image/png;base64,iVBORw0KGgo')
      || ![width, height].every(n => Number.isInteger(n) && n >= STEP && n <= 2048)) throw mismatch;
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw mismatch; });
  if (image.naturalWidth !== width || image.naturalHeight !== height) throw mismatch;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('El navegador no puede comprobar la imagen.');
  const rgb = new Uint8Array(width * height * 3);
  try {
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    for (let i = 0, j = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 255) throw mismatch;
      rgb[j++] = data[i];
      rgb[j++] = data[i + 1];
      rgb[j++] = data[i + 2];
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
  if (await sha256(rgb.buffer) !== digest) throw mismatch;
}

export async function verifyPreview(preview: ScenePreview): Promise<void> {
  await verifyRGB(preview.original, preview.width, preview.height, preview.pixel_sha256);
}

export async function prepare(signal: AbortSignal, file?: File, mask?: File): Promise<ScenePreview> {
  if (!file) {
    const preview: ScenePreview = await (await request(base + '/example', { method: 'POST', signal })).json();
    await verifyPreview(preview);
    return preview;
  }
  if (file.size > 16 * 1024 ** 2 || (mask && mask.size > 5 * 1024 ** 2)) {
    throw new Error('Se admiten hasta 16 MiB de imagen y 5 MiB de máscara.');
  }
  const body = new FormData();
  body.append('file', file);
  if (mask) body.append('mask', mask);
  const response = await request(base + '/preview', { method: 'POST', body, signal });
  const preview: ScenePreview = await response.json();
  if (preview.input_sha256 !== await sha256(await file.arrayBuffer())) {
    throw new Error('La vista previa no coincide con el archivo seleccionado.');
  }
  await verifyPreview(preview);
  return preview;
}

export class ExpiredScene extends Error {}

async function readJob(id: string, cancel: boolean, signal: AbortSignal) {
  const response = await fetch(path(id) + (cancel ? '/cancel' : ''),
    { method: cancel ? 'POST' : 'GET', signal, cache: 'no-store' });
  if (response.status === 410) throw new ExpiredScene('Trabajo no disponible. Vuelve a cargar la escena.');
  if (!response.ok) throw new Error('No se pudo consultar el trabajo (HTTP ' + response.status + ').');
  return response;
}

export async function snapshot(preview: ScenePreview, signal: AbortSignal, action:
  { key: string } | { id: string; cancel?: boolean }) {
  const response = 'key' in action
    ? await fetch(base, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': action.key },
      body: JSON.stringify({ scene_id: preview.scene_id, pixel_sha256: preview.pixel_sha256 }),
    })
    : await readJob(action.id, !!action.cancel, signal);
  if (response.status === 410) throw new ExpiredScene('Vista caducada. Vuelve a preparar la escena.');
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === 'string' ? body.detail : 'No se pudo iniciar el análisis.');
  }
  const job: SceneJob = await response.json();
  const { total, cols } = grid(preview);
  if (job.scene_id !== preview.scene_id || job.pixel_sha256 !== preview.pixel_sha256
    || ('id' in action && action.id !== job.job_id) || job.cells.length !== total
    || job.cells.some((c, i) => c.row !== Math.floor(i / cols) || c.col !== i % cols
      || c.scores.length !== (c.status === 'ok' ? 10 : 0))) {
    throw new Error('La cuadrícula recibida no corresponde a esta escena.');
  }
  return job;
}

// El visor 4.2 vuelve a verificar la explicación contra el fichero, modelo y puntuaciones.
export async function patch(job: SceneJob, cell: Cell, signal: AbortSignal) {
  const response = await request(path(job.job_id) + '/cells/' + cell.row + '/' + cell.col, { signal });
  const prediction: Prediction & { original: string; pixel_sha256: string } = await response.json();
  const mismatch = new Error('No coincide la identidad del recorte solicitado.');
  if (prediction.pixel_sha256 !== cell.pixel_sha256
    || prediction.provenance.checkpoint_sha256 !== job.provenance.checkpoint_sha256
    || prediction.scores.length !== 10
    || prediction.scores.some((s, i) => s.class_id !== cell.scores[i].class_id || s.score !== cell.scores[i].score)
    || !prediction.original.startsWith('data:image/png;base64,')) throw mismatch;
  await verifyRGB(prediction.original, STEP, STEP, cell.pixel_sha256);
  const blob = await (await fetch(prediction.original, { signal })).blob();
  return { prediction, file: new File([blob], 'parche.png', { type: 'image/png' }) };
}
