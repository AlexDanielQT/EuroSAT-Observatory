"""Punto de entrada ASGI y composición de los servicios de EuroSAT."""
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from .assets.clasificador import predict
from .config import ASSETS, DB, DIST
from .errors import register_error_handlers
from .geo.api import router as geo_router
from .scene_limits import SceneLimits
from .scenes import router as scene_router
from .gradcam import gradcam
from .lab_api import router as lab_router
from .lifecycle import initialize
from .persistence import Repository
from .routes import metrics as metrics, router, validation_examples


def lifespan(app: FastAPI):
    # Resolver estas dependencias al usarlas permite sustituirlas en pruebas aisladas.
    return initialize(app, Repository(DB), lambda *args: predict(*args), lambda *args: gradcam(*args))


app = FastAPI(title='EuroSAT | Observatorio', version='2.0.0', lifespan=lifespan)
register_error_handlers(app)
app.add_middleware(SceneLimits)
app.include_router(router)
app.include_router(lab_router)
app.include_router(scene_router)
app.include_router(geo_router)
app.mount('/examples', StaticFiles(directory=ASSETS / 'ejemplos'), name='examples')
if DIST.is_dir():
    app.mount('/', StaticFiles(directory=DIST, html=True), name='web')


# Compatibilidad con los consumidores Python de la Fase 1.
def connect():
    return Repository(DB).connect()


def history():
    return Repository(DB).page()[0]


def examples():
    return validation_examples(app.state.info)
