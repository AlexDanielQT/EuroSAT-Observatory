import type { BatchFailure, Prediction, Result } from '../api/contracts';

export function download(name: string, url: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

function save(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  download(name, url);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportJSON(name: string, data: unknown) {
  save(name, JSON.stringify(data, null, 2), 'application/json');
}

export function exportPrediction(result: Prediction) {
  exportJSON('prediccion.json', result);
}

function csvLine(values: (string | number)[]) {
  return values.map(value => {
    const cell = String(value).replace(/^[=+@\-\t\r]/, match => "'" + match).replace(/"/g, '""');
    return '"' + cell + '"';
  }).join(',');
}

export function exportResults(name: string, rows: Result[]) {
  const lines = rows.map(row => csvLine([
    row.created, row.filename, row.scores[0].label, row.scores[0].score, row.latency_ms,
  ]));
  save(name, ['fecha,archivo,categoria,puntuacion,latencia_ms', ...lines].join('\n'), 'text/csv');
}

export function exportFailures(rows: BatchFailure[]) {
  const lines = rows.map(row => csvLine([row.filename || 'Sin nombre', row.error]));
  save('errores-lote.csv', ['archivo,error', ...lines].join('\n'), 'text/csv');
}
