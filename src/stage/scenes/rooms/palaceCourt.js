// 内廷备好席位，但人没有到。帷幔和高背椅长在台子上，器皿随人数和种子布置。
import { K, P, shade } from '../kit/index.js';
import { joint } from './palaceCraft.js';

function seat(k, x, y, z, scale, formal = false) {
  const w = scale * 4.6, h = scale * (formal ? 10.41 : 8.27);
  k.block(x, y + h * 0.5, z - scale, w, h, 0.79 * scale, P.woodDark, 'wood');
  k.block(x, y + h * 0.67, z - scale * 0.53, w * 0.83, h * 0.59, scale * 0.27, P.wine, 'cloth');
  k.block(x, y + scale * 2.16, z, w, 0.64 * scale, 3.6 * scale, P.wood, 'wood');
  k.block(x, y + 2.64 * scale, z, w * 0.86, 0.42 * scale, scale * 3.06, P.wine, 'cloth');
  for (const d of [-1, 1]) {
    const sx = x + d * w * 0.43;
    k.block(sx, y + 2.14 * scale, z + scale * 1.28, 0.56 * scale, 4.28 * scale, 0.56 * scale, P.woodDark, 'wood');
    k.block(sx, y + 4.15 * scale, z + scale * 0.5, 0.66 * scale, 0.54 * scale, scale * 2.95, P.gold, 'metal');
    k.spindle(sx, y + h + 0.61 * scale, z - scale, 0.57 * scale, 1.67 * scale, P.straw, 0);
  }
  if (formal) {
    k.diamond(x, y + h, z - scale, scale * 2.25, P.wood, 'wood');
    k.diamond(x, y + h, z - scale * 0.93, scale * 1.56, P.straw);
    k.diamond(x, y + h * 0.77, z - scale * 0.25, scale * 1.49, P.gold);
  }
}

function chalice(k, x, y, z, s) {
  const piece = k.put(K.lathe({ family: 'metal', color: P.gold, seg: 10,
    profile: [[0.99, 0], [0.93, 0.16], [0.28, 0.38], [0.18, 1.44], [0.67, 1.63],
      [1, 2.03], [1.17, 2.89], [1.27, 3.08], [1.05, 3.05], [0.91, 2.04]] }), x, y, z);
  K.gradeY(piece, P.parchment, P.copper);
  piece.scale.setScalar(s);
  k.spindle(x, y + 2.84 * s, z, s * 1.04, 0.12, P.blood, s, 'cloth');
}

function feast(k, moving, plan, rng) {
  const full = plan.structure === 'chalice';
  const n = full ? 2 : 3;
  for (let j = 0; j < n; j++) seat(k, (j - (n - 1) / 2) * (full ? 16 : 8), 0, -3.15, 1.57);
  for (const x of [-9, 9]) {
    k.spindle(x, 2.75, 1.32, 1.76, 5.5, P.woodDark, 1.09, 'wood');
    k.spindle(x, 1.03, 1.32, 1.79, 0.49, P.gold);
  }
  k.block(0, 5.55, 1.24, 25.82, 0.88, 7.26, P.wood, 'wood');
  k.block(0, 6.06, 1.24, 26.04, 0.26, 7.41, P.parchment, 'cloth');
  for (const d of [-1, 1]) {
    k.swag(d * 6.53, 5.16, 5, 12.9, 2.84, P.wine, 1.04);
    k.diamond(d * 12.75, 5, 5.19, 0.97, P.gold);
    k.candle(d * 11.35, 6.22, -0.19, 4.6);
    k.candle(d * 10.39, 6.22, 0.95, 3.1);
    for (let i = 0; i < 2; i++) {
      const x = d * (4.54 + i * 5.19);
      const p = k.spindle(x, 6.45, 2.8, 1.72, 0.46, P.bone, 2.15, 'stone');
      if (i === 1 && d < 0) p.rotation.x = Math.PI;
      k.spindle(x, 6.74, 2.8, 1.55, 0.11, P.boneDark, 1.61, 'stone');
      chalice(k, x - 1.65, 6.25, -0.26, rng() * 0.15 + 0.67);
    }
  }
  if (!full) {
    k.spindle(0, 7.12, 1, 1.11, 1.9, P.copper, 0.41);
    k.spindle(0, 8.52, 1, 1.2, 1.33, P.copper, 3.17);
    for (let i = 0; i < 6; i++)
      k.put(K.sphereLo({ r: 0.83, color: i % 2 ? P.potionRed : P.wine }), Math.sin(i) * 1.7, 9.3, 1 + Math.cos(i) * 1.7);
    k.candle(0, 9.18, 0.95, 5.7);
    return {};
  }
  return { cup: joint(moving, 'cup', rng, 0, 6.24, 1.19, t => chalice(t, 0, 0, 0, 3.13)) };
}

