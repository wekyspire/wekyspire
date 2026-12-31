// 宫里歇脚的地方也在当班。信沿着铜索送到寄存格。越近内廷，格子越少，候见的空椅越多。
// 机关在玩家身后，箭头和相机仍取配方的原坐标。模型沿用战斗厅的木作、垂幔和信柜。
import * as THREE from 'three';
import { chapterOf, chapterStart } from '../../../core/run/towerLayout.js';
import { K, P, shade, createRng } from '../kit/index.js';
import { FLOOR_Y } from './walls.js';
import { palaceCraft, joint } from './palaceCraft.js';
import { drawers, packet } from './palaceOffice.js';
import { floorBrush, staticFloorMarks } from './floorMarks.js';

export function dressLodge(base, seed) {
  if (!['shop', 'camp', 'campRest'].includes(base.id)
    || !base.towerFloor || chapterOf(base.towerFloor) !== 1) return base;
  const shop = base.id === 'shop';
  const rng = createRng(seed + ':寄存');
  const court = base.towerFloor >= chapterStart(1) + 11;
  const h = (shop ? 28.2 : 25.3) + rng() * 1.25;
  const lamp = { x: -37.4, y: h, z: -56.7, height: shop ? 10.2 : 8.5 };
  const leaks = (shop ? [[-26, -32], [-16, -20], [10, -22], [32, -40]] :
    [[-31, -32], [-17, -27], [1, -38], [24, -31]]).map(([x, z]) =>
    ({ x: x + rng() * 2, z: z + rng() * 4 }));
  const lodge = {
    shop, court, h, lamp, seed, leaks, reflect: shop ? base.anchors.shop : base.anchors.camp,
    wind: 0.71 + rng() * 0.22, sag: rng() + 1.23, tide: rng() * 0.26,
    cloth: court ? 'wine' : rng() > 0.5 ? 'water' : 'bannerBlue',
  };
  return {
    ...base, lodge, lighting: shop ? 'palaceShop' : 'palaceCamp',
    grading: { exposure: 1, tint: [0.95, 0.98, 1.02] },
    fog: { color: 0x303746, near: 125, far: 328 },
    facade: { structureProb: 0, decorProb: { high: 0, mid: 0, low: 0 }, tags: {} },
    wall: { ...base.wall, slits: [] },
    wallSkin: { spalls: 1, holeChance: 0, backHoleChance: 0, biteChance: 0, backBiteChance: 0 },
    scatter: { scale: 1, bands: {}, tags: {} }, clusters: 0, breakers: 0, maintenance: 0,
    ceiling: { chandeliers: 0 }, decals: { count: 0, tags: {} }, fires: [],
    floor: { ...base.floor, patches: 0, mossChance: 0, slabCount: 0 },
  };
}

// 层层向后的候见廊。背板压暗，前檐投影只落在后墙，正面交互点两侧留空。
function colonnade(k, lodge) {
  const { block, beam, pier, diamond, swag } = k;
  const { h, court } = lodge;
  const cloth = P[lodge.cloth];
  block(0, h * 0.5, -74, 142, h + 14, 1, shade(P.wall, -0.54));
  block(0, h + 0.6, -62.6, 126, 1.5, 13.6, P.woodDark, 'wood');
  block(0, h - 0.56, -56.1, 125, 0.82, 0.62, P.copper, 'metal');
  const span = 20;
  for (let x = -60; x <= 60; x += span) {
    const front = x % 40 === 0;
    pier(x, -69, h + 4, 2.55);
    if (front) {
      pier(x, -61.6, h, 1.96, true);
      for (const d of [-1, 1]) beam([x, h - 6, -61.6], [x + d * 7, h, -61.6], 0.78, P.wood, 'wood');
    }
    if (x === 60) break;
    const mid = x + span / 2;
    block(mid, 3.08, -70, span, 6.16, 2.8, P.woodDark, 'wood');
    for (const y of [1.2, 5.1, 6.1, h - 7]) block(mid, y, -68, span, 0.42, 1.2, P.wood, 'wood');
    for (let i = 1; i < 9; i++) {
      const color = i === 4 ? P.copper : P.iron;
      block(x + i * 2.22, (h - 1) / 2, -68, 0.31, h - 13, 0.43, color, 'metal');
    }
    swag(mid, h - 0.93, -61, span, court ? 5.18 : 3.4, cloth);
    diamond(x, h - 1.2, -60.3, 1.56, P.straw);
    if (court && Math.abs(mid) < 36) {
      const drop = block(mid, h - 8, -65.6, 6.47, 13.83, 0.34, cloth, 'cloth');
      K.gradeY(drop, shade(cloth, -0.35), cloth);
      diamond(mid, h - 11.4, -65.32, 1.84, P.straw);
      block(mid, h - 14.33, -65.37, 6.49, 0.22, 0.27, P.copper, 'metal');
    }
  }
}

