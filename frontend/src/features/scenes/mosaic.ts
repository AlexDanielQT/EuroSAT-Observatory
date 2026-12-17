import { download, exportJSON } from '../../utils/exports';
import { cellColor, grid, STEP, summary, type ScenePreview, type SceneJob } from './types';

const symbols = { failed: '!', pending: '…', excluded: '×' };

export function draw(canvas: HTMLCanvasElement, preview: ScenePreview, job: SceneJob,
  filter: number | null, selected?: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('El navegador no admite el dibujo del mosaico.');
  const { width, height } = preview;
  const { cols, rows } = grid(preview);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#151d21';
  ctx.fillRect(cols * STEP, 0, width % STEP, height);
  ctx.fillRect(0, rows * STEP, width, height % STEP);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 21px monospace';
  job.cells.forEach((cell, index) => {
    const x = cell.col * STEP, y = cell.row * STEP;
    const ok = cell.status === 'ok';
    if (filter !== null && ok && cell.scores[0].class_id !== filter) return;
    ctx.fillStyle = cellColor(cell);
    ctx.fillRect(x, y, STEP, STEP);
    if (!ok) {
      ctx.strokeStyle = '#ffffff50';
      ctx.beginPath();
      for (let d = 0; d < STEP; d += 16) {
        ctx.moveTo(x + d, y);
        ctx.lineTo(x, y + d);
        ctx.moveTo(x + d, y + STEP);
        ctx.lineTo(x + STEP, y + d);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = '#13242b';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + .5, y + .5, STEP - 1, STEP - 1);
    ctx.fillStyle = '#0b1316';
    ctx.beginPath();
    ctx.arc(x + 32, y + 32, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(cell.status === 'ok' ? String(cell.scores[0].class_id) : symbols[cell.status], x + 32, y + 33);
    if (selected === index) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 3, y + 3, STEP - 6, STEP - 6);
      ctx.lineWidth = 1;
    }
  });
}

export function mosaicPNG(preview: ScenePreview, job: SceneJob) {
  const canvas = document.createElement('canvas');
  canvas.width = preview.width;
  canvas.height = preview.height;
  draw(canvas, preview, job, null);
  download('mosaico-' + job.job_id + '.png', canvas.toDataURL('image/png'));
}

const scope = 'Clasificación exploratoria de parches, sin segmentación ni estimación de superficies';

export function sceneJSON(preview: ScenePreview, job: SceneJob) {
  // La respuesta geográfica contiene también PNG del proveedor y máscaras. No exportarlos aquí.
  const { scene_id, input_sha256, pixel_sha256, width, height, usable_fraction, metadata } = preview;
  const source = { scene_id, input_sha256, pixel_sha256, width, height, usable_fraction, metadata };
  exportJSON('escena-' + job.job_id + '.json', {
    schema_version: 1, scope, source, quality_evaluated: preview.mask !== null, ...job,
    grid: { ...grid(preview), step: STEP, edge_policy: 'discard', origin: 'top_left' },
    counts: summary(job),
  });
}

const csvValue = (value: unknown) =>
  '"' + String(value).replace(/^[=+@\-\t\r]/, match => "'" + match).replace(/"/g, '""') + '"';

export function sceneCSV(preview: ScenePreview, job: SceneJob) {
  const columns = ['trabajo','revision','estado_trabajo','modelo','semilla','sha256_checkpoint',
    'sha256_escena','ancho','alto','fila','columna','x','y','sha256_parche','estado','motivos',
    'id_clase','categoria','puntuacion', ...Array.from({ length: 10 }, (_, i) => 'score_' + i)];
  const { model_id, seed, checkpoint_sha256 } = job.provenance;
  const lines = job.cells.map(cell => {
    const winner = cell.scores[0];
    const scores = Array<string | number>(10).fill('');
    cell.scores.forEach(score => { scores[score.class_id] = score.score; });
    return [job.job_id, job.revision, job.status, model_id, seed, checkpoint_sha256,
      preview.pixel_sha256, preview.width, preview.height, cell.row, cell.col, cell.col * STEP, cell.row * STEP,
      cell.pixel_sha256, cell.status, cell.reasons.join(' · '), winner?.class_id ?? '', winner?.label ?? '',
      winner?.score ?? '', ...scores].map(csvValue).join(',');
  });
  const url = URL.createObjectURL(new Blob([[columns.join(','), ...lines].join('\r\n')], { type: 'text/csv' }));
  download('escena-' + job.job_id + '.csv', url);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
