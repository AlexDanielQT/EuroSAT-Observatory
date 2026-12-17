"""Contratos de píxeles físicos y partición sin solape, relleno ni remuestreo."""
import base64
from hashlib import sha256
from io import BytesIO
import warnings

import numpy as np
from PIL import Image
from fastapi import HTTPException

from .assets.clasificador import decode_image
from .config import ASSETS
from .scenes_models import SceneCell

EDGE = 64
MAX_SIDE = 2048
MAX_FILE = 16 * 1024 * 1024
MAX_MASK = 5 * 1024 * 1024
REASONS = ('', 'Sin datos', 'Píxel defectuoso', 'Sombra de nube', 'Nube', 'Otra exclusión')


def decode(data: bytes, *, mask: bool = False) -> np.ndarray:
    limit = MAX_MASK if mask else MAX_FILE
    if len(data) > limit:
        raise HTTPException(413, 'La máscara supera 5 MiB.' if mask else 'La imagen supera 16 MiB.')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            formats = ('PNG',) if mask else ('PNG', 'JPEG')
            with Image.open(BytesIO(data), formats=formats) as image:
                if not all(EDGE <= side <= MAX_SIDE for side in image.size):
                    raise HTTPException(422, 'La escena debe medir entre 64 y 2048 píxeles por eje.')
                if image.mode != ('L' if mask else 'RGB') or getattr(image, 'n_frames', 1) != 1:
                    raise ValueError()
                # Pillow puede reducir PNG de 16 bits a RGB uint8 y tolerar un IEND truncado.
                if image.format == 'PNG':
                    if (data[24] != 8 or 'transparency' in image.info
                            or not data.endswith(b'\x00\x00\x00\x00IEND\xaeB\x60\x82')):
                        raise ValueError()
                    with Image.open(BytesIO(data), formats=('PNG',)) as check:
                        check.verify()
                image.load()
                # Coordenadas físicas. No aplicar orientación EXIF ni perfiles de color.
                pixels = np.array(image, copy=True)
                if pixels.dtype != np.uint8:
                    raise ValueError()
    except (OSError, SyntaxError, ValueError, IndexError, EOFError, Image.DecompressionBombError,
            Image.DecompressionBombWarning) as exc:
        detail = ('Use una máscara PNG estática de 8 bits en escala de grises.' if mask else
                  'Use un PNG o JPEG RGB estático de 8 bits, sin transparencia.')
        raise HTTPException(422, detail) from exc
    if mask and pixels.max() >= len(REASONS):
        raise HTTPException(422, 'La máscara solo admite valores de 0 a 5.')
    pixels.flags.writeable = False
    return pixels


def png(pixels: np.ndarray) -> bytes:
    output = BytesIO()
    Image.fromarray(pixels).save(output, format='PNG')
    return output.getvalue()


def png_uri(pixels: np.ndarray) -> str:
    return 'data:image/png;base64,' + base64.b64encode(png(pixels)).decode('ascii')


def example(info: dict) -> bytes:
    """Disponer los diez parches de validación en dos filas sin cambiar sus píxeles."""
    samples = []
    for entry in info['validation_examples']:
        rgb = decode_image((ASSETS / entry['file']).read_bytes())
        if sha256(rgb).hexdigest() != entry['pixel_sha256']:
            raise HTTPException(503, 'La identidad de un ejemplo ya no coincide con R2.')
        samples.append(rgb)
    return png(np.vstack((np.hstack(samples[:5]), np.hstack(samples[5:]))))


def patch(pixels: np.ndarray, row: int, col: int) -> np.ndarray:
    y, x = row * EDGE, col * EDGE
    return np.ascontiguousarray(pixels[y:y + EDGE, x:x + EDGE])


def grid(rgb: np.ndarray, mask: np.ndarray | None) -> list[SceneCell]:
    if mask is not None and mask.shape != rgb.shape[:2]:
        raise HTTPException(422, 'La máscara debe coincidir con las dimensiones físicas de la escena.')
    cells = []
    for row in range(rgb.shape[0] // EDGE):
        for col in range(rgb.shape[1] // EDGE):
            reasons = []
            if mask is not None:
                reasons = [REASONS[code] for code in np.unique(patch(mask, row, col)) if code]
            cells.append(SceneCell(
                row=row, col=col, status='excluded' if reasons else 'pending', reasons=reasons,
                pixel_sha256=sha256(patch(rgb, row, col)).hexdigest(),
            ))
    return cells
