import { request } from './client';
import type { Explanation, Prediction, Provenance, Score } from './contracts';

export async function sha256(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function matchesModel(source: Provenance, expected: Provenance) {
  return source?.model_id === 'R2' && source.seed === 2 && source.best_epoch === 18
    && /^[a-f0-9]{64}$/.test(source.checkpoint_sha256)
    && source.model_id === expected.model_id && source.seed === expected.seed
    && source.best_epoch === expected.best_epoch && source.run_id === expected.run_id
    && source.experiment_id === expected.experiment_id && source.checkpoint_sha256 === expected.checkpoint_sha256;
}

function matchesScores(scores: Score[], expected: Score[]) {
  return Array.isArray(scores) && scores.length === 10
    && new Set(scores.map(s => s?.class_id)).size === 10
    && scores.every((s, i) => {
      const previous = expected[i];
      return Number.isInteger(s?.class_id) && s.class_id >= 0 && s.class_id <= 9
        && s.class_id === previous.class_id && s.label === previous.label && s.class === previous.class
        && Number.isFinite(s.score) && s.score >= 0 && s.score <= 1
        && (!i || s.score <= scores[i - 1].score) && Math.abs(s.score - previous.score) <= 1e-6;
    });
}

function square(shape: number[], size: number) {
  return Array.isArray(shape) && shape.length === 2 && shape.every(side => side === size);
}

function validMap({ values, constant }: Explanation) {
  return Array.isArray(values) && values.length === 64 && values.every(row =>
    Array.isArray(row) && row.length === 64 && row.every(v => Number.isFinite(v) && v >= 0 && v <= 1)
  ) && constant === values.every(row => row.every(v => v === 0));
}

export async function explain(file: File, prediction: Prediction, target: number | undefined, signal: AbortSignal) {
  const body = new FormData();
  body.append('file', file);
  if (target !== undefined) body.append('target_id', String(target));

  const [response, hash] = await Promise.all([
    request('/api/explanations', { method: 'POST', body, signal }),
    file.arrayBuffer().then(sha256),
  ]);
  const data: Explanation = await response.json();
  const winner = prediction.scores[0].class_id;
  if (data?.schema_version !== 1 || data.origin !== 'local_inference'
    || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(data.analysis_id)
    || !Number.isFinite(Date.parse(data.created)) || !/(Z|\+00:00)$/.test(data.created)
    || data.method !== 'Grad-CAM' || data.layer !== 'layer4' || data.normalization !== 'minmax'
    || !square(data.native_shape, 7) || !square(data.shape, 64) || !validMap(data)) {
    throw new Error('La versión o los datos del mapa Grad-CAM son incompatibles.');
  }
  if (data.input_sha256 !== hash || data.winner_id !== winner || data.target_id !== (target ?? winner)
    || (data.target_id === winner && prediction.gradcam != null && data.gradcam !== prediction.gradcam)
    || !matchesModel(data.provenance, prediction.provenance) || !matchesScores(data.scores, prediction.scores)) {
    throw new Error('La explicación no coincide con la imagen, el modelo, la predicción o la clase objetivo.');
  }
  return data;
}
