// 第一章歇脚处。仍用要塞的石地和木榫。篷子靠后墙支，风从门底钻，只有火盆周围是干燥的。
// 所有陈设在既有机器和演员走廊以外。批成静物，磨痕只用一层地面墨迹。
import * as THREE from 'three';
import { chapterOf } from '../../../core/run/towerLayout.js';
import { createRng, K, P, shade } from '../kit/index.js';
import { masonry } from './masonry.js';
import { floorBrush, staticFloorMarks } from './floorMarks.js';
import { FLOOR_Y } from './walls.js';

export function dressShelter(base, seed) {
  const shop = base.id === 'shop';
  if (!(shop || base.id === 'camp' || base.id === 'campRest')
    || !base.towerFloor || chapterOf(base.towerFloor) !== 0) return base;
  const rng = createRng(seed + ':冬营');
  const x0 = shop ? -34 : -37, x1 = shop ? 34 : 4 + Math.floor(5 * rng());
  const h = shop ? 24 : 19 + rng() * 3, z = shop ? -57 : -59;
  const lamp = { x: x0 + 6, y: h - 0.43, z: z + 1.3, height: shop ? 9.6 : 8.8 };
  const shelter = { shop, x0, x1, h, z, lamp, seed };
  return {
    ...base, shelter,
    grading: { exposure: 1, tint: [0.95, 0.97, 1.01] },
    fog: { color: 0x303b48, near: 126, far: 337 },
    facade: { ...base.facade, structureProb: 0.16, decorProb: { high: 0.16, mid: 0.1, low: 0.04 } },
    lighting: shop ? 'shop' : 'winterCamp',
    clusters: 1, breakers: 0,
    fires: shop ? base.fires.slice(0, 1) : [],
    dim: shop ? 0.76 : 1,
  };
}

// 一条弧线分成数块布料。脊线松弛、布角撕裂、补线随结点一起变动，不用贴片遮住缝。
function canvas(kit, roof, rng) {
  const { x0, x1, h, z, shop } = roof;
  const panels = shop ? 18 : 9;
  const sag = shop ? 1.3 : 1.7 + rng() * 1.5;
  const dy = shop ? 0 : rng() * 3.8 - 2;
  const cloth = shop ? 0x683737 : [0x465362, 0x665044, 0x4b504c][Math.floor(rng() * 3)];
  const { beam, put } = kit;
  const corner = i => {
    const u = i / panels;
    return [x0 + u * (x1 - x0), h + (u - 0.5) * dy - 4 * u * (1 - u) * sag, z];
  };
  function patch(a, b, c, d, color) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(c === d ? [...a, ...b, ...c] : [...a, ...b, ...c, ...c, ...b, ...d], 3));
    geo.computeVertexNormals();
    put(new THREE.Mesh(K.paint(geo, color), K.materialOf('cloth')), 0, 0, 0);
  }
  for (let i = 0; i < panels; i++) {
    const a = corner(i), b = corner(i + 1);
    const c = [a[0], h + 5.7, -75], d = [b[0], h + 5.7, -75];
    const tone = shop && i % 2 === 0 ? 0x877862 : shade(cloth, (rng() - 0.52) * 0.12);
    patch(a, b, c, d, tone);
    beam(a, b, 0.22, P.rope, 'cloth');
    beam(a, c, 0.11, P.rope, 'cloth');
    const drop = shop ? 1.7 : 0.71 + rng() * 2.4;
    const l = [a[0] + 0.1, a[1] - drop, z + 0.18], r = [b[0] - 0.07, b[1] - drop + (shop ? 0 : rng()), z + 0.09];
    const tip = [(l[0] + r[0]) / 2, l[1] - (shop ? 0.89 : rng() * 1.41), z + 0.24];
    patch(a, b, l, r, tone);
    patch(l, r, tip, tip, tone);
    beam(l, tip, 0.13, P.rope, 'cloth');
    beam(r, tip, 0.13, P.rope, 'cloth');
  }
  if (shop) return;
  // 防风布披在靠墙那侧，透出空铺的轮廓。布边上最后一处补丁用了异色线。
  for (let i = 0; i < 4; i++) {
    const a = corner(i), b = corner(i + 1);
    const c = [a[0] - 3 + i * 2, 2.2 + rng() * 0.85, z - 5];
    const d = [c[0] + (x1 - x0) / panels + 2, c[1] + 0.5, c[2] - 0.15];
    patch(a, b, c, d, shade(cloth, -0.13 - i * 0.05));
    beam(b, d, 0.17, P.rope, 'cloth');
    for (let k = 0; k < 4; k++) {
      const t = 0.18 + k * 0.04;
      const x = b[0] * (1 - t) + d[0] * t, y = b[1] * (1 - t) + d[1] * t;
      beam([x - 0.23, y, z - 5 * t + 0.16], [x + 0.25, y + 0.24, z - 5 * t + 0.16], 0.14, P.bone, 'cloth');
    }
  }
}

