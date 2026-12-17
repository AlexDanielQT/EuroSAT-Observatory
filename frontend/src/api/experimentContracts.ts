export type Partition = 'val' | 'test';
export type Metrics = Record<string, number>;

interface Aggregate {
  mean: Metrics;
  std: Record<string, number | null>;
}

export interface System {
  model_id: string;
  name: string;
  n: number;
  parameters: number;
  size: number;
  val: Aggregate;
  test: Aggregate;
  latencies: {
    device: string;
    n: number;
    median_ms: number;
    mean_ms: number;
    p95_ms: number;
  }[];
}

export interface Run {
  run_key: string;
  model_id: string;
  seed: number | null;
  run_id: string;
  experiment_id: string | null;
  checkpoint_sha256: string;
  best_epoch: number | null;
  deployed: boolean;
  detail: boolean;
  model_bytes: number;
  representative: boolean;
  transform: { resolution: [number, number] };
  hyperparameters: Record<string, number | null>;
  evaluation_ids: Record<Partition, string>;
  val: Metrics;
  test: Metrics;
}

export interface Catalog {
  schema_version: 1;
  catalog_version: string;
  systems: System[];
  runs: Run[];
  sources: Record<string, string>;
  counts: { train: number; val: number; test: number };
  evaluation_run_id: string;
  decision_run_id: string;
  policy: {
    primary: string;
    checkpoint_tie_break: string[];
    test_access: boolean;
    benchmark: {
      batch: number;
      cpu_threads: number;
      precision: string;
      repetitions: number;
      sample_seed: number;
      scope: string;
      warmup: number;
    };
  };
}

export interface Epoch {
  epoch: number;
  train_loss: number;
  train_accuracy: number;
  val_loss: number;
  val_accuracy: number;
  val_f1_macro: number;
  seconds: number;
  peak_gpu_bytes: number;
}

export interface Interval {
  bin: number;
  lower: number;
  upper: number;
  count: number;
  accuracy: number | null;
  confidence: number | null;
}

export interface Confusion {
  evaluation_id: string;
  class_ids: number[];
  n: number;
  counts: number[][];
  support: number[];
  categories: {
    class_id: number;
    support: number;
    correct: number;
    errors: number;
    precision: number;
    recall: number;
    f1: number;
  }[];
  calibration: Interval[];
}

export interface SampleFilters {
  true_id: string;
  pred_id: string;
  errors_only: boolean;
}

export interface Sample {
  sample_id: string;
  true_id: number;
  pred_id: number;
  confidence: number;
  scores: number[];
}
