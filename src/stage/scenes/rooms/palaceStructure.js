// 南孚宫的二层回廊与当班高台。高台坐标统一以最后一级台阶为地平。
import * as THREE from 'three';
import { K, P, shade, createRng } from '../kit/index.js';
import { FLOOR_Y, FLOOR_X0, BACK_WALL_Z } from './walls.js';
import { palaceCraft } from './palaceCraft.js';
import { buildOffice } from './palaceOffice.js';
import { candlelight } from './palaceWicks.js';
import { buildWorks } from './palaceWorks.js';
import { buildCourt } from './palaceCourt.js';
import { furnishAisle } from './palaceAisle.js';

function arcade(k, shell, plan, x0, x1) {
  const { block, pier, beam, diamond, arch, spindle } = k;
  const h = shell.spring, n = Math.round((x1 - x0) / shell.span), span = (x1 - x0) / n;
  const mid = (x1 + x0) / 2;
  block(mid, 12.4, -2.74, x1 - x0, 24.8, 1.74, shade(P.wall, -0.46));
  block(mid, h + 2.9, 0, x1 - x0 + 3.66, 3.7, 5.21, P.stone);
  block(mid, h + 1.19, 2.51, x1 - x0 + 4.32, 0.57, 0.55, P.copper, 'metal');
  block(mid, 2.56, -0.91, x1 - x0, 5.12, 2.11, P.woodDark, 'wood');
  for (let i = 0; i <= n; ++i) {
    const x = x0 + i * span;
    pier(x, 0, h + 1.49, 2.95);
    for (const y of [6, h - 3]) block(x, y, 0, 3.77, 0.46, 3.87, P.copper, 'metal');
    if (i === n) break;
    const center = x + span / 2;
    if (plan.wing === 2) {
      arch(x + 1.42, x + span - 1.42, -0.19, h - 8.12, 7.95, 1.61);
    } else {
      for (const d of [-1, 1]) beam([center + d * (span / 2 - 0.9), h - 6, 0.64],
        [center + 1.42 * d, h - 0.58, 0.64], 1.92, P.stone, 'stone');
      block(center, h, 0.57, span - 1.5, 2.1, 2.49, P.slab);
    }
    diamond(center, h - 0.43, 1.84, 1.04, P.straw);
    if (plan.wing === 1) {
      // 电线沿廊顶逐档下垂，配重绳从滑轮穿进暗处。只收在背墙带内。
      for (let row = 0; row < 2; row++) {
        const pitch = (plan.structure === 'conductor' ? 5.37 : 3.46) + 1.3 * row;
        const point = j => [x + span * j / 9, h - 1.8 - 0.62 * row - pitch * Math.sin(j * Math.PI / 9), 1.3 - 0.57 * row];
        for (let j = 0; j < 9; j++) beam(point(j), point(j + 1), row ? 0.26 : 0.51, row ? P.copper : P.iron, 'metal');
      }
      if (shell.side === 'counterweight' || i % 2 === 1) {
        k.hoop(x + 3.13, h - 4.76, 1.48, 1.74, 0.35, P.copper);
        const low = 13 + 3.2 * (i % 3);
        beam([x + 4.97, h - 4.71, 1.51], [x + 4.97, low, 1.51], 0.31, P.iron, 'metal');
        spindle(x + 4.97, low, 1.51, 1, 3.4, P.copper, 0.68);
      }
      // 岗亭窄廊的栏柱与上沿。
      for (let j = 1; j < 7; j++) spindle(x + j * span / 7, 8.15, 0.26, 0.27, 6.3, P.iron);
      block(center, 11.22, 0.18, span, 0.72, 1.3, P.wood, 'wood');
    } else {
      if (plan.wing === 0) {
        // 黄铜收件栅：中间一格的送信口永远卡在半高。
        const stop = shell.side === 'grille' || i % 2 ? 6 : 11;
        block(center, 5.6, 0.65, span, 1.05, 2.2, P.wood, 'wood');
        block(center, stop + 0.28, 1.04, span - 2.44, 0.74, 0.71, P.copper, 'metal');
        for (let j = 0; j < 6; j++) {
          const u = center + (j - 2.5) * (span - 4.3) / 6;
          const top = h - 1 - Math.abs(j - 2.5) * 1.37;
          block(u, (top + stop) * 0.5, 1.1, 0.29, top - stop, 0.42, P.iron, 'metal');
        }
        block(center, h - 9.12, 1.34, span - 2.64, 0.28, 0.42, P.straw, 'metal');
        block(center, 2.48, 0.29, span - 4.26, 3.56, 0.42, P.wood, 'wood');
        continue;
      }
      if (shell.side === 'balcony' || i % 2 === 0)
        k.swag(center, h + 0.64, 1.34, span, 5.12, P[plan.file], 0.92);
      const width = span * 0.34;
      const cloth = block(center, h - 10.62, -1.53, width, 18.34, 0.32, P[plan.file], 'cloth');
      K.gradeY(cloth, shade(P[plan.file], -0.14), shade(P[plan.file], -0.62));
      diamond(center, h - 12.77, -1.22, 1.86, P.straw);
      block(center, h - 18.95, -1.21, width, 0.37, 0.27, P.copper, 'metal');
    }
  }
}

