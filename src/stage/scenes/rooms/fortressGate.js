// 第一章的闸门。两座固定绞盘压住拱跨，铁齿作为一个整体升降。
// 留下各个看守者造成的磨损和改装，沿用场内的石、铁、木与顶点色。
import { K, P, shade } from '../kit/index.js';

function drive(kit, x, y, r, teeth) {
  const { block, hoop, put } = kit;
  put(K.cyl({ color: P.iron, r: r * 0.83, h: 1.4, seg: 12, family: 'metal' }),
    x, y, 4.66).rotation.x = Math.PI / 2;
  for (let i = 0; i < teeth; i++) {
    const a = i / teeth * Math.PI * 2;
    block(x - Math.sin(a) * r, y + Math.cos(a) * r, 4.68,
      3.42 * r / teeth, 0.36 * r, 1.28, P.copper, 'metal').rotation.z = a;
  }
  hoop(x, y, 5.06, r * 0.8, 0.14 * r, shade(P.boneDark, -0.41));
  for (let i = 0; i < 3; i++) {
    block(x, y, 5.5, r * 1.7, 0.66, 0.48, P.copper, 'metal').rotation.z = i * Math.PI / 3;
  }
  hoop(x, y, 5.8, r * 0.25, r * 0.12, P.gold);
}

// 闸下的藤根沿柱盘绕，靠着铁链拖过支座。干枯的根须从上往下收尖。
function vines({ beam, put }, span, h, rng) {
  for (const x of [0, span]) {
    const facing = x ? -1 : 1;
    for (let i = 0; i < 3; i++) {
      const phase = rng() * 6.28;
      let p = [x + facing * (i * 3 + 2.5), 0, 3.2];
      for (let j = 1; j <= 10; j++) {
        const t = j / 10, bend = Math.sin(phase + t * 8.9);
        const q = [x + bend * 2.74 + facing * t ** 5 * 12, t * h, 3.64 + 0.59 * Math.cos(t * 9.6 + phase)];
        beam(p, q, (1.7 - t) * (i ? 0.64 : 1.14), i === 1 ? P.mossDark : P.woodDark);
        if (rng() < 0.58) {
          const m = [q[0] + bend * 2.1, q[1] - 0.69, q[2] + 0.9];
          beam(q, m, 0.27, P.herb);
          const leaf = put(K.sphereLo({ r: 1, color: i ? shade(P.mossDark, -0.34) : P.mossDark }), ...m);
          leaf.scale.set(1.43, 0.5, 0.7);
          leaf.rotation.z = bend * 1.24;
        }
        p = q;
      }
    }
  }
  for (let i = 0; i < 14; i++) {
    const x = (i + rng()) * span / 14;
    const end = h - 4.4 - rng() * 9;
    beam([x, h - 2, 4.2], [x - 1, end, 4.27], 0.55, P.mossDark, 'cloth');
    put(K.cone({ r: 0.36, h: 2.5 + rng() * 4, color: P.mossDark, family: 'cloth' }),
      x - 1, end - 1.1, 4.27).rotation.z = Math.PI;
  }
}

// 跟随闸齿移动的厚鳞。相邻两排压住半片，相同的收尖轮廓也出现在穿山甲王身上。
function lamellae({ block, put }, span, h) {
  const pitch = (span - 4) / 6;
  for (let row = 0; row < 3; row++) for (let i = 0; i < 6 - row % 2; i++) {
    const x = 2 + (i + 0.5 + row % 2 * 0.5) * pitch, y = h - 13 + row * 4.85;
    const z = 2.05 + row * 0.52;
    const tone = shade(row === 1 ? P.clayDark : P.copper, i % 3 * 0.013);
    block(x, y, z, pitch - 0.19, 4.86, 0.66, tone, 'metal');
    put(K.prism({ color: tone, size: [pitch - 0.19, 2.84, 0.66], family: 'metal' }),
      x, y - 3.82, z).rotation.z = Math.PI;
    block(x, y - 1, z + 0.4, 0.34, 5.1, 0.24, P.gold, 'metal');
  }
}

