"""Activaciones relativas de layer4 para una entrada y clase objetivo de R2."""
import base64
from dataclasses import dataclass
import io

import numpy as np
from PIL import Image
import torch


@dataclass(frozen=True)
class GradCAM:
    values: np.ndarray
    native_shape: tuple[int, int]
    constant: bool


def _validate_rgb(rgb: np.ndarray) -> None:
    if rgb.shape != (64, 64, 3) or rgb.dtype != np.uint8:
        raise ValueError('Se requiere un arreglo RGB uint8 de 64 × 64.')


def _validate_map(values: np.ndarray) -> None:
    if values.shape != (64, 64) or values.dtype != np.float32:
        raise ValueError('Se requiere un mapa FP32 de 64 × 64.')
    if not np.isfinite(values).all() or values.min() < 0 or values.max() > 1:
        raise ValueError('El mapa Grad-CAM debe contener valores finitos entre 0 y 1.')


def compute_gradcam(model: torch.nn.Module, info: dict, rgb: np.ndarray, class_id: int) -> GradCAM:
    """El servicio mantiene el bloqueo del modelo durante todo este cálculo."""
    _validate_rgb(rgb)
    if type(class_id) is not int or not 0 <= class_id < 10:
        raise ValueError('Clase objetivo no válida.')
    x = torch.from_numpy(rgb.copy()).permute(2, 0, 1).unsqueeze(0).float() / 255
    x = torch.nn.functional.interpolate(
        x, size=tuple(info['transform']['resolution']), mode='bilinear', align_corners=False
    )
    norm = info['transform']['normalization']
    mean = x.new_tensor(norm['mean'])[None, :, None, None]
    std = x.new_tensor(norm['std'])[None, :, None, None]
    x = (x - mean) / std

    features: list[torch.Tensor] = []
    hook = model.layer4.register_forward_hook(lambda module, inputs, output: features.append(output))
    try:
        with torch.enable_grad():
            logits = model(x)
            if not torch.isfinite(logits).all():
                raise ValueError('Logits no finitos.')
            activation = features[0]
            gradient = torch.autograd.grad(logits[0, class_id], activation)[0]
            weights = gradient.mean(dim=(2, 3), keepdim=True)
            cam = (weights * activation).sum(dim=1, keepdim=True)
            if not torch.isfinite(cam).all():
                raise ValueError('Activaciones ponderadas no finitas.')
            native_shape = (cam.shape[2], cam.shape[3])
            # El rango pertenece a la rejilla nativa, antes de la interpolación.
            cam = cam.relu()
            cam = cam - cam.min()
            maximum = cam.max()
            constant = maximum.item() == 0
            cam = torch.zeros_like(cam) if constant else cam / maximum
            values = torch.nn.functional.interpolate(
                cam, size=(64, 64), mode='bilinear', align_corners=False
            )[0, 0].detach().numpy()
    finally:
        hook.remove()
    _validate_map(values)
    return GradCAM(values, native_shape, constant)


def rgb_png(rgb: np.ndarray) -> str:
    """Codifica los píxeles físicos en PNG sin copiar metadatos del archivo."""
    _validate_rgb(rgb)
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')


def compose_gradcam(rgb: np.ndarray, values: np.ndarray) -> str:
    """Composición de referencia con la paleta de R2 y opacidad 0,65."""
    _validate_rgb(rgb)
    _validate_map(values)
    cam = values
    heat = np.stack([
        np.clip(2 * cam, 0, 1),
        np.clip(2 * cam - 0.5, 0, 1),
        np.clip(1 - 2 * cam, 0, 1),
    ], axis=-1) * 255
    alpha = (cam * 0.65)[..., None]
    overlay = np.clip(rgb * (1 - alpha) + heat * alpha, 0, 255).astype(np.uint8)
    return rgb_png(overlay)


def gradcam(model: torch.nn.Module, info: dict, rgb: np.ndarray, class_id: int) -> str:
    """Contrato histórico de predicción individual."""
    return compose_gradcam(rgb, compute_gradcam(model, info, rgb, class_id).values)