function corridor(root, shell, plan, rng) {
  const { door, lamp } = shell;
  const rear = new THREE.Group(), west = new THREE.Group();
  rear.position.z = BACK_WALL_Z + 6.2;
  west.position.x = FLOOR_X0 + 6.67;
  west.rotation.y = Math.PI / 2;
  root.add(rear, west);
  const k = palaceCraft(rear, rng);
  const { block, hoop } = k;
  arcade(k, shell, plan, -79, door.x - 10);
  arcade(k, shell, plan, door.x + 10, 79);
  arcade(palaceCraft(west, rng), shell, plan, -11, 71);
  const x = door.x;
  block(x, 12.5, -5.32, 14.71, 25, 1.4, P.night, 'wood');
  for (const d of [-1, 1]) {
    const u = x + d * 3.59;
    block(u, 12.4, -4.18, 6.98, 24.8, 0.92, shade(P.woodDark, -0.15), 'wood');
    for (const h of [6.32, 18.47]) {
      block(u, h, -3.62, 5.55, 10.01, 0.28, P.wood, 'wood');
      block(u, h, -3.43, 4.65, 8.9, 0.27, P.woodDark, 'wood');
    }
    hoop(x + d * 1.4, 11.57, -2.67, 0.82, 0.19, P.gold);
  }
  block(x, 26.58, -2.32, 18, 3.55, 6.83, P.slab);
  k.diamond(x, 26.72, 1.23, 1.87, P.gold);
  // 画外光从近侧掠过。雨铃、宫灯的吊臂一直伸进承重柱里。
  const side = palaceCraft(root, rng);
  for (const [y, z, tip] of [[lamp.y, lamp.z, lamp.x], [27, 4, -75.6]]) {
    side.block((tip + FLOOR_X0) / 2, y, z, tip - FLOOR_X0 + 1.45, 0.84, 0.89, P.iron, 'metal');
    side.beam([FLOOR_X0, y - 7.13, z], [tip - 1.1, y, z], 0.64, P.copper, 'metal');
    side.hoop(tip, y - 0.39, z, 0.64, 0.17, P.gold);
  }
}

