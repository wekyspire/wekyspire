// 公署的印机和邮格。看得见纸张送来，印机压下，出件格却上着锁。
import { K, P, shade } from '../kit/index.js';
import { inkStrokes } from '../../fx/inkGeometry.js';
import { joint } from './palaceCraft.js';

// 信件用上边作转轴，索道和收信口用同一枚蜡印。
export function packet(j) {
  j.block(0, -1.4, 0, 4.58, 2.8, 0.32, P.parchment, 'cloth');
  for (const d of [-1, 1]) j.beam([2.24 * d, 0, 0.18], [0, -1.67, 0.18], 0.125, P.wood, 'wood');
  j.face(0, -1.59, 0.26, 0.48, 0.18, P.potionRed, 'cloth', 7);
}

export function drawers({ block, diamond }, rng, n, rows, width, z, y) {
  const dx = width / n;
  const h = 2.85;
  block(0, y + rows * h / 2, z - 1.47, width + 0.62, rows * h + 0.66, 2.9, P.woodDark, 'wood');
  for (let i = 0; i <= rows; i++) {
    block(0, y + i * h, z + 0.2, width + 0.63, 0.31, 1.1, P.wood, 'wood');
  }
  for (let i = 0; i <= n; i++) {
    const x = dx * (i - n / 2);
    block(x, y + rows * h / 2, z, 0.28, rows * h, 1.12, P.wood, 'wood');
    if (i === n) break;
    for (let j = 0; j < rows; j++) {
      const v = rng(), cy = y + h * (j + 0.5), cx = x + dx / 2;
      block(cx, cy, z + 0.044, dx - 0.33, h - 0.38, 0.12, P.night, 'wood');
      if (v < 0.26) {
        block(cx, cy, z + 0.28, dx - 0.45, h - 0.44, 0.48, P.wood, 'wood');
        block(cx, cy, z + 0.63, 1.53, 0.48, 0.33, P.straw, 'metal');
      } else if (v < 0.86) {
        const pz = z + 0.3 + rng() * 0.67;
        block(cx, cy - 0.5, pz, dx - 0.68, 1.36, 2.1, shade(P.parchment, -rng() * 0.63), 'cloth')
          .rotation.x = -0.16 + rng() * 0.26;
        if (j % 2 === 0) diamond(cx, cy - 0.46, pz + 1.08, 0.7, P.blood, 'cloth');
      }
    }
  }
}

function wicket({ block, beam, spindle, face, hoop, letters, candle }, rng, post) {
  // 一高一低的两个台面，旧信从收件口一直堆到台阶上。
  const w = post ? 22 : 19;
  block(0, 3.5, 2.1, w, 7, 4.8, P.woodDark, 'wood');
  block(0, 6.93, 2.1, w + 1.7, 0.72, 6, P.wood, 'wood');
  block(0, 6.49, 4.71, w + 0.5, 0.22, 0.29, P.straw, 'metal');
  for (const dir of [-1, 1]) {
    const x = dir * w * 0.33;
    block(x, 3.2, 4.52, w * 0.27, 5.21, 0.3, P.wood, 'wood');
    block(x, 3.2, 4.69, w * 0.22, 4.34, 0.17, P.woodDark, 'wood');
    candle(x, 7.28, 1.38, 2.1 + rng());
    letters(x, 7.28, 3.57, 2 + Math.floor(rng() * 5));
    spindle(dir * (w / 2 - 0.44), 3.45, 4.5, 0.44, 6.91, P.copper);
    beam([dir * w / 2, 5.48, 5.07], [0, 2.2, 5.13], 0.29, P.iron, 'metal');
  }
  block(0, 4.6, 4.57, 5.6, 1.28, 0.36, P.night, 'wood');
  face(0, 2.33, 5.29, 1.24, 0.6, P.gold);
  hoop(0, 3.14, 5.19, 0.95, 0.21);
  face(0, 2.36, 5.61, 0.29, 0.1, P.night);
  letters(-4.2, 0.06, 5.79, post ? 9 : 4);
  letters(-7.6, 0.06, 5.63, 2);
}

