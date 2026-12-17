"""Contrato HTTP. Los nombres públicos coinciden con los JSON de la Fase 1."""
from typing import Annotated, Literal
from uuid import UUID

from fastapi import UploadFile
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from .config import MAX_BATCH, MAX_PAGE


class PredictionRequest(BaseModel):
    file: UploadFile = Field(description='JPEG, PNG o WebP estática RGB de 64 × 64, hasta 10 MiB.')


ClassID = Annotated[int, Field(ge=0, le=9)]


class ExplanationRequest(PredictionRequest):
    model_config = ConfigDict(extra='forbid')
    target_id: ClassID | None = Field(
        default=None, description='ID de la clase que se explicará. Omítalo para explicar la ganadora.'
    )


class BatchRequest(BaseModel):
    files: list[UploadFile] = Field(min_length=1, max_length=MAX_BATCH)


class HistoryQuery(BaseModel):
    limit: int = Field(default=MAX_PAGE, ge=1, le=MAX_PAGE)
    cursor: str | None = Field(
        default=None, min_length=1, max_length=512,
        description='Valor de X-Next-Cursor de la página anterior.'
    )


class FieldIssue(BaseModel):
    field: str
    message: str


class ErrorResponse(BaseModel):
    detail: str
    issues: list[FieldIssue] | None = None


Sha256 = Annotated[str, Field(pattern='^[0-9a-f]{64}$')]
Labels = Annotated[list[str], Field(min_length=10, max_length=10)]


class Provenance(BaseModel):
    model_id: str
    seed: int
    best_epoch: int
    run_id: str
    experiment_id: str
    checkpoint_sha256: Sha256


class TestMetrics(BaseModel):
    accuracy: float
    balanced_accuracy: float
    brier_multiclass: float
    ece_15: float
    f1_macro: float
    log_loss: float
    mcc: float
    precision_macro: float
    recall_macro: float


class ModelInfo(Provenance):
    parameters: int
    labels: Labels
    labels_es: Labels
    test_metrics: TestMetrics
    test_n: int
    scope: str


class Metric(BaseModel):
    id: str
    name: str
    val: float
    test: float
    accuracy: float
    std: float | None
    parameters: int
    size: int
    cpu: float
    gpu: float | None


class Example(BaseModel):
    file: str
    class_id: int
    class_es: str
    path: str
    pixel_sha256: Sha256
    url: str


class Score(BaseModel):
    class_id: int = Field(ge=0, le=9)
    class_name: str = Field(alias='class')
    label: str
    score: float = Field(ge=0, le=1)


class Result(BaseModel):
    id: str
    # Mantener el instante ISO original, incluido el sufijo +00:00 de SQLite.
    created: str = Field(json_schema_extra={'format': 'date-time'})
    filename: str
    scores: list[Score] = Field(min_length=10, max_length=10)
    latency_ms: float = Field(ge=0, allow_inf_nan=False)


class Prediction(Result):
    gradcam: str | None
    provenance: Provenance


Intensity = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
MapRow = Annotated[list[Intensity], Field(min_length=64, max_length=64)]
PngData = Annotated[str, Field(pattern='^data:image/png;base64,')]


class Explanation(BaseModel):
    schema_version: Literal[1]
    analysis_id: UUID
    created: AwareDatetime
    origin: Literal['local_inference']
    input_sha256: Sha256 = Field(description='SHA-256 de los bytes recibidos.')
    pixel_sha256: Sha256 = Field(description='SHA-256 del RGB físico HWC uint8 en orden de filas.')
    provenance: Provenance
    scores: list[Score] = Field(min_length=10, max_length=10, description='Softmax en orden descendente.')
    winner_id: ClassID
    target_id: ClassID
    method: Literal['Grad-CAM']
    layer: Literal['layer4']
    native_shape: tuple[Literal[7], Literal[7]]
    shape: tuple[Literal[64], Literal[64]]
    normalization: Literal['minmax']
    constant: bool = Field(description='Un rango nativo nulo produce un mapa de ceros.')
    values: list[MapRow] = Field(
        min_length=64, max_length=64, description='Intensidad relativa FP32 por fila y columna.'
    )
    gradcam: PngData = Field(description='Superposición de referencia de R2.')
    original: PngData = Field(description='RGB físico sin orientación EXIF ni metadatos.')


class HistoryEntry(Result):
    gradcam: None
    provenance: Provenance | None = Field(
        default=None, description='Ausente en registros anteriores sin procedencia verificada.'
    )


class BatchSuccess(BaseModel):
    ok: Literal[True]
    result: HistoryEntry


class BatchFailure(BaseModel):
    ok: Literal[False]
    filename: str | None
    error: str
    code: int
    retryable: bool


BatchItem = Annotated[BatchSuccess | BatchFailure, Field(discriminator='ok')]


class DeleteResponse(BaseModel):
    ok: Literal[True]
