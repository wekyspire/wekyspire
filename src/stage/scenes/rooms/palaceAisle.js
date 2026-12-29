// 留在侧廊里的东西。取行李时不用随机怪物，取开场那批过门的人。
import { K, P, shade } from '../kit/index.js';

export function furnishAisle(k, id, rng) {
  const { block, beam, spindle, hoop, face, diamond, letters, put, candle } = k;
  if (id === 'queue') {
    for (const x of [-6.5, 0, 6.5]) {
      spindle(x, 0.49, 0, 1.21, 0.98, P.copper, 0.76);
      spindle(x, 3.11, 0, 0.35, 5.3, P.straw, 0.26);
      put(K.sphereLo({ r: 0.86, color: P.gold, family: 'metal' }), x, 6.03, 0);
    }
    for (const d of [-1, 1]) {
      const pt = i => [d * 6.5 * i / 8, 5.3 - Math.sin(Math.PI * i / 8) * 1.94, 0];
      for (let i = 0; i < 8; i++) beam(pt(i), pt(i + 1), 0.48, P.potionRed, 'cloth');
    }
    return;
  }
  if (id === 'pipe') {
    for (const x of [-5, 5]) block(x, 1.71, 0, 1.47, 3.42, 4.72, P.iron, 'metal');
    for (let i = 0; i < 3; i++) {
      const z = i ? (i === 1 ? 1.61 : -1.61) : 0;
      const y = i ? 3.56 : 5.89;
      const color = i === 1 ? P.copper : P.iron;
      spindle(0, y, z, 1.17, 14.87, color).rotation.z = Math.PI / 2;
      for (const x of [-4.88, 4.88]) spindle(x, y, z, 1.42, 0.49, P.gold).rotation.z = Math.PI / 2;
    }
    return;
  }
  if (id === 'bench' || id === 'cart') {
    const cart = id === 'cart';
    for (const x of [-5.35, 5.35]) {
      if (cart) {
        for (const z of [-2.53, 2.53]) {
          hoop(x, 1.94, z, 1.76, 0.26);
          face(x, 1.94, z, 0.62, 0.41, P.gold);
          for (const d of [-1, 1]) beam([x - d * 1.23, 0.71, z], [x + d * 1.23, 3.17, z], 0.28, P.wood);
        }
      } else block(x, 1.53, 0, 1.04, 3.06, 4.09, P.stone);
    }
    block(0, 3.12, 0, 14.81, 1.04, 4.71, P.wood, 'wood');
    block(0, 5, -1.99, 14.77, 3.61, 0.81, cart ? P.woodDark : P.wine, cart ? 'wood' : 'cloth');
    if (cart) {
      for (const x of [-4, 0, 4]) letters(x, 3.66, 0.2, 1 + Math.floor(rng() * 6));
      block(0, 4.71, 2.2, 14.89, 2.38, 0.5, P.woodDark, 'wood');
    } else letters(4.54, 3.69, 0.35, 1);
    return;
  }
  if (id === 'parade') {
    block(0, 1.1, 0, 9.87, 2.2, 4.68, P.woodDark, 'wood');
    for (let i = -2; i <= 2; i++) {
      const h = i % 2 ? 8.77 : 9.35;
      spindle(i * 1.67, h / 2, 0, 0.24, h, P.wood, 0.24, 'wood');
      spindle(i * 1.67, h + 1.22, 0, 0.7, 2.74, P.bone, 0);
    }
    face(0, 3.4, 1.73, 3.12, 0.62, P.copper);
    face(0, 3.4, 2.14, 2.61, 0.34, P.iron);
    diamond(0, 3.4, 2.48, 1.64, P.gold);
    return;
  }
  block(0, 4.5, 0, 10.74, 0.68, 5.68, P.wood, 'wood');
  for (const x of [-4, 4]) block(x, 2.1, 0, 0.91, 4.19, 4.52, P.woodDark, 'wood');
  candle(3.72, 4.84, 0.18, 2.3);
  if (id === 'tally') {
    for (const x of [-4.4, 2.2]) block(x, 6.88, -0.51, 0.42, 4.08, 0.57, P.copper, 'metal');
    for (let j = 0; j < 3; j++) {
      const y = 5.7 + j * 1.25;
      beam([-4.35, y, -0.5], [2.23, y, -0.5], 0.13, P.iron, 'metal');
      for (let i = 0; i < 4; i++) spindle(-3.67 + 1.08 * i + (i > j ? 1.94 : 0), y, -0.5,
        0.58, 0.82, P.parchment).rotation.z = Math.PI / 2;
    }
  } else if (id === 'coil') {
    for (let i = 0; i < 4; i++) hoop(-2.35, 6.78, -0.9 + i * 0.68, 1.66, 0.33, P.copper);
    letters(1.26, 4.84, 0.63, 2, 2.16);
  } else if (id === 'dust') {
    // 清亮玻璃罩里的空枝与零散的翅粉。
    spindle(-1.17, 5.22, 0, 2.34, 0.67, P.gold);
    spindle(-1.17, 7.18, 0, 2.12, 3.54, P.glowCyan, 1.82, 'glass');
    beam([-2.24, 5.45, 0], [-1, 8.72, -0.42], 0.29, P.clay);
    for (let i = 0; i < 9; i++) diamond(rng() * 3 - 2.64, rng() * 2.85 + 5.57, rng() * 2, 0.39, P.bone);
  } else {
    letters(0.54, 4.84, 0.22, id === 'postbag' ? 7 : 2);
    if (id === 'postbag') letters(-3, 4.84, 0, 3, 2.76);
    else {
      spindle(-2.6, 5.16, 0, 1.71, 0.64, P.bone, 1.82, 'stone');
      spindle(-2.6, 6.82, 0, 0.72, 3.21, shade(P.blood, 0.016), 0.28, 'stone');
    }
  }
}
