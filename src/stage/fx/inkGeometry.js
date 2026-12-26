// 世界空间里的少量硬笔线。多笔合成一块几何，弧、针脚和刻度共用一套顶点。
// 顶点色用线性空间。由所属房间树或动作的资源域接管几何与材质。
import * as THREE from 'three';
import { GpuResourceScope } from '../gpuResources.js';

// 一拍里生成的所有笔迹跟随剧本生命周期，快进/切台/被打断走同一个出口。
export function showInk(ctx, scene, root, durationMs, step) {
  const gpu = new GpuResourceScope('inkFx');
  gpu.adopt(root);
  scene.add(root);
  let live = true;
  function release() {
    if (!live) return;
    live = false;
    root.removeFromParent();
    gpu.dispose();
  }
  ctx.onKill(release);
  const progress = { p: 0 };
  step(0);
  return ctx.tweenRaw(progress, { p: 1 }, {
    durationMs, ease: 'none', onUpdate() { step(progress.p); },
  }).finally(release);
}

export function inkStrokes() {
  const vertices = [], colors = [], indices = [];
  const v = new THREE.Color();
  function stroke(points, width, color, taper = 0.25) {
    if (points.length < 2) return;
    v.set(color);
    for (let i = 0; i < points.length; i++) {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
      const [x, y, z = 0] = points[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const k = 1 - taper * Math.abs(2 * i / (points.length - 1) - 1);
      const w = width * k * 0.5 / (Math.hypot(dx, dy) || 1);
      const n = vertices.length / 3;
      vertices.push(x - dy * w, y + dx * w, z, x + dy * w, y - dx * w, z);
      colors.push(v.r, v.g, v.b, v.r, v.g, v.b);
      if (i > 0) indices.push(n - 2, n - 1, n, n, n - 1, n + 1);
    }
  }
  function arc(radius, width, color, start = 0, span = Math.PI * 2, taper = 0) {
    const n = Math.max(6, Math.ceil(Math.abs(span) * 12));
    stroke(Array.from({ length: n + 1 }, (_, i) => {
      const a = start + span * i / n;
      return [radius * Math.cos(a), radius * Math.sin(a)];
    }), width, color, taper);
  }
  function star(x, y, r, color) {
    stroke([[x, y - r], [x, y], [x, y + r]], r * 0.5, color, 0.99);
    stroke([[x - r * 0.73, y], [x, y], [x + r * 0.73, y]], r * 0.55, color, 0.99);
  }
  function mesh({ opacity = 1, depthTest = true, glow = false, order = 1 } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    const m = new THREE.MeshBasicMaterial({
      vertexColors: true, fog: false, transparent: true, side: THREE.DoubleSide, depthWrite: false,
      opacity, depthTest, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    m.forceSinglePass = true;
    const o = new THREE.Mesh(g, m);
    o.renderOrder = order;
    return o;
  }
  return { stroke, star, arc, mesh };
}
