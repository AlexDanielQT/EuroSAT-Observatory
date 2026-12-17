"""Carga y validación de R2 antes de abrir el historial."""
from contextlib import asynccontextmanager
from collections.abc import Callable

from fastapi import FastAPI
import torch

from .assets.clasificador import load_classifier
from .config import ASSETS, CPU_THREADS
from .inference import InferenceService
from .geo.api import GeoService
from .geo.provider import Provider
from .scenes import SceneService
from .persistence import Repository


@asynccontextmanager
async def initialize(app: FastAPI, repository: Repository, predict: Callable, gradcam: Callable):
    torch.set_num_threads(CPU_THREADS)
    model, info = load_classifier(ASSETS)
    repository.migrate()
    app.state.model = model
    app.state.info = info
    app.state.inference = InferenceService(model, info, predict, gradcam)
    app.state.repository = repository
    app.state.scenes = SceneService(app.state.inference)
    app.state.geo = GeoService(Provider(), app.state.scenes)
    try:
        yield
    finally:
        app.state.geo.close()
        app.state.scenes.close()