function waiting(k, rng, lodge) {
  const { block, spindle, diamond, letters } = k;
  for (const x of [-34, -24, 5, 32]) {
    const n = 2 + Math.floor(rng() * (lodge.court ? 7 : 10));
    letters(x, 0, -59.7, n, 3.5);
    letters(x + 2.86, 0, -58.1, 2 + Math.floor(rng() * 4), 2.66);
  }
  if (!lodge.court) {
    for (const x of [-20, 20]) {
      const rack = new THREE.Group();
      k.put(rack, x, 0, -64);
      drawers(palaceCraft(rack, rng), rng, 6, lodge.shop ? 5 : 4, 31, 0, 1.2);
      block(x, 0.66, -64, 32, 1.33, 4.3, P.woodDark, 'wood');
      block(x, lodge.shop ? 16 : 13.2, -64, 32, 0.57, 4.3, P.wood, 'wood');
    }
    return;
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = (6 + i * 8.15) * side;
      const h = 11.42 + (i % 2) * 0.39;
      for (const d of [-1, 1]) {
        spindle(x + d * 2.5, h / 2, -64, 0.39, h, P.wood, 0.31, 'wood');
        spindle(x + d * 2.5, 1.71, -60, 0.38, 3.4, P.woodDark, 0.35, 'wood');
        diamond(x + d * 2.5, h, -64, 0.92);
      }
      block(x, 7.57, -64, 4.76, 6.95, 0.61, P.wine, 'cloth');
      block(x, 3.66, -62, 5.71, 0.8, 5.36, P.wood, 'wood');
      block(x, 4.29, -62, 5.16, 0.56, 4, P.wine, 'cloth');
      diamond(x, 8.33, -63.53, 1.28, P.straw);
      if (i === 2) letters(x, 4.59, -62, 2);
    }
  }
}

const rail = (lodge, u) => lodge.h - 1.8 - 4 * lodge.sag * u * (1 - u);
const xAt = u => 43 - 75 * u;
const Z = -57.9;
function cable(k, moving, lodge, rng) {
  for (let i = 0; i < 16; i++) {
    const p = i / 16, q = (i + 1) / 16;
    k.beam([xAt(p), rail(lodge, p), Z], [xAt(q), rail(lodge, q), Z], 0.18, P.copper, 'metal');
  }
  for (const x of [xAt(0), xAt(1)]) {
    k.block(x, lodge.h - 1, Z - 0.72, 0.89, 2.82, 1.19, P.woodDark, 'wood');
    k.face(x, lodge.h - 1.78, Z, 1.31, 0.5, P.copper);
    k.face(x, lodge.h - 1.78, Z + 0.31, 0.52, 0.41, P.iron);
  }
  // 起点信匣遮住补信口。夹头回到匣内取信，不在半空换件。
  k.block(xAt(0), lodge.h - 3.36, Z + 1.1, 6.2, 6.86, 0.91, P.woodDark, 'wood');
  k.block(xAt(0), lodge.h - 6.5, Z + 1.1, 6.63, 0.4, 1.15, P.copper, 'metal');
  k.diamond(xAt(0), lodge.h - 3.84, Z + 1.63, 1.95, P.straw);
  // 末端柜口。黄铜挡片比信稍宽，落下的信在槽内消失。
  const lip = lodge.h - 9.5;
  k.block(-32, lip * 0.5, Z, 7.4, lip, 3.07, P.woodDark, 'wood');
  k.block(-32, lip - 2.5, Z + 1.73, 5.77, 2.7, 0.61, P.wood, 'wood');
  k.diamond(-32, lip - 2.44, Z + 2.11, 1.06, P.gold);
  k.block(-32, lip, Z + 1.45, 7.86, 0.52, 0.5, P.copper, 'metal');
  const hook = joint(moving, 'runner', rng, 0, 0, Z, j => {
    j.face(0, 0, 0.21, 0.69, 0.45, P.copper);
    j.face(0, 0, 0.48, 0.27, 0.18, P.gold);
    for (const d of [-1, 1]) j.beam([0, 0, 0.11], [1.3 * d, -1.45, 0.11], 0.17, P.iron, 'metal');
    j.block(0, -1.45, 0.1, 3.32, 0.33, 0.61, P.gold, 'metal');
  });
  const letter = joint(hook, 'packet', rng, 0, -1.55, 0.15, packet);
  return { hook, letter };
}