// 仪仗扇的齿轮还在行礼。扇根固定在两边空座后方，扇面折成深浅两道红。
function fan(k) {
  k.block(0, 8.19, 0, 0.39, 16.44, 0.35, P.straw, 'metal');
  for (let i = -3; i <= 3; i++) {
    const t = i * 0.111, r = 13.8 - 0.41 * Math.abs(i);
    const point = (len, z) => [Math.sin(t) * len, Math.cos(t) * len, z];
    k.beam(point(8.1, 0), point(r, 0), 1.41, i % 2 ? P.wine : P.bannerRed, 'cloth', 0.24);
    k.beam(point(r - 0.7, 0.15), point(r - 0.33, 0.15), 1.41, P.straw, 'metal', 0.11);
    k.beam(point(7.2, 0.18), point(r - 0.51, 0.18), 0.095, P.copper, 'metal');
  }
  k.diamond(0, 8.21, 0.31, 1.63, P.gold);
  k.diamond(0, 15.85, 0, 1.28, P.gold);
}

function sword(k) {
  k.block(0, 3.3, 0, 0.89, 7, 0.94, P.copper, 'metal');
  k.diamond(0, 0, 0, 2.04, P.gold);
  k.block(0, 6.6, 0, 5.6, 0.82, 1.31, P.gold, 'metal');
  k.block(0, 12.4, 0, 1.56, 11.27, 0.58, P.bone, 'metal');
  k.put(K.prism({ size: [1.56, 3.86, 0.58], color: P.bone, family: 'metal' }), 0, 19.93, 0);
  k.block(0, 12.12, 0.32, 0.24, 10.58, 0.16, P.iron, 'metal');
}

export function buildCourt(k, moving, plan, rng) {
  if (plan.structure === 'banquet' || plan.structure === 'chalice') return feast(k, moving, plan, rng);
  if (plan.structure === 'audience') {
    seat(k, 0, 0, -1.8, 1.83, true);
    for (const d of [-1, 1]) seat(k, d * 9.07, 0, 1.76, 1.08);
    k.letters(-0.2, 5.25, -1.1, 2, 4.8);
    const fans = [-1, 1].map(d => {
      k.face(d * 9.4, 6.28, -1.03, 1.84, 1.69, P.copper);
      return joint(moving, d < 0 ? 'fanL' : 'fanR', rng, d * 9.4, 6.28, -0.42, fan);
    });
    return { fans };
  }
  // 剑枢钉在高台两侧。交剑、分列、折去一翼都从同一枢点转动。
  k.face(0, 14.42, -2, 8.51, 2.42, P.iron);
  k.face(0, 14.42, -0.73, 7.66, 0.33, P.bannerBlue, 'cloth');
  k.hoop(0, 14.42, -0.56, 6.52, 0.31, P.gold);
  k.diamond(0, 14.42, -0.32, 5.62, P.gold);
  k.diamond(0, 14.42, -0.13, 3.53, P.iron);
  const swords = [-1, 1].map(d => {
    const x = d * 8.38;
    k.block(x, 2.28, 2.56, 3.58, 4.56, 4.32, shade(P.slab, 0.04));
    k.face(x, 3.47, 4.63, 1.76, 1.44, P.copper);
    return joint(moving, d < 0 ? 'leftSword' : 'rightSword', rng, x, 3.48, 6.08 + d * 0.54, sword);
  });
  return { swords };
}