export function buildShelter(roof) {
  const root = new THREE.Group(), rng = createRng(roof.seed + ':帆布');
  root.position.y = FLOOR_Y;
  const kit = masonry(root, rng);
  const { pier, beam, block } = kit;
  const { x0, x1, h, z, shop } = roof;
  for (const x of [x0, x1]) {
    const side = x === x0 ? 1 : -1;
    pier(x, z, h + 2.5, 1.72, true);
    beam([x, h, z], [x, h + 6.3, -76], 1.07);
    beam([x, h - 5.6, z], [x, h + 3.1, z - 8.6], 0.95);
    beam([x, h, z], [x - 6.2 * side, 0.94, z + 7.1], 0.14, P.rope, 'cloth');
    block(x - 6.2 * side, 0.89, z + 7.1, 0.52, 1.8, 0.52, P.woodDark, 'wood').rotation.z = 0.23 * side;
  }
  beam([x0 - 3, h + 6, -75], [x1 + 3, h + 6, -75], 1.5);
  canvas(kit, roof, rng);

  // 门板下积了一道薄雪。透出的冷光只贴地，不开窗。
  for (const side of [-1, 1]) {
    pier(30 + 7.61 * side, -77.31, 22.8, 1.9);
    for (let i = 0; i < 4; i++) {
      const x = 30 + side * (0.85 + i * 1.63);
      const plank = block(x, 11.5, -79.85, 1.58, 21.67 - rng() * 0.45, 1.31, 0x392f30, 'wood');
      K.gradeY(plank, 0x201e22, 0x484044);
    }
    for (const y of [5.3, 16.7]) block(30 + side * 3.42, y, -78.94, 6.28, 0.81, 0.36, P.iron, 'metal');
    kit.hoop(30 + side * 1.12, 9, -78.48, 0.65, 0.14);
  }
  block(30, 22.4, -77.2, 19, 2, 3.4, P.rock);
  block(30, 0.33, -79.43, 12.97, 0.55, 0.37, 0x697683, 'unlit');
  if (!shop) {
    for (let i = 0; i < 9; i++) {
      const board = block(-30 + i * 3.53, 0.19, -62, 3.39, 0.36, 14 + rng() * 0.61, P.woodDark, 'wood');
      K.chip(board, { corner: [1, 1, 1], amount: 0.09 });
    }
  }
  return root;
}

export function shelterMarks(recipe, placements) {
  const { seed, shop } = recipe.shelter;
  const pen = floorBrush(), { dab, line } = pen;
  const rng = createRng(seed + ':霜脚');
  for (const p of placements) {
    if (p.onWall || p.floating || p.hosted || p.height < 0.55 || p.y > FLOOR_Y + 0.4) continue;
    dab(p.x, p.z, p.fx * 1.57 + 1.7, p.fz * 1.5 + 1, 0x090b15, 0.82);
  }
  const entry = recipe.anchors.camp;
  if (entry) {
    dab(entry.x, entry.z, 10, 8.1, 0x160f0b, 0.72);
    for (let i = 0; i < 65; i++) {
      const a = rng() * 6.28, r = 2.6 + rng() * 4.4;
      const x = entry.x + Math.cos(a) * r, z = entry.z + Math.sin(a) * r;
      line(x, z, x + rng() * 0.55, z + rng() * 0.4 - 0.2, 0.06 + rng() * 0.18,
        i % 5 ? 0x190f0d : 0xb39a76, 0.44, 0.01);
    }
  }
  if (recipe.anchors.training) {
    for (let i = 0; i < 30; i++) {
      const x = 5 + rng() * 10, z = -47 + rng() * 7;
      line(x, z, x + rng() * 2.48, z + 0.2 - rng() * 0.58, 0.09 + rng() * 0.21, 0x94755a, 0.31, 0);
    }
  }
  // 从门口到火边的湿脚印，越走越淡。上游的风把一层薄霜抹向门内。
  dab(30, -78.2, 12, 17, 0x637786, 0.39);
  for (let i = 0; i < 72; i++) {
    const x = 21 + rng() * 17, z = -79 + rng() ** 2 * 9;
    line(x, z, x - rng() * 2.1, z + rng() * 2.8, 0.29 + rng() * 1.8, 0x83909a, rng() * 0.24, 0.05);
  }
  for (let i = 0; i < 16; i++) {
    const t = i / 16, side = i % 2 ? -1 : 1;
    const x = 31 - (shop ? 23 : 36) * t + side * 0.62, z = -76 + 45 * t + side * 0.56;
    const ink = i < 4 ? 0x141b23 : 0x77828c;
    const a = (1 - t) * 0.26;
    line(x, z, x + 0.58, z - 0.86, 0.87, ink, a, 0.64);
    line(x + 0.74, z - 1.12, x + 1.1, z - 1.54, 0.62, ink, a);
  }
  return staticFloorMarks(pen, 'shelter:wear');
}