export const grateCount = span => Math.round(span / 3.25);

export function buildKeepGate(fixed, grid, span, h, guardian, rng) {
  const { block, pier, chain, hoop, beam } = fixed;
  const cx = span / 2;
  const fire = guardian === 'pyro';
  const fang = guardian === 'kardas';
  for (const x of [0, span]) {
    pier(x, 0, h, 5.1);
    for (const y of [7, 18, 27]) block(x, y, 0, 5.73, 1.55, 6.68, P.iron, 'metal');
    hoop(x, h - 5, 3.6, 2.9, 0.59, P.iron);
    hoop(x, h - 5, 3.63, 1.2, 0.35, P.gold);
    chain([x, h - 5, 4.16], [cx, h - 11, 4.16], 0.67);
  }
  for (const y of [h - 11, h - 2]) {
    block(cx, y, 2.83, span + 1.48, 2.38, 1.51, fire ? shade(P.woodDark, -0.5) : P.woodDark, 'wood');
  }
  block(cx, h - 1.6, -2.87, span + 3.8, 4.89, 3.4, P.stone);
  const n = grateCount(span);
  for (let i = 1; i < n; i++) {
    const x = span * i / n;
    const broken = fang && Math.abs(x - cx) < 5;
    const end = h - 19 + 2.1 * Math.abs(i * 2 / n - 1) + (broken ? 6.6 : 0);
    const tip = broken ? x + Math.sign(x - cx) * 1.85 : x;
    const tone = fire ? shade(P.iron, -0.44) : P.iron;
    grid.beam([tip, end, 0], [x, h - 6, 0], 1.36, tone, 'metal');
    grid.block(x, h + 3, 0, 1.36, 18.1, 1.36, tone, 'metal');
    grid.put(K.cone({ color: tone, r: 1.25, h: 4.2, family: 'metal', seg: 4 }),
      tip, end - 1.67, 0).rotation.z = Math.PI;
  }
  for (const y of [h - 14.4, h - 6.3]) {
    grid.block(cx, y, 0.76, span - 2, 1.93, 1.44, P.iron, 'metal');
    for (let i = 1; i < n; i++) grid.block(span * i / n, y, 1.67, 0.47, 0.47, 0.41, P.boneDark, 'metal');
  }
  if (guardian === 'mefm1') {
    drive(fixed, cx + 1.7, h - 10, 5.8, 14);
    drive(fixed, cx - 6.83, h - 6.5, 3.3, 9);
    return;
  }
  if (fire) {
    // 三道铜槽和熏黑的炉箅。
    for (let i = -1; i <= 1; i++) {
      const x = cx + i * 4.85;
      block(x, h - 8.4, 3.8, 2.98, 12.4 - 3.9 * Math.abs(i), 0.82, P.copper, 'metal');
      block(x, h - 8, 4.28, 1.4, 9 - 3.6 * Math.abs(i), 0.36, P.blood, 'metal');
      for (let j = 0; j < 3; j++) block(x, h - 10 + j * 1.7, 4.5, 1.94, 0.45, 0.28, P.ember, 'metal');
    }
  } else if (guardian === 'corruptSource') {
    vines(fixed, span, h, rng);
  } else if (guardian === 'pangolinKing') {
    lamellae(grid, span, h);
  } else if (fang) {
    // 断链一长一短，爪子在柱身和地上留下一样的三道刮痕。
    for (const x of [0, span]) {
      const d = x ? -1 : 1;
      chain([x, h - 7, 4.4], [x + d * 1.35, x ? 12.8 : 7.6, 4.4], 0.63);
      for (let i = -1; i <= 1; i++) {
        beam([x - 2.34, 9 + i * 1.57, 2.65], [x + 2.38, 14 + i * 1.57, 2.65], 0.51, P.boneDark, 'stone');
      }
    }
  }
  block(cx, h - 11, 4.64, 4.82, 4.82, 1.14, P.iron, 'metal').rotation.z = Math.PI / 4;
  hoop(cx, h - 11, 5.23, 1.45, 0.35, P.gold);
}
