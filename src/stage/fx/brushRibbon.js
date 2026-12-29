// 一笔可以有几根分叉。共用一张动态网格、一个材质，落笔与收笔都沿着曲线走。
// 在调用者的局部 XY 平面画，跟随物体时每帧重新取两端，长度、弧度和笔宽都用当地单位。
import * as THREE from 'three';
import { GpuResourceScope } from '../gpuResources.js';

const segments = 16;
const row = 2 * (segments + 1);

export function brushRibbon(parent, bristles, { order = 1, depthTest = false, glow = true } = {}) {
  const pos = new THREE.BufferAttribute(new Float32Array(bristles.length * row * 3), 3);
  const ink = new THREE.BufferAttribute(new Float32Array(bristles.length * row * 4), 4);
  const indices = [];
  for (let k = 0; k < bristles.length; k++) {
    for (let i = 0; i < segments; i++) {
      const v = k * row + i * 2;
      indices.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', pos.setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', ink.setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, side: THREE.DoubleSide, fog: false,
    depthTest, depthWrite: false, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  mat.forceSinglePass = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'brushRibbon';
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  mesh.visible = false;
  const scope = new GpuResourceScope('brushRibbon');
  scope.adopt(mesh);
  parent.add(mesh);
  const rgb = new THREE.Color();
  function draw(a, b, bend, phase, color, opacity = 1) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    mesh.visible = d > 0.05 && phase > 0 && phase < 1 && opacity > 0;
    if (!mesh.visible) return;
    rgb.set(color);
    const nx = -dy / d, ny = dx / d;
    for (let k = 0; k < bristles.length; k++) {
      const { offset, width, delay, alpha } = bristles[k];
      const p = THREE.MathUtils.clamp((phase - delay) / (1 - delay), 0, 1);
      const tail = Math.max(0, (p - 0.31) / 0.69) ** 1.53;
      const head = Math.min(1, p / 0.64) ** 0.82;
      const bow = (bend + offset) * 4;
      const glow = opacity * alpha * Math.min(1, p * 5.5, (1 - p) * 2.86);
      for (let i = 0; i <= segments; i++) {
        const u = i / segments, t = tail + (head - tail) * u;
        const h = bow * t * (1 - t);
        const x = a.x + dx * t + nx * h, y = a.y + dy * t + ny * h;
        const tx = dx + nx * bow * (1 - 2 * t), ty = dy + ny * bow * (1 - 2 * t);
        const tip = u * u * (1 - u) * 6.75;
        const w = width * tip * 0.5 / Math.hypot(tx, ty);
        const j = k * row + 2 * i;
        pos.setXYZ(j, x - ty * w, y + tx * w, 0);
        pos.setXYZ(j + 1, x + ty * w, y - tx * w, 0);
        const strength = glow * (0.32 + 0.68 * tip);
        ink.setXYZW(j, rgb.r, rgb.g, rgb.b, strength);
        ink.setXYZW(j + 1, rgb.r, rgb.g, rgb.b, strength);
      }
    }
    ink.needsUpdate = pos.needsUpdate = true;
  }
  return { mesh, draw, dispose() { mesh.removeFromParent(); scope.dispose(); } };
}
