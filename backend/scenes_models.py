"""Contratos de las escenas temporales. Índices de celda desde cero."""
from typing import Literal
from uuid import UUID

from fastapi import UploadFile
from pydantic import BaseModel, ConfigDict, Field

from .schemas import Intensity, PngData, Prediction, Provenance, Score, Sha256


class SceneFiles(BaseModel):
    model_config = ConfigDict(extra='forbid')
    file: UploadFile = Field(description='PNG o JPEG RGB de 8 bits, de 64 a 2048 píxeles por eje, hasta 16 MiB.')
    mask: UploadFile | None = Field(
        default=None, description='PNG de 8 bits en escala de grises con códigos 0 a 5, hasta 5 MiB.'
    )


class ScenePreview(BaseModel):
    scene_id: UUID
    width: int
    height: int
    input_sha256: Sha256
    pixel_sha256: Sha256
    original: PngData
    mask: PngData | None
    usable_fraction: Intensity = Field(description='Fracción admitida por la máscara antes de excluir parches.')
    metadata: dict | None


class SceneStart(BaseModel):
    model_config = ConfigDict(extra='forbid')
    scene_id: UUID
    pixel_sha256: Sha256


class SceneCell(BaseModel):
    row: int
    col: int
    status: Literal['pending', 'excluded', 'failed', 'ok']
    scores: list[Score] = Field(default_factory=list, max_length=10)
    reasons: list[str] = Field(default_factory=list)
    pixel_sha256: Sha256


class SceneSnapshot(SceneStart):
    job_id: UUID
    status: Literal['running', 'cancelled', 'completed', 'completed_with_errors', 'failed']
    revision: int
    provenance: Provenance
    cells: list[SceneCell] = Field(min_length=1, max_length=1024)


class ScenePatch(Prediction):
    original: PngData
    pixel_sha256: Sha256
