"""Proyecciones públicas de la evaluación histórica. Nunca incluyen rutas de muestras."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .config import MAX_PAGE
from .schemas import Sha256


class LabRecord(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, allow_inf_nan=False)


ModelID = Literal['B0', 'B1', 'N1', 'N2', 'R0', 'R1', 'R2', 'T1']
ClassID = Annotated[int, Field(ge=0, le=9)]
UnitScore = Annotated[float, Field(ge=0, le=1)]
Count = Annotated[int, Field(ge=0)]
Counts = Annotated[list[Count], Field(min_length=10, max_length=10)]


class Aggregate(LabRecord):
    mean: dict[str, float]
    std: dict[str, float | None] = Field(description='Desviación muestral, nula con una ejecución.')


class Latency(LabRecord):
    device: Literal['cpu', 'cuda']
    n: int = Field(gt=0)
    median_ms: float = Field(ge=0)
    mean_ms: float = Field(ge=0)
    p95_ms: float = Field(ge=0)


class System(LabRecord):
    model_id: ModelID
    name: str
    n: int = Field(gt=0)
    parameters: Count
    size: Count
    val: Aggregate
    test: Aggregate
    latencies: list[Latency]


class Run(LabRecord):
    run_key: str
    evaluation_ids: dict[str, str]
    transform: dict
    hyperparameters: dict
    model_bytes: Count
    representative: bool
    model_id: ModelID
    seed: Count | None
    run_id: str
    experiment_id: str | None
    checkpoint_sha256: Sha256
    best_epoch: int | None
    deployed: bool
    detail: bool = Field(description='Hay curvas, matrices y predicciones de validación y prueba.')
    val: dict[str, float]
    test: dict[str, float]


class Experiments(LabRecord):
    schema_version: Literal[1]
    catalog_version: Sha256
    evaluation_run_id: str
    decision_run_id: str
    policy: dict
    counts: dict[str, Count]
    sources: dict[str, Sha256]
    systems: list[System]
    runs: list[Run]


class Epoch(LabRecord):
    epoch: int = Field(gt=0)
    train_loss: float = Field(ge=0)
    train_accuracy: UnitScore
    val_loss: float = Field(ge=0)
    val_accuracy: UnitScore
    val_f1_macro: UnitScore
    seconds: float = Field(ge=0)
    peak_gpu_bytes: Count


class Category(LabRecord):
    class_id: ClassID
    support: Count
    correct: Count
    errors: Count
    precision: UnitScore
    recall: UnitScore
    f1: UnitScore


class CalibrationBin(LabRecord):
    bin: int = Field(ge=0, le=14)
    lower: UnitScore
    upper: UnitScore
    count: Count
    accuracy: UnitScore | None
    confidence: UnitScore | None


class Confusion(LabRecord):
    evaluation_id: str
    source: Literal['original']
    class_ids: list[ClassID] = Field(min_length=10, max_length=10)
    counts: list[Counts] = Field(min_length=10, max_length=10, description='Filas reales, columnas predichas.')
    support: Counts
    n: Count
    categories: list[Category] = Field(min_length=10, max_length=10)
    calibration: list[CalibrationBin]


class HistoricalPrediction(LabRecord):
    sample_id: Sha256
    true_id: ClassID
    pred_id: ClassID
    confidence: UnitScore
    scores: list[UnitScore] = Field(
        min_length=10, max_length=10, description='Puntuaciones p_0 a p_9 por ID, sin calibrar.'
    )


class NoFilters(BaseModel):
    model_config = ConfigDict(extra='forbid')


class ExperimentFilters(NoFilters):
    model_id: ModelID | None = None
    seed: Count | None = None


class PredictionFilters(NoFilters):
    true_id: ClassID | None = None
    pred_id: ClassID | None = None
    errors_only: bool = False
    limit: int = Field(default=MAX_PAGE, ge=1, le=MAX_PAGE)
    cursor: str | None = Field(default=None, min_length=1, max_length=512)
