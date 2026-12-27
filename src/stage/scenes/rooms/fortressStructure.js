// 要塞的三维承重构件。所有坐标都以地平为零，廊架在真实纵深中转角，受同一束月光投影。
// 只用材质族和顶点色，整间随墙体一起合批。吊灯和布幔的可动部分留给 chapterInterior。
import * as THREE from 'three';
import { K, P, createRng, shade, mergeStatic } from '../kit/index.js';
import { buildKeepGate } from './fortressGate.js';
import { getProp } from '../props/index.js';
import { BACK_WALL_Z, FLOOR_Y } from './walls.js';

function masonry(root, rng) {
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

function arms({ beam, pier, block, hoop, chain, put }, span, h, plan, rng) {
  const loft = plan.structure === 'loft';
  const y = loft ? h - 4 : h;
  for (const x of [0, span]) {
    const d = x ? -1 : 1;
    pier(x, 0, y + 1, 3.4, true);
    beam([x, y - (loft ? 10 : 14), 0], [x + d * (loft ? 9 : 14), y, 0], 2.2, P.wood);
    beam([x, y - 6, 0], [x, y, -7], 1.5);
  }
  block(span / 2, y, 0, span + 6.4, 2.85, 4.6, P.woodDark, 'wood');
  block(span / 2, y + 1.62, 0, span + 7, 0.55, 4.7, P.iron, 'metal');
  if (loft) {
    // 半层木廊，沿栏杆留出空挂钩。
    block(span / 2, y + 0.6, -6.5, span, 1.6, 13, P.woodDark, 'wood');
    for (let i = 0; i <= 8; i++) {
      const x = span * i / 8;
      block(x, y + 4.4, 0, 0.82, 6.2, 0.95, P.wood, 'wood');
      if (i % 2 || i === 0) continue;
      hoop(x, y + 1.2, 2.8, 0.6, 0.19);
      if ((i === 4 && plan.condition !== 'kept') || (i === 6 && plan.condition === 'claimed')) continue;
      const shield = getProp('shieldWall').build({ rng });
      shield.scale.setScalar(1.42);
      put(shield, x, y - 1.3, 2.43);
    }
    block(span / 2, y + 7.2, 0, span + 3, 1.2, 1.4, P.wood, 'wood');
  } else {
    const x = span * 0.64;
    hoop(x, y + 0.9, 2.7, 3.35, 0.67);
    for (let i = 0; i < 4; i++) block(x, y + 0.9, 2.67, 6.8, 0.48, 0.52, P.wood, 'wood').rotation.z = i * Math.PI / 4;
    chain([x + 3.35, y + 0.8, 2.72], [x + 3.35, y - 13, 2.72]);
    hoop(x + 3.35, y - 14.5, 2.72, 1.28, 0.39, P.silver);
    beam([x - 3.4, y, 2.66], [2, y - 4.5, 2.66], 0.45, P.rope, 'cloth');
  }
}

function arcade({ arch, block, pier }, span, h, count, corner) {
  const spring = h - (count > 1 ? 10 : 14);
  for (let i = 0; i <= count; i++) {
    const x = span * i / count;
    if (!corner || i < count) pier(x, 0, spring + 1.5, count > 1 ? 3.2 : 4.25);
    if (i) arch(span * (i - 1) / count + 1.3, x - 1.3, 0, spring, h - spring, 2.65);
  }
  block(span / 2, h + 3.65, 0, span + 5, 2.6, 4.8, P.rock);
  block(span / 2, h + 2.6, 0, span + 6, 0.48, 5.2, P.slab);
}

function pens({ block, beam, pier, chain, put }, span, h, plan, rng) {
  const left = plan.structure === 'pens';
  const start = left ? 0 : span, end = span - start;
  const low = left ? h * 0.53 : 3.6;
  const point = (t, z) => [start + (end - start) * t, h + (low - h) * t, z];
  pier(start, 0, h, 3.7, true);
  // 西端即使倒了椽子，转角柱仍然承着侧廊和挂灯。
  pier(end, 0, left ? low : h, 3.3, true);
  beam(point(-0.04, 0), point(1.06, 0), 3.15, P.woodDark, 'wood', 3.4);
  beam(point(-0.03, 1.45), point(1.06, 1.45), 0.61, P.iron, 'metal');
  // 兽栏的栅条向一侧被掰开，木排撞到柱脚。断口落在梁的低端。
  for (let i = 1; i <= 12; i++) {
    const t = i / 13;
    const [x, y] = point(t, 0);
    if (left) {
      const gap = i > 3 && i < 8;
      const bend = i === 3 ? -2.5 : i === 8 ? 1.9 : 0;
      if (gap && i % 2) continue;
      const drop = gap ? y - 4 - rng() * 5 : 0.5;
      beam([x, y, 0], [x + bend, drop, 0.55], 0.68, P.iron, 'metal');
    } else {
      beam([x, y + 1.3, 1.56], [x, y + 2 + rng() * 4, -6 - rng() * 5], 1.48, P.wood);
    }
    if (rng() < 0.54) {
      const length = 1.1 + rng() * Math.min(7, y * 0.56);
      beam([x, y, 1.84], [x - 0.52, y - length, 1.94], 0.44, P.mossDark, 'cloth');
    }
  }
  if (left) {
    block(span / 2, 1.14, 0, span, 1.65, 2.83, P.woodDark, 'wood');
    beam([0, h * 0.84, 0.6], [span * 0.54, 0.36, 1.2], 1.6);
  } else {
    chain([start, h - 2, 1.9], [span * 0.55, h * 0.45, 1.9]);
  }
  for (let i = 0; i < 13; i++) {
    const [x] = point(0.64 + rng() * 0.36, 0);
    const size = rng() * 1.72 + 0.82;
    const rock = K.cyl({ color: rng() < 0.3 ? P.mossDark : P.rock,
      r: size, rTop: size * 0.7, h: size * 1.42, seg: 5 });
    put(rock, x, size * 0.53, 1.3 + rng() * 1.1);
    K.jitter(rock, rng, { rot: 0.35 });
  }
}

function exhibitBase({ block, beam }, deck, plan, rng) {
  const { x0, x1, z0, z1, rise, steps } = deck;
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  const timber = plan.kind === 'armory';
  const base = block(x, rise * 0.5 - 0.26, z, w - 0.32, rise, d - 0.24, P.rock);
  K.gradeY(base, P.rock, shade(P.stone, -0.51));
  const count = timber ? 9 : 4;
  for (let i = 0; i < count; i++) {
    block(x0 + (i + 0.5) * w / count, rise - 0.17, z, w / count - 0.07, 0.34, d,
      shade(timber ? P.wood : P.slab, rng() * 0.028 - 0.012), timber ? 'wood' : 'stone');
  }
  for (let i = 0; i < steps; i++) {
    const h = rise * (1 - (i + 1) / (steps + 1));
    const b = block(x, h / 2, z1 + 1.45 * (i + 0.5), w * 0.73 + i * 1.2, h, 1.38, P.stone);
    if (i === steps - 1) K.chip(b, { corner: [1, 1, 1], amount: 0.12 });
  }
  // 统一的展品小牌，没有额外剧情文字。台面空出来时还剩一根歪掉的栏绳。
  const lx = x0 + 1.1, rx = x1 - 1.1, front = z1 - 0.36;
  for (const edge of [lx, rx]) {
    block(edge, rise + 1.38, front, 0.26, 2.8, 0.26, P.iron, 'metal');
    block(edge, rise + 2.9, front, 0.51, 0.51, 0.51, P.gold, 'metal');
  }
  const end = plan.condition === 'kept' ? rx : lx + (rx - lx) * 0.46;
  let prev = [lx, rise + 2.48, front];
  for (let i = 1; i <= 8; i++) {
    const f = i / 8;
    const drop = end === rx ? Math.sin(Math.PI * f) * 1.54 : Math.min(2.39, f * 4.8);
    const next = [lx + (end - lx) * f, rise + 2.48 - drop, front + f * (end === rx ? 0 : 0.73)];
    beam(prev, next, 0.15, P.rope, 'cloth');
    prev = next;
  }
  const plaque = block(rx, rise + 1.75, front + 0.3, 2.8, 1.64, 0.24, P.woodDark, 'wood');
  plaque.rotation.z = plan.condition === 'claimed' ? -0.23 : 0;
  block(rx, rise + 1.8, front + 0.47, 2.36, 1.2, 0.13, P.parchment, 'cloth').rotation.copy(plaque.rotation);
}

export function buildFortressStructure(plan, layout) {
  const root = new THREE.Group();
  root.position.y = FLOOR_Y;
  const rng = createRng(plan.seed + ':masonry');
  const { west, east, z, left, height: h } = layout.shell;
  const span = east - west, run = left - z;
  const rear = K.put(new THREE.Group(), west, 0, z);
  const side = K.put(new THREE.Group(), west, 0, left);
  side.rotation.y = Math.PI / 2;
  root.add(rear, side);
  const a = masonry(rear, rng), b = masonry(side, rng);
  let gate = null;
  if (plan.kind === 'cloister') {
    const double = plan.structure === 'arcade';
    arcade(a, span, h, double ? 2 : 1, false);
    arcade(b, run, h, double ? 3 : 2, true);
  } else {
    if (plan.kind === 'armory') arms(a, span, h, plan, rng);
    else if (plan.kind === 'collapse') pens(a, span, h, plan, rng);
    else {
      const grid = new THREE.Group();
      buildKeepGate(a, masonry(grid, rng), span, h, plan.guardian, rng);
      // 只有铁齿与覆甲移动。单一金属合批，不给每根栅条单开绘制。
      gate = mergeStatic(grid);
      gate.name = 'fortress:gate';
      gate.position.set(west, FLOOR_Y, z);
      gate.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    }
    const y = h - (plan.structure === 'loft' ? 4 : 0);
    const wood = plan.kind !== 'keep';
    b.pier(0, 0, y, wood ? 3.8 : 5.1, wood);
    b.block(run * 0.5, y, 0, run + 4, 2.45, 3.4, wood ? P.woodDark : P.rock, wood ? 'wood' : 'stone');
    for (const x of [0, run]) b.beam([x, y - 9, 0], [x === 0 ? 10 : run - 10, y, 0], 2.1);
    if (plan.kind === 'keep') {
      b.chain([0, y - 2.4, 2.8], [run * 0.53, 12, 2.8], 0.69);
      b.chain([run * 0.53, 12, 2.8], [run, y - 4, 2.8], 0.69);
    }
  }
  const kit = masonry(root, rng);
  // 一根从廊架探出的悬臂承着旧灯，灯和布幅的摆轴与这里的挂钩共享坐标。
  const { lamp, banner, railY } = layout.shell;
  const joist = Math.max(railY + (plan.kind === 'cloister' ? 3.6 : 0.9), lamp.y + 1.6);
  kit.block(west, (joist + railY) / 2, lamp.z, 1.1, joist - railY + 1.6, 1.1, P.iron, 'metal');
  kit.block(west + 2.2, joist, lamp.z, 6, 0.88, 1, P.iron, 'metal');
  kit.beam([west, railY - 0.3, lamp.z], [lamp.x - 0.5, joist, lamp.z], 0.47, P.iron, 'metal');
  kit.beam([lamp.x, joist, lamp.z], [lamp.x, lamp.y - 0.64, lamp.z], 0.31, P.iron, 'metal');
  if (banner) {
    kit.block(banner.x, banner.y, z + 1.8, 0.87, 0.95, 4.5, P.iron, 'metal');
    kit.hoop(banner.x, banner.y - 0.46, banner.z, 0.61, 0.17);
  }
  if (layout.exhibit) {
    const { deck } = layout.exhibit;
    const plinth = new THREE.Group();
    if (deck.pivot) {
      const { x, z } = deck.pivot;
      plinth.rotation.y = Math.PI / 2;
      plinth.position.set(x - z, 0, x + z);
    }
    root.add(plinth);
    exhibitBase(masonry(plinth, rng), deck, plan, rng);
  }
  // 墙后的通路保留真实进深，门仍在原本的开口里。
  const { x: exitX, w, h: top } = layout.shell.door;
  const face = BACK_WALL_Z + 1.26;
  const count = Math.ceil(w / 2.5) * 2;
  for (let i = 0; i < count; i++) {
    const x = exitX + w * ((i + 0.5) / count - 0.5);
    const tone = shade(P.woodDark, -0.24 - rng() * 0.34);
    kit.block(x, top / 2 - 0.35, face, w / count - 0.065, top + 0.8, 0.59, tone, 'wood');
  }
  for (const dir of [-1, 1]) {
    const x = exitX + dir * w / 4;
    for (const y of [top * 0.16, top * 0.74]) {
      kit.block(x, y, face + 0.42, w / 2 - 0.39, 1.1, 0.35, P.iron, 'metal');
    }
    kit.hoop(exitX + dir * 1.26, top * 0.41, face + 0.8, 0.65, 0.16, P.gold);
  }
  kit.block(exitX, -0.21, face + 0.4, w + 1.4, 0.78, 3.2, P.stone);
  const wallZ = BACK_WALL_Z + 6.2;
  const end = exitX - w / 2 - 2;
  const length = end - east;
  if (plan.kind === 'cloister') {
    // 半埋在暗墙前的第二道拱列，与左廊成门厅。
    const count = plan.structure === 'choir' ? 2 : 3;
    for (let i = 0; i < count; i++) {
      const x = east + length * i / count;
      kit.pier(x, wallZ, 22, 3.1);
      if (i === count - 1) kit.pier(end, wallZ, 22, 3.1);
      kit.arch(x + 1.1, x + length / count - 1.1, wallZ, 21, 11.4, 2.6);
    }
  } else {
    const ledge = plan.kind === 'collapse' ? 30 : 26.3;
    kit.block(east + length / 2, ledge, wallZ, length + 3, 2.7, 5, P.woodDark, 'wood');
    for (let i = 0; i < 3; i++) {
      const x = east + (length / 3) * (i + 0.26);
      // 横梁有对应的墙托。压进后墙，避免从斜机位看见悬空的斜撑。
      kit.block(x, ledge - 6.5, wallZ - 2.8, 1.76, 13.4, 7.2, P.woodDark, 'wood');
      kit.beam([x, ledge - 7, wallZ], [x + 8, ledge, wallZ], 1.48, P.wood);
      if (plan.kind === 'keep') kit.chain([x, ledge, wallZ + 3], [x + 9, ledge - 8, wallZ + 3]);
      if (plan.kind === 'armory') {
        for (let j = 0; j < 4; j++) kit.block(x + j * 3.14, ledge + 3.5, wallZ, 0.94, 6, 1.2, P.wood, 'wood');
      }
    }
    if (plan.kind === 'armory') {
      kit.block(east + length / 2, ledge + 6.4, wallZ, length + 3, 1.3, 1.72, P.wood, 'wood');
    }
  }
  kit.block(exitX, top + 1.9, BACK_WALL_Z + 1.85, w + 7, 3.8, 4.4, P.stone);
  for (const dir of [-1, 1]) {
    const x = exitX + dir * (w / 2 + 1.9);
    kit.pier(x, BACK_WALL_Z + 1.7, top + 1.8, 3.2);
    kit.beam([x, top - 6, BACK_WALL_Z + 3], [x - dir * 6.5, top + 0.4, BACK_WALL_Z + 3], 2.6, P.rock, 'stone');
  }
  return { root, gate };
}
