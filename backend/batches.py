"""Procesamiento secuencial y reanudación por clave y posición."""
import hashlib
import json
import sqlite3

from fastapi import UploadFile

from .config import LIMIT
from .errors import BatchUnavailable, batch_failure
from .inference import InferenceService, InvalidImage
from .persistence import Repository, ResultDeleted
from .schemas import BatchItem, BatchSuccess


def _fingerprint(files: list[UploadFile]) -> str:
    # La serialización debe ser idéntica a la Fase 1 para reconocer claves antiguas.
    descriptors = []
    for upload in files:
        if upload.size is not None and upload.size > LIMIT:
            descriptors.append((upload.filename, upload.size))
            continue
        digest = hashlib.sha256()
        for chunk in iter(lambda: upload.file.read(1024 * 1024), b''):
            digest.update(chunk)
        upload.file.seek(0)
        descriptors.append((upload.filename, digest.hexdigest()))
    return hashlib.sha256(json.dumps(descriptors).encode()).hexdigest()


def process_batch(
    files: list[UploadFile], key: str | None, service: InferenceService, repository: Repository
) -> list[BatchItem]:
    if key:
        try:
            repository.register_batch(key, _fingerprint(files))
        except (sqlite3.Error, OSError) as exc:
            raise BatchUnavailable from exc

    results = []
    for position, upload in enumerate(files):
        try:
            item = (key, position) if key else None
            result = repository.previous_result(item) if item else None
            if result is None:
                prediction = service.classify(upload.file.read(LIMIT + 1), upload.filename, False)
                # Otro proceso puede haber confirmado la posición mientras se calculaba.
                result = repository.save(prediction.model_dump(by_alias=True), item)
            results.append(BatchSuccess(ok=True, result=result))
        except (InvalidImage, ResultDeleted, sqlite3.Error, OSError, RuntimeError, ValueError) as exc:
            results.append(batch_failure(exc, upload.filename, bool(key)))
    return results
