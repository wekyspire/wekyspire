// 南孚宫的旧钟、接闪器与确认使的双盘。两位确认使各占一盘，共用中间一根秤杆。
import { K, P, shade } from '../kit/index.js';
import { inkStrokes } from '../../fx/inkGeometry.js';
import { joint } from './palaceCraft.js';

const TAU = 2 * Math.PI;
function dial(k, x, y, z, r, court = false) {
  k.face(x, y, z, r, 1.64, P.copper, 'metal', 24);
  k.face(x, y, z + 0.86, r * 0.94, 0.22, court ? P.wine : P.bannerBlue, 'cloth', 24);
  k.face(x, y, z + 1, r * 0.67, 0.19, P.woodDark, 'wood', 24);
  for (let i = 0; i < 24; ++i) {
    const a = i * TAU / 24;
    const t = r * 0.81, h = (i % 2 === 0 ? 0.22 : 0.09) * r;
    k.block(x + Math.sin(a) * t, y + Math.cos(a) * t, z + 1.09, h * 0.32, h, 0.28,
      i % 6 ? P.parchment : P.bread, i % 6 ? 'metal' : 'unlit').rotation.z = -a;
  }
  k.hoop(x, y, z + 1.23, r * 0.46, 0.22, P.gold);
}

function bell(k, x, y, z, r) {
  const body = K.lathe({ family: 'metal', color: P.copper, seg: 12,
    profile: [[1, 0], [1, 0.11], [0.86, 0.19], [0.62, 0.9], [0.59, 1.2], [0.37, 1.49], [0.02, 1.59]] });
  body.scale.setScalar(r);
  k.put(K.gradeY(body, P.straw, P.copper), x, y, z);
  k.spindle(x, y, z, r * 1.06, 0.18 * r, P.gold);
  k.spindle(x, y - 0.16 * r, z, 0.22 * r, 0.45 * r, P.straw, r * 0.15);
  k.hoop(x, y + 1.61 * r, z, 0.22 * r, 0.07 * r);
}

function clock(k, moving, rng, court) {
  const r = court ? 9.2 : 7.23, y = court ? 17.28 : 18.41;
  dial(k, 0, y, -3.2, r, court);
  const head = joint(moving, 'hand', rng, 0, y, -1.12, t => {
    t.block(0, r * 0.29, 0, 0.52, r * 1.23, 0.49, P.parchment, 'metal');
    t.diamond(0, r * 0.67, 0, 1.32, P.gold);
    t.face(0, 0, 0.34, 1, 0.73, P.straw);
  });
  const pendulum = joint(moving, 'pendulum', rng, 0, y, -3.93, t => {
    t.block(0, -7.2, 0, 0.53, 14.4, 0.67, P.gold, 'metal');
    t.face(0, -14, 0, 2.78, 0.98, P.copper);
    t.face(0, -14, 0.53, 2.21, 0.27, P.gold);
  });
  const parts = { head, pendulum };
  if (!court) parts.chimes = [];
  for (const d of [-1, 1]) {
    const x = d * 10.22;
    k.block(x, 11.46, -2.2, 0.92, 22.92, 1, P.woodDark, 'wood');
    if (!court) {
      const lift = d === -1 ? 4 : 0;
      k.block(x, 21.85, -0.94, 1.5, 1.62, 3.37, P.wood, 'wood');
      parts.chimes.push(joint(moving, d < 0 ? 'high' : 'low', rng, x, 21.85, 0, t => {
        t.beam([0, 0, 0], [0, -10.7 + lift, 0], 0.24, P.iron, 'metal');
        bell(t, 0, -15.35 + lift, 0, 2.85);
      }));
    } else {
      // 七支长短烛沿每侧烛阶升高，给钟楼留出一圈暗处。
      for (let i = 0; i < 7; i++) {
        const h = 2 + i * 0.94, px = d * (5 + i * 1.23);
        k.block(px, h / 2, 2, 1.26, h, 4.9, shade(P.stone, i * 0.012));
        k.candle(px, h, 3.6, 1.46 + rng() * 3.45);
        if (i % 2 === 0) k.candle(px, h, 0.53, 3.36);
      }
    }
  }
  if (court) {
    // 吊钟由顶梁两根短链承托，不让横撑穿过钟针。
    for (const d of [-1, 1]) k.beam([0, 19.68, 2.85], [6.2 * d, 27.14, -1.7], 0.43, P.iron, 'metal');
    parts.bell = joint(moving, 'bell', rng, 0, 19.68, 2.85, t => {
      t.block(0, -3.3, 0, 0.48, 6.6, 0.48, P.iron, 'metal');
      bell(t, 0, -13.74, 0, 4.47);
    });
  }
  return parts;
}

