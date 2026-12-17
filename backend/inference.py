"""Ejecución sincronizada de R2 y su explicación opcional."""
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from threading import RLock
import time
from uuid import uuid4

import numpy as np
from torch import nn

from . import gradcam
from .assets.clasificador import decode_image
from .schemas import Explanation, Prediction, Provenance

LOCK = RLock()


class InvalidImage(Exception):
    """La imagen recibida incumple el contrato del decodificador."""


def _decode(data: bytes) -> np.ndarray:
    try:
        return decode_image(data)
    except ValueError as exc:
        raise InvalidImage(str(exc)) from exc


@dataclass
class InferenceService:
    model: nn.Module
    info: dict
    predict: Callable[[nn.Module, dict, np.ndarray], list[dict]]
    gradcam: Callable[[nn.Module, dict, np.ndarray, int], str]

    def classify(self, data: bytes, filename: str | None, explain: bool) -> Prediction:
        rgb = _decode(data)

        # El hook temporal de Grad-CAM comparte la misma sección crítica que predict.
        with LOCK:
            start = time.perf_counter()
            scores = self.predict(self.model, self.info, rgb)
            latency_ms = (time.perf_counter() - start) * 1000
            overlay = self.gradcam(self.model, self.info, rgb, scores[0]['class_id']) if explain else None

        return Prediction(
            id=str(uuid4()),
            created=datetime.now(timezone.utc).isoformat(),
            filename=Path(filename or 'imagen').name[:180],
            scores=scores,
            latency_ms=latency_ms,
            gradcam=overlay,
            provenance=Provenance.model_validate(self.info),
        )

    def explain(self, data: bytes, target_id: int | None) -> Explanation:
        rgb = _decode(data)
        with LOCK:
            scores = self.predict(self.model, self.info, rgb)
            winner_id = scores[0]['class_id']
            if target_id is None:
                target_id = winner_id
            cam = gradcam.compute_gradcam(self.model, self.info, rgb, target_id)

        return Explanation(
            schema_version=1,
            analysis_id=uuid4(),
            created=datetime.now(timezone.utc),
            origin='local_inference',
            input_sha256=sha256(data).hexdigest(),
            pixel_sha256=sha256(rgb.tobytes()).hexdigest(),
            provenance=Provenance.model_validate(self.info),
            scores=scores,
            winner_id=winner_id,
            target_id=target_id,
            method='Grad-CAM',
            layer='layer4',
            native_shape=cam.native_shape,
            shape=cam.values.shape,
            normalization='minmax',
            constant=cam.constant,
            values=cam.values.tolist(),
            gradcam=gradcam.compose_gradcam(rgb, cam.values),
            original=gradcam.rgb_png(rgb),
        )
