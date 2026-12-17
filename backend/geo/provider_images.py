"""Lectura acotada en memoria del TAR de Process. No extrae archivos al disco."""
from base64 import b64encode
from hashlib import sha256
from io import BytesIO
import tarfile

import numpy as np
from PIL import Image

from .provider_http import ProviderError, object_json


# Código de escena por SCL 0..11. La falta de dataMask prevalece sobre SCL.
# 0 válida, 1 sin datos, 2 defectuosa, 3 sombra, 4 nube, 5 otra.
SCL_CODES = np.array([1, 2, 5, 3, 0, 0, 0, 5, 4, 4, 4, 5], dtype=np.uint8)


def _parts(body: bytes) -> dict[str, bytes]:
    limits = {'rgb.png': 16 * 1024**2, 'quality.png': 16 * 1024**2, 'userdata.json': 64 * 1024}
    # Solo tres miembros regulares con nombres ASCII fijos y relleno TAR.
    # No interpretar enlaces, extensiones PAX ni ficheros dispersos o comprimidos.
    files = {}
    pos = 0
    for _ in limits:
        try:
            member = tarfile.TarInfo.frombuf(body[pos:pos+512], 'ascii', 'strict')
        except (tarfile.TarError, ValueError, UnicodeError):
            raise ProviderError() from None
        if (member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE) or member.name in files
                or not 0 < member.size <= limits.get(member.name, 0)):
            raise ProviderError()
        pos += 512
        files[member.name] = body[pos:pos+member.size]
        pos += (member.size + 511) // 512 * 512
    # CDSE puede terminar justo al completar el último bloque del tercer miembro.
    # Si hay cierre TAR, exigir al menos dos bloques completos de ceros.
    if len(body) != pos and (len(body) < pos + 1024 or len(body) % 512 or any(body[pos:])):
        raise ProviderError()
    return files


def _png(data: bytes, size: tuple[int, int], pixels: bool = False) -> np.ndarray | None:
    # Descartar PNG de 16 bits, transparencia o tamaños inesperados antes de decodificar.
    if (len(data) < 33 or data[24:26] != b'\x08\x02'
            or not data.endswith(b'\x00\x00\x00\x00IEND\xaeB\x60\x82')):
        raise ProviderError()
    try:
        with Image.open(BytesIO(data), formats=['PNG']) as image:
            if (image.size != size or image.mode != 'RGB' or 'transparency' in image.info
                    or image.n_frames != 1):
                raise ProviderError()
            image.verify()
        with Image.open(BytesIO(data), formats=['PNG']) as image:
            image.load()
            if pixels:
                return np.array(image)
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError, EOFError):
        raise ProviderError() from None
    return None


def _encode(values: np.ndarray) -> bytes:
    buffer = BytesIO()
    Image.fromarray(values).save(buffer, format='PNG')
    return buffer.getvalue()


def _uri(png: bytes) -> str:
    return 'data:image/png;base64,' + b64encode(png).decode('ascii')


def decode_process(body: bytes, width: int, height: int, script: str) -> tuple[bytes, bytes, dict]:
    files = _parts(body)
    rgb = files['rgb.png']
    _png(rgb, (width, height))
    quality = _png(files['quality.png'], (width, height), pixels=True)
    data, scl, source = quality.transpose(2, 0, 1)
    tiles = object_json(files['userdata.json']).get('tiles')
    if (not isinstance(tiles, list) or not 1 <= len(tiles) <= 255
            or data.max() > 1 or scl.max() >= len(SCL_CODES) or source.max() > len(tiles)
            or not np.array_equal(source > 0, data > 0)):
        raise ProviderError()

    # El canal de tesela es uint8. El histograma evita recorrer toda la imagen
    # por cada posible tesela de la respuesta.
    counts = Image.fromarray(source).histogram()
    contributors = []
    for i, tile in enumerate(tiles, 1):
        if not isinstance(tile, dict):
            raise ProviderError()
        tile_id = tile.get('shId')
        if tile_id is not None and (type(tile_id) is not int or not 0 <= tile_id <= 2**63-1):
            raise ProviderError()
        contributors.append({'shId': tile_id, 'date': tile.get('date'), 'cloudCoverage': tile.get('cloudCoverage'),
                             'pixels': counts[i]})

    codes = SCL_CODES[scl]
    codes[data == 0] = 1
    mask = _encode(codes)
    data_png, scl_png = _encode(data), _encode(scl)
    return rgb, mask, {
        'data_mask': _uri(data_png), 'scl': _uri(scl_png),
        'cloud_fraction': float(np.count_nonzero(codes == 4) / codes.size),
        'tiles': contributors, 'composition': sum(t['pixels'] > 0 for t in contributors) > 1,
        'rgb_sha256': sha256(rgb).hexdigest(), 'mask_sha256': sha256(mask).hexdigest(),
        'data_mask_sha256': sha256(data_png).hexdigest(), 'scl_sha256': sha256(scl_png).hexdigest(),
        'evalscript_sha256': sha256(script.encode('utf-8')).hexdigest(),
    }
