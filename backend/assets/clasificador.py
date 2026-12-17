"""Inferencia local EuroSAT V2, sin reentrenamiento ni acceso a prueba."""
from pathlib import Path
import hashlib, json, io, warnings
import numpy as np
from PIL import Image, UnidentifiedImageError
import torch
from torchvision.models import resnet18
from torch import nn

BASE = Path(__file__).resolve().parent
CHECKPOINT_SHA256 = 'de57603be0e296918482ca504267e6cedc5d09da63b91a14da2dab442af4ad68'
# JSON canónico de la referencia R2. Incluye orden, transformación, métricas y píxeles.
MANIFEST_SHA256 = '80f9b220f84857673e84eb4a8c8875d41626584bd83ea2542d6bf5291c12b02d'

def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1024*1024), b''):
            h.update(block)
    return h.hexdigest()

def verify_assets(base):
    info = json.loads((base/'modelo.json').read_text(encoding='utf-8'))
    canonical = json.dumps(info, sort_keys=True, separators=(',', ':')).encode('utf-8')
    if hashlib.sha256(canonical).hexdigest() != MANIFEST_SHA256:
        raise ValueError('Manifiesto incompatible con la referencia científica R2.')
    path = base/'modelo.pt'
    if not path.is_file():
        raise FileNotFoundError(f'Falta {path}. Consulte la sección «Checkpoint R2» del README.')
    if info['checkpoint_sha256'] != CHECKPOINT_SHA256 or sha256_file(path) != CHECKPOINT_SHA256:
        raise ValueError('El modelo no coincide con la huella SHA-256 registrada.')
    examples = json.loads((base/'ejemplos.json').read_text(encoding='utf-8'))
    if examples != info['validation_examples']:
        raise ValueError('El catálogo de ejemplos difiere del manifiesto R2.')
    for example in examples:
        rgb = decode_image((base/example['file']).read_bytes())
        if hashlib.sha256(rgb.tobytes()).hexdigest() != example['pixel_sha256']:
            raise ValueError(f"Píxeles incompatibles en {example['file']}.")
    return info


def load_classifier(base=BASE):
    base = Path(base)
    info = verify_assets(base)
    path = base/'modelo.pt'
    checkpoint = torch.load(path, map_location='cpu', weights_only=True)
    ident = checkpoint['identity']
    if (ident['model_id'],ident['seed'],ident['run_id'],checkpoint['best']['epoch']) != ('R2',2,info['run_id'],info['best_epoch']):
        raise ValueError('Identidad del checkpoint incompatible.')
    model = resnet18(weights=None)
    model.fc = nn.Linear(model.fc.in_features, 10)
    model.load_state_dict(checkpoint['state_dict'], strict=True)
    model.eval()
    if sum(p.numel() for p in model.parameters()) != info['parameters']:
        raise ValueError('Número de parámetros incorrecto.')
    return model, info

def decode_image(data):
    if not isinstance(data, bytes) or len(data) > 10*1024*1024 or not data:
        raise ValueError('Seleccione una imagen de hasta 10 MB.')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as im:
                if im.format not in ('JPEG','PNG','WEBP') or getattr(im,'is_animated',False):
                    raise ValueError('Utilice una imagen JPEG, PNG o WebP estática.')
                if im.size != (64,64) or im.mode != 'RGB':
                    raise ValueError('Se requiere un parche RGB de exactamente 64 × 64 píxeles; no se recorta ni convierte automáticamente.')
                im.load()
                return np.array(im, dtype=np.uint8, copy=True)
    except (UnidentifiedImageError,OSError,Image.DecompressionBombError,Image.DecompressionBombWarning) as exc:
        raise ValueError('Imagen inválida o no compatible.') from exc

def predict(model, info, rgb):
    if rgb.shape != (64,64,3) or rgb.dtype != np.uint8:
        raise ValueError('Se requiere un arreglo RGB uint8 de 64 × 64.')
    x = torch.from_numpy(rgb.copy()).permute(2,0,1).unsqueeze(0).float().div_(255)
    x = nn.functional.interpolate(x, size=tuple(info['transform']['resolution']), mode='bilinear', align_corners=False)
    norm = info['transform']['normalization']
    x = (x-x.new_tensor(norm['mean'])[None,:,None,None])/x.new_tensor(norm['std'])[None,:,None,None]
    with torch.inference_mode():
        probs = model(x).float().softmax(1)[0].cpu().numpy()
    if not np.isfinite(probs).all() or not np.isclose(probs.sum(),1.,atol=1e-6):
        raise ValueError('Salida no válida.')
    return [{'class_id':int(i),'class':info['labels'][i],'label':info['labels_es'][i],'score':float(probs[i])} for i in np.argsort(-probs,kind='stable')]


if __name__ == '__main__':
    _, manifest = load_classifier()
    print(f"R2 OK | seed={manifest['seed']} | SHA-256={CHECKPOINT_SHA256} | 10/10 RGB")