function stage(k, plan, height) {
  const { block, beam, spindle, swag, diamond } = k;
  const court = plan.wing === 2;
  const stone = shade(P.stone, 0.032);
  for (let i = 0; i < 3; i++) {
    const w = 32 - i * 1.18, y = (i + 1) * height / 3;
    block(0, -height + y / 2, 0, w, y, 19 - i * 2.05, stone);
    block(0, -height + y - 0.18, 9.49 - i * 1.025, w, 0.18, 0.13, P.straw, 'metal');
  }
  if (plan.wing !== 1) {
    const back = block(0, 13.67, -6.03, 27.7, 27.4, 1.51, P.woodDark, 'wood');
    K.gradeY(back, shade(P.woodDark, -0.28), P.night);
  } else {
    // 工坊是敞背铜架。加固桁条只围在两侧，柱心能看见后方巡道。
    for (const d of [-1, 1]) {
      beam([d * 13.5, 2, -5.5], [d * 1.64, 26.59, -5.5], 0.77, P.copper, 'metal');
      block(d * 12.6, 3.5, -3.65, 3.9, 6.78, 4.12, P.iron, 'metal');
      block(d * 12.6, 6.79, -3.65, 4.05, 0.72, 4.31, P.copper, 'metal');
    }
  }
  const main = court ? (plan.structure === 'verdict' ? P.bannerBlue : P.wine) : P[plan.file];
  for (const d of [-1, 1]) {
    const x = d * 13.5;
    spindle(x, 13.86, -4.28, 1.26, 27.72, stone, 0.91, 'stone');
    for (const h of [1.11, 24.69]) {
      spindle(x, h, -4.28, 1.95, 2.32, P.stone, 1.56, 'stone');
      spindle(x, h + 1.22, -4.28, 1.63, 0.48, P.gold);
    }
    if (court) {
      for (let i = 0; i < 4; i++) {
        const panel = block(x - d * i * 1.43, 14.82, -3.42, 1.73, 25, 1.04, main, 'cloth');
        panel.rotation.y = (i % 2 ? 0.39 : -0.39);
        panel.rotation.z = d * 0.078;
        K.gradeY(panel, shade(main, 0.05), shade(main, -0.58));
      }
    } else {
      beam([x, 20, -3.65], [d * 6.56, 27, -3.65], 1.36, P.wood, 'wood');
    }
  }
  if (plan.wing === 1) {
    for (const d of [-1, 1]) beam([d * 14.43, 25.77, -4.77], [0, 31.7, -4.77], 2.78, P.iron, 'metal', 3.84);
    block(0, 25.99, -4.76, 30.48, 1.31, 2.54, P.copper, 'metal');
    k.hoop(0, 29.12, -2.63, 2.23, 0.53, P.straw);
  } else {
    block(0, 27.47, -4.76, 30.48, 2.45, 5.16, P.wood, 'wood');
    block(0, 28.69, -4.76, 31.29, 0.69, 5.83, P.straw, 'metal');
  }
  if (court || plan.structure === 'post') {
    for (const d of [-1, 1]) swag(d * 7.05, 27.53, -0.42, 14.11, 3.88, main);
    diamond(0, 27.48, 0.23, 2.13, P.gold);
  }
}

export function buildPalaceStructure(plan, layout) {
  const { deck, shell, station } = layout;
  const root = new THREE.Group(), moving = new THREE.Group();
  root.name = 'palace:gallery';
  root.position.y = FLOOR_Y;
  const rng = createRng(plan.seed + ':gallery');
  corridor(root, shell, plan, rng);
  const tier = new THREE.Group();
  tier.position.set(deck.x, shell.high, deck.z);
  tier.rotation.y = deck.ry;
  root.add(tier);
  moving.name = 'palace:works';
  moving.position.copy(tier.position);
  moving.position.y += FLOOR_Y;
  moving.rotation.copy(tier.rotation);
  const wicks = [];
  const kit = palaceCraft(tier, rng, wicks);
  stage(kit, plan, shell.high);
  const build = plan.wing === 0 ? buildOffice :
    plan.wing === 1 || ['belfry', 'verdict'].includes(plan.structure) ? buildWorks : buildCourt;
  const parts = build(kit, moving, plan, createRng(plan.seed + ':desk'));
  if (wicks.length) parts.flicker = candlelight(moving, wicks);
  for (const p of station) {
    const desk = K.put(new THREE.Group(), p.x, 0, p.z);
    desk.rotation.y = p.ry;
    root.add(desk);
    furnishAisle(palaceCraft(desk, rng), p.id, rng);
  }
  return { root, moving, parts };
}
