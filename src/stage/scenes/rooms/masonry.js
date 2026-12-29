// 要塞和南孚宫共用的承重构件。全用现有材质族和顶点色，装配结束按族合批。
import * as THREE from 'three';
import { K, P, shade } from '../kit/index.js';

export function masonry(root, rng) {
  function put(obj, x, y, z) {
    root.add(K.put(obj, x, y, z));
    return obj;
  }
  function block(x, y, z, w, h, d, color, family = 'stone') {
    return put(K.box({ size: [w, h, d], color, family }), x, y, z);
  }
  function beam(a, b, w, color = P.woodDark, family = 'wood', depth = w) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const bar = block(a[0] + dx / 2, a[1] + dy / 2, a[2] + dz / 2,
      w, Math.hypot(dx, dy, dz), depth, color, family);
    return K.aim(bar, dx, dy, dz);
  }
  function hoop(x, y, z, radius, thick, color = P.iron) {
    const geo = new THREE.TorusGeometry(radius, thick, 4, 14);
    return put(new THREE.Mesh(K.paint(geo, color), K.materialOf('metal')), x, y, z);
  }
  function chain(a, b, r = 0.45) {
    const count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (r * 1.76));
    for (let i = 0; i <= count; i++) {
      const t = i / count, u = 1 - t;
      const ring = hoop(a[0] * u + b[0] * t, a[1] * u + b[1] * t, a[2], r, r * 0.29);
      ring.scale.y = 1.46;
      ring.rotation.set(0, i % 2 ? 0.95 : -0.42, Math.atan2(a[0] - b[0], b[1] - a[1]), 'ZXY');
    }
  }
  function pier(x, z, h, w, timber = false) {
    const color = timber ? P.woodDark : P.stone;
    const foot = timber ? 3.5 : 4.6;
    const base = block(x, foot * 0.5, z, w + 1.2, foot, w + 1.2, P.rock);
    K.gradeY(base, P.slab, shade(P.stone, -0.56));
    for (const y of [0.52, foot, h - 1.3]) {
      block(x, y, z, w + 2, 0.95, w + 2, shade(P.stone, y === foot ? 0.025 : -0.21));
    }
    const body = block(x, (h + foot) / 2, z, w, h - foot, w, color, timber ? 'wood' : 'stone');
    K.gradeY(body, shade(color, -0.33), shade(color, 0.018));
    if (timber) {
      for (const y of [foot + 1.6, h - 3.7]) {
        block(x, y, z, w + 0.25, 1.06, w + 0.25, P.iron, 'metal');
        for (const d of [-1, 1]) block(x + w * 0.28 * d, y, z + w / 2 + 0.13, 0.34, 0.34, 0.21, P.silver, 'metal');
      }
    } else {
      for (const d of [-1, 1]) {
        const rib = put(K.cyl({ color: P.slab, r: w * 0.21, h: h - foot - 1.4, seg: 7 }),
          x + d * w * 0.32, (h + foot) / 2 - 0.7, z + w * 0.45);
        K.gradeY(rib, shade(P.stone, 0.038), P.rock);
      }
    }
  }
  // 一圈楔石接出尖拱。拱后仍是实墙，柱距、拱高和石缝跟随该跨的尺寸。
  function arch(x0, x1, z, spring, rise, width) {
    const cx = (x0 + x1) / 2, radius = (x1 - x0) / 2;
    const count = Math.max(5, Math.round(radius / 2.4));
    const point = (u, side, outer) => {
      const a = u * Math.PI * 0.5;
      const r = radius + outer * width;
      return [cx + side * r * Math.cos(a), spring + (rise + outer * width) * (0.73 * Math.sin(a) + 0.27 * (1 - Math.cos(a)))];
    };
    for (const side of [-1, 1]) {
      for (let i = 0; i < count; i++) {
        const lo = (i + 0.012) / count, hi = (i + 0.983) / count;
        const shape = new THREE.Shape();
        shape.moveTo(...point(lo, side, 0));
        shape.lineTo(...point(hi, side, 0));
        shape.lineTo(...point(hi, side, 1));
        shape.lineTo(...point(lo, side, 1));
        shape.closePath();
        const geo = new THREE.ExtrudeGeometry(shape, { depth: 3.25 + rng() * 0.35, bevelEnabled: false });
        const tone = shade(P.stone, rng() * 0.07 - 0.027);
        put(new THREE.Mesh(K.paint(geo, tone), K.materialOf('stone')), 0, 0, z - 1.57);
        beam([...point(lo, side, 0), z + 2], [...point(hi, side, 0), z + 2], 0.53, P.slab, 'stone');
      }
    }
    const key = block(cx, spring + rise + 1, z + 0.45, 2.43, width + 2, 4.6, P.slab);
    K.chip(key, { corner: [1, -1, 1], amount: 0.2 });
    block(cx, spring + rise + 0.65, z + 2.83, 1.12, 1.12, 0.28, P.gold, 'metal').rotation.z = Math.PI / 4;
  }
  return { block, beam, put, hoop, chain, pier, arch };
}