function conductor(k, moving, rng) {
  // 铁线从上面的绞盘引到三只瓷瓶。中间的隔离刀只差一点就能合闸。
  const peaks = [];
  for (let i = -1; i <= 1; i++) {
    const x = i * 8.6, y = i === 0 ? 24.7 : 16 + rng() * 4;
    k.spindle(x, 2, 0, 3.65, 4, P.iron, 3.07);
    k.spindle(x, y / 2, 0, 0.89, y, P.copper);
    for (let j = 0; j < 6; j++)
      k.spindle(x, 5.28 + j * 1.42, 0, 2.16, 1.09, j % 2 ? P.bone : P.boneDark, 1.49, 'stone');
    k.spindle(x, y - 3.6, 0, 1.19, 3.47, P.gold, 2.04);
    k.spindle(x, y - 1.1, 0, 0.9, 2.26, P.silver, 0);
    peaks.push([x, y, 0]);
    k.hoop(x, y - 1.77, 0, 2.21, 0.36, P.copper);
    k.beam([x, y - 1.88, -1], [x, 26.44, -6.1], 0.67, P.iron, 'metal');
  }
  k.block(0, 26.1, -5.94, 25.5, 1.5, 2.2, P.iron, 'metal');
  const blade = joint(moving, 'blade', rng, -4.65, 4.46, 4.6, t => {
    t.block(4.73, 0, 0, 10.11, 0.72, 0.83, P.gold, 'metal');
    t.face(8.53, 0, 0, 0.99, 1.42, P.copper);
  });
  for (const d of [-1, 1]) k.block(d * 4.68, 2.16, 4.6, 1.63, 4.57, 2.33, P.iron, 'metal');
  const lines = inkStrokes();
  for (const tip of [peaks[0], peaks[2]]) {
    const points = [];
    for (let i = 0; i <= 8; i++) {
      const u = i / 8;
      const j = i === 0 || i === 8 ? 0 : (rng() - 0.5) * 2.28;
      points.push([tip[0] * u + j, peaks[1][1] * (1 - u) + tip[1] * u + Math.sin(u * 3.14) * 2 + j * 0.69]);
    }
    lines.stroke(points, 0.37, P.bone, 0.57);
    lines.star(tip[0], tip[1], 1.31, P.glowCyan);
  }
  const arc = lines.mesh({ glow: true, opacity: 0 });
  arc.name = 'palace:spark';
  moving.add(arc);
  return { blade, arc };
}

function verdict(k, moving, rng) {
  for (const d of [-1, 1]) {
    const x = d * 6.25;
    const tone = d < 0 ? P.silver : P.potionRed;
    k.spindle(x, 6.61, -3.18, 1.79, 13.2, P.iron, 1.25);
    k.spindle(x, 1.37, -3.18, 3.66, 2.74, P.stone, 2.25, 'stone');
    dial(k, x, 16.31, -2.7, 5.83, d > 0);
    k.hoop(x, 16.31, -0.91, 2.76, 0.47, tone);
    k.face(x, 16.31, -0.99, 1.29, 0.62, tone);
    for (const j of [-1, 1]) k.beam([x, 16.31 + 4.2 * j, -1.04],
      [x, 16.31 + 9.13 * j, -1.12], 0.55, P.gold, 'metal');
  }
  k.diamond(0, 16.31, -0.21, 2.87);
  k.spindle(0, 8, 0, 0.93, 16, P.copper);
  k.face(0, 8, 2.88, 1.3, 6.42, P.gold);
  return { scale: joint(moving, 'balance', rng, 0, 8, 4.59, t => {
    t.block(0, 0, 0, 21.45, 0.67, 0.88, P.gold, 'metal');
    for (const d of [-1, 1]) {
      const x = d * 9.05;
      t.block(x, 1.68, 0, 0.44, 3.37, 0.58, P.gold, 'metal');
      t.spindle(x, 3.58, 0, 1.37, 1.75, P.copper, 3);
      t.spindle(x, 4.54, 0, 2.79, 0.24, d < 0 ? P.glowCyan : P.potionRed, 2.53, 'unlit');
    }
    t.diamond(0, 0, 0.73, 1.56, P.parchment);
  }) };
}

export function buildWorks(k, moving, plan, rng) {
  if (plan.structure === 'conductor') return conductor(k, moving, rng);
  if (plan.structure === 'verdict') return verdict(k, moving, rng);
  return clock(k, moving, rng, plan.structure === 'belfry');
}
