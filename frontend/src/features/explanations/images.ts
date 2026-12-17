import type { Explanation } from '../../api/contracts';
import { sha256 } from '../../api/explanations';

export const INITIAL_OPACITY = 65;
const SIZE = 64;

function surface() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('El navegador no puede dibujar el mapa.');
  return context;
}

async function decodeRGB(url: string) {
  const error = new Error('Se esperaba un PNG opaco de 64 × 64 píxeles.');
  if (typeof url !== 'string' || !url.startsWith('data:image/png;base64,iVBORw0KGgo')) throw error;
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw error; });
  if (image.naturalWidth !== SIZE || image.naturalHeight !== SIZE) throw error;

  const ctx = surface();
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
  const rgb = new Uint8Array(SIZE * SIZE * 3);
  for (let i = 0, j = 0; i < data.length; i += 4) {
    if (data[i + 3] !== 255) throw error;
    rgb[j++] = data[i];
    rgb[j++] = data[i + 1];
    rgb[j++] = data[i + 2];
  }
  return rgb;
}

// Misma paleta, aritmética FP32 y truncado a uint8 que compose_gradcam.
const fp = Math.fround;
const channel = (value: number) => fp(255 * Math.min(1, Math.max(0, fp(value))));

function colorize(values: number[][], rgb?: Uint8Array, opacity = 1) {
  const pixels = new Uint8Array(SIZE * SIZE * 3);
  let i = 0;
  for (const row of values) {
    for (const value of row) {
      const twice = fp(value) * 2;
      const alpha = fp(fp(value) * fp(opacity));
      for (const color of [channel(twice), channel(twice - 0.5), channel(1 - twice)]) {
        const intensity = rgb ? fp(fp(rgb[i] * fp(1 - alpha)) + fp(color * alpha)) : color;
        pixels[i++] = Math.trunc(Math.min(255, Math.max(0, intensity)));
      }
    }
  }
  return pixels;
}

function png(pixels: Uint8Array) {
  const ctx = surface();
  const image = ctx.createImageData(SIZE, SIZE);
  for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
    image.data[j] = pixels[i];
    image.data[j + 1] = pixels[i + 1];
    image.data[j + 2] = pixels[i + 2];
    image.data[j + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas.toDataURL('image/png');
}

export async function prepareImages(data: Explanation) {
  const [rgb, overlay] = await Promise.all([decodeRGB(data.original), decodeRGB(data.gradcam)]);
  if (await sha256(rgb.buffer) !== data.pixel_sha256) {
    throw new Error('Los píxeles RGB no coinciden con la huella del análisis.');
  }
  const expected = colorize(data.values, rgb, INITIAL_OPACITY / 100);
  if (!expected.every((channel, i) => channel === overlay[i])) {
    throw new Error('La superposición recibida no corresponde a la matriz y la imagen del análisis.');
  }
  return {
    data,
    map: png(colorize(data.values)),
    overlay(percent: number) {
      if (percent === INITIAL_OPACITY) return data.gradcam;
      if (percent === 0) return data.original;
      return png(colorize(data.values, rgb, percent / 100));
    },
  };
}

export type Images = Awaited<ReturnType<typeof prepareImages>>;