export function buildOffice(kit, moving, plan, rng) {
  const { block, beam, face, hoop, spindle, diamond, letters } = kit;
  const post = plan.structure === 'post';
  wicket(kit, rng, post);
  if (post) {
    drawers(kit, rng, 5, 5, 23.4, -3.35, 8.2);
    block(0, 23.5, -4, 25.64, 1.5, 4.22, P.wood, 'wood');
    block(0, 23.32, -1.74, 25.58, 0.34, 0.22, P.gold, 'metal');
    // 邮格上方送出的信翻落在捆上。底下的取件口仍锁着。
    for (const d of [-1, 1]) {
      const x = d * 11.9;
      block(x, 12.5, 0.43, 1.3, 24.9, 1.3, P.woodDark, 'wood');
      beam([x, 20, 0.43], [x, 24.5, -5.5], 0.75, P.copper, 'metal');
      hoop(x, 19.1, 1.17, 0.92, 0.21, P.gold);
      block(x * 0.31, 20.5, -0.1, 0.24, 6.15, 0.24, P.iron, 'metal');
    }
    block(0, 16.92, -0.51, 10.4, 5.41, 0.81, P.woodDark, 'wood');
    block(0, 16.92, 0, 9.8, 4.9, 0.41, P.bread, 'cloth');
    for (const dir of [-1, 1]) beam([dir * 4.82, 19.28, 0.26], [0, 16.55, 0.26], 0.22, P.wood, 'wood');
    face(0, 16.65, 0.35, 0.83, 0.28, P.potionRed, 'cloth', 8);
    letters(1.3, 7.28, 2.67, 7, 4.9);
    block(0, 14.37, 0, 6.4, 0.52, 1.84, P.woodDark, 'wood');
    block(0, 14.23, 0.98, 6.38, 0.16, 0.36, P.copper, 'metal');
    const mail = joint(moving, 'packet', rng, 0, 14.15, 0.96, packet);
    return { mail, flap: joint(moving, 'flap', rng, 1.35, 10.32, 4.18, k => {
      k.block(0, -1.66, 0, 4.82, 3.38, 0.1, P.flour, 'cloth');
      k.diamond(1.4, -2.44, 0.09, 0.74, P.blood, 'cloth');
      for (let i = 0; i < 3; i++) k.block(-0.97, -0.73 - i * 0.43, 0.09, 1.9, 0.12, 0.11, P.clayDark, 'cloth');
    }) };
  }
  // 两边竖着成排的账册。中心一枚盖了又抬的官印，台面始终是同一张状纸。
  for (const d of [-1, 1]) {
    const x = d * 8.6;
    for (let n = 0; n < 9; n++) {
      const h = 4 + rng() * 6;
      const px = d * (6.15 + n * 0.72);
      block(px, 8 + h / 2, -4.1, 0.68, h, 3.1, n % 2 ? P.wine : P.clayDark, 'wood');
      block(px, 8.8, -2.45, 0.57, 0.66, 0.24, P.parchment, 'cloth');
    }
    block(x, 7.44, -4.1, 7.62, 1.22, 4.37, P.wood, 'wood');
    spindle(d * 5.3, 14.56, 1.65, 0.67, 14.65, P.copper);
    for (const y of [8.82, 20.62]) spindle(d * 5.3, y, 1.65, 1.03, 1.22, P.gold);
  }
  block(0, 21.79, 1.65, 14.35, 2.2, 3.78, P.wood, 'wood');
  face(0, 21.64, 3.55, 2.17, 0.66, P.copper);
  diamond(0, 21.66, 4, 1.52, P.gold);
  block(0, 7.34, 2.53, 7.43, 0.1, 4.5, P.flour, 'cloth');
  face(0, 7.45, 2.51, 1.85, 0.06, P.potionRed, 'cloth').rotation.x = 0;
  const pen = inkStrokes();
  pen.arc(1, 0.12, 0xffb670);
  pen.arc(0.83, 0.07, 0xff8553);
  const seal = pen.mesh({ glow: true, opacity: 0 });
  seal.name = 'palace:seal';
  seal.position.set(0, 7.53, 2.51);
  seal.rotation.x = -Math.PI / 2;
  moving.add(seal);
  return { seal, ram: joint(moving, 'ram', rng, 0, 7.52, 1.74, k => {
    k.spindle(0, 8.2, 0, 1.1, 15.92, P.iron);
    k.spindle(0, 4.33, 0, 1.88, 3.6, P.copper, 1.24);
    k.block(0, 1.15, 0, 6.17, 2.25, 4.02, P.copper, 'metal');
    k.block(0, 0.29, 0, 6.64, 0.44, 4.64, P.gold, 'metal');
    k.hoop(0, 3, 2.1, 1.38, 0.29, P.gold);
  }) };
}
