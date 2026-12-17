"""Medición optativa de una pasada por tamaño en CPU, sin tocar SQLite ni usar Internet."""
import io
import os
from pathlib import Path
import sys
from time import perf_counter, sleep
from uuid import uuid4

import numpy as np
from PIL import Image
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.assets.clasificador import load_classifier, predict
from backend.config import ASSETS, CPU_THREADS
from backend.gradcam import gradcam
from backend.inference import InferenceService
from backend.scenes import SceneService
from backend.scenes_models import SceneStart


def peak_mib():
    if os.name != 'nt':
        import resource
        return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024**2 if sys.platform == 'darwin' else 1024))
    import ctypes as c
    # PROCESS_MEMORY_COUNTERS de Windows, 2 DWORD y 8 SIZE_T.
    counters = (c.c_uint32 * (2 + 8 * c.sizeof(c.c_size_t) // 4))()
    kernel = c.windll.kernel32
    if not kernel.K32GetProcessMemoryInfo(c.c_void_p(-1), c.byref(counters), c.sizeof(counters)):
        raise OSError('No se pudo medir el proceso')
    return round(c.c_size_t.from_buffer(counters, 8).value / 1024**2)


def run():
    torch.set_num_threads(CPU_THREADS)
    service = SceneService(InferenceService(*load_classifier(ASSETS), predict, gradcam))
    print('peak after loading R2, MiB', peak_mib(), flush=True)
    try:
        for side in (64, 512, 1024, 2048):
            stream = io.BytesIO()
            pixels = np.random.default_rng(43).integers(0, 256, (side, side, 3), dtype=np.uint8)
            Image.fromarray(pixels).save(stream, format='PNG')
            start = perf_counter()
            preview = service.preview(stream.getvalue())
            ready = perf_counter()
            job = service.start(SceneStart(scene_id=preview.scene_id, pixel_sha256=preview.pixel_sha256), uuid4())
            while job.status == 'running':
                sleep(.02)
                job = service.snapshot(job.job_id)
            done = perf_counter()
            assert job.status == 'completed' and len(job.cells) == (side // 64)**2
            assert all(c.status == 'ok' and len(c.scores) == 10 for c in job.cells)
            print(side, len(job.cells), 'preview s', round(ready-start,3), 'job s', round(done-ready,3),
                  'peak MiB', peak_mib(), 'snapshot bytes', len(job.model_dump_json().encode()), flush=True)
            del preview, job, pixels
    finally:
        service.close()


if __name__ == '__main__':
    run()
