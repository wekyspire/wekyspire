// 仅用于状态栏的固定图案。原图由共享美术缓存持有，同一裁切只上传一次。
// 头像和资源图标最多显示几百像素，不能为每个舞台各留一套 2048 方图。
import { CanvasTexture, SRGBColorSpace } from 'three';
import { pinGpuResource } from '../gpuResources.js';

const cache = new WeakMap();

export function statusTexture(image, key, { x = 0, y = 0, w = 1, h = 1, mirror = false } = {}) {
  if (image.isTexture) return image;
  let variants = cache.get(image);
  if (!variants) { variants = new Map(); cache.set(image, variants); }
  if (variants.has(key)) return variants.get(key);
  const canvas = document.createElement('canvas');
  const width = image.width * w, height = image.height * h;
  const scale = Math.min(1, 512 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (mirror) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(image, x * image.width, y * image.height, width, height, 0, 0, canvas.width, canvas.height);
  const tex = new CanvasTexture(canvas);
  tex.name = 'status:' + key;
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  pinGpuResource(tex, tex.name);
  variants.set(key, tex);
  return tex;
}
