export interface Provenance {
  model_id: string;
  seed: number;
  best_epoch: number;
  run_id: string;
  experiment_id: string;
  checkpoint_sha256: string;
}

export interface Model extends Provenance {
  parameters: number;
  labels: string[];
  labels_es: string[];
  test_n: number;
  test_metrics: {
    accuracy: number;
    balanced_accuracy: number;
    brier_multiclass: number;
    ece_15: number;
    f1_macro: number;
    log_loss: number;
    mcc: number;
    precision_macro: number;
    recall_macro: number;
  };
  scope: string;
}

export interface Metric {
  id: string;
  name: string;
  val: number;
  test: number;
  accuracy: number;
  std: number | null;
  parameters: number;
  size: number;
  cpu: number;
  gpu: number | null;
}

export interface Example {
  class_id: number;
  class_es: string;
  url: string;
  file: string;
  path: string;
  pixel_sha256: string;
}

export interface Score {
  class_id: number;
  class: string;
  label: string;
  score: number;
}

export interface Result {
  id: string;
  created: string;
  filename: string;
  scores: Score[];
  latency_ms: number;
}

export interface Prediction extends Result {
  gradcam: string | null;
  provenance: Provenance;
}

export interface Explanation {
  schema_version: 1;
  analysis_id: string;
  created: string;
  origin: 'local_inference';
  input_sha256: string;
  pixel_sha256: string;
  provenance: Provenance;
  scores: Score[];
  winner_id: number;
  target_id: number;
  method: 'Grad-CAM';
  layer: 'layer4';
  native_shape: [7, 7];
  shape: [64, 64];
  normalization: 'minmax';
  constant: boolean;
  values: number[][];
  gradcam: string;
  original: string;
}

export interface HistoryEntry extends Result {
  gradcam: null;
  // Los registros y recibos de lote anteriores a la fase 2 no acreditan su procedencia.
  provenance?: Provenance | null;
}

export interface BatchFailure {
  ok: false;
  filename: string | null;
  error: string;
  retryable: boolean;
  code: number;
}

export type BatchItem = { ok: true; result: HistoryEntry } | BatchFailure;

export interface HistoryPage {
  rows: HistoryEntry[];
  nextCursor: string | null;
}

export interface ApiError {
  detail: string | { loc: (string | number)[]; msg: string }[];
  issues?: { field: string; message: string }[] | null;
}