export function buildLodge(lodge) {
  const root = new THREE.Group(), moving = new THREE.Group();
  const rng = createRng(lodge.seed + ':值房');
  root.position.y = moving.position.y = FLOOR_Y;
  const k = palaceCraft(root, rng);
  colonnade(k, lodge);
  waiting(k, rng, lodge);
  const parts = cable(k, moving, lodge, rng);
  return { root, moving, parts };
}

export function lodgeMotion(lodge, { hook, letter }) {
  const { smoothstep } = THREE.MathUtils;
  let time = lodge.tide * 12;
  let recoil = Infinity, pan;
  function stamp(at) {
    recoil = 0;
    pan = at.x / 51;
  }
  function update(dt, wind, sound) {
    const prev = time;
    if (recoil === 0 && dt > 0) sound?.('catch', { pan, volume: 0.87, rate: 1.17 });
    recoil += dt;
    const kick = recoil < 1.67 ? Math.sin(recoil * 14.86) * Math.exp(-recoil * 3.12) : 0;
    time = (time + dt) % 12;
    const u = smoothstep(time, 1, 6.1) - smoothstep(time, 7.6, 11.7);
    const fall = smoothstep(time, 6.36, 6.82);
    hook.position.set(xAt(u), rail(lodge, u), Z);
    hook.rotation.z = 0.31 * kick + 0.14 * wind + Math.cos(time * 4.2) * 0.027
      + 0.14 * Math.sin(time * 1.17) * Math.sin(u * Math.PI);
    letter.visible = time < 6.82;
    letter.scale.y = smoothstep(time, 0, 0.58);
    letter.position.y = -1.55 - 7.2 * fall * fall;
    letter.rotation.z = -0.53 * kick + 0.15 * wind + Math.sin(time * 3.08) * 0.042;
    if (prev < 6.73 && time >= 6.73) sound?.('catch', { volume: 0.43, rate: 0.8, pan: -0.38 });
  }
  return { update, stamp };
}

// 深浅两道铜线留出取件通道。灰和脚印仍按真实机器落点布置。
export function lodgeMarks(recipe, placements) {
  const pen = floorBrush(), { dab, line } = pen;
  const { shop, seed } = recipe.lodge;
  const rng = createRng(seed + ':磨痕');
  for (const p of placements) {
    if (p.onWall || p.floating || p.hosted || p.height < 0.55 || p.y > FLOOR_Y + 0.4) continue;
    dab(p.x, p.z, p.fx * 1.54 + 1.31, p.fz * 1.5 + 0.95, P.night, 0.83);
  }
  const threshold = shop ? -35 : -37;
  for (const z of [threshold, threshold - 1.3]) {
    line(-64, z, 64, z, 0.66, P.night, 0.72);
    line(-64, z, 64, z, 0.17, P.copper, 0.5);
    for (let x = -43; x < 45; x += 5.4) dab(x, z, 0.37, 0.41, P.straw, 0.53, 0.23, 4);
  }
  const fire = recipe.anchors.camp;
  if (fire) {
    dab(fire.x, fire.z, 9.9, 8.42, P.night, 0.69);
    for (let i = 0; i < 45; i++) {
      const a = rng() * 6.28, r = 3.6 + 4.42 * rng();
      dab(fire.x + Math.cos(a) * r, fire.z + Math.sin(a) * r,
        0.11 + rng() * 0.29, 0.23, i % 4 ? P.night : P.sack, 0.57, 0.11, 4);
    }
  }
  return staticFloorMarks(pen, 'palace:threshold');
}
