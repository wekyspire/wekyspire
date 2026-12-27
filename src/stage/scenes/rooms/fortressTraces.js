// 第一章属于活物。痕迹跟开场编队的真实槽位走，不凭房间名推测敌人，不预告召唤或剧情。
import { P, createRng, shade } from '../kit/index.js';
import { DUNGEON, slotTransform } from '../dungeon.js';
import { floorBrush, finishFloorMarks } from './floorMarks.js';

function trailOf(id) {
  if (/^(slime|rockSnail)/.test(id)) return 'slime';
  if (/^(pufferToad|swampAmbusher)/.test(id)) return 'puddle';
  if (/^(thornWeed|rotten|corrupt|blastPod|mossBall)/.test(id)) return 'roots';
  if (/^(hedgehog|carrionBeetle)/.test(id)) return 'quills';
  if (/^(snowwolf|youngRakshasa|kardas)/.test(id)) return 'claws';
  if (/^(rockPangolin|stoneCocoon|pangolinKing)/.test(id)) return 'cracks';
  if (/^wraith/.test(id)) return 'frost';
  if (id === 'mefm1') return 'treads';
  if (/^(buzzbug|staticPuff)/.test(id)) return 'pollen';
  if (id === 'diggerMole') return 'burrow';
  if (id === 'pyro') return 'cinders';
  return null;
}

export function planTrails(encounter = []) {
  const trails = [];
  for (const { defId, slot = 2 } of encounter) {
    const kind = trailOf(defId);
    if (!kind) continue;
    const { x, z } = slotTransform(DUNGEON, 'enemy', slot);
    trails.push({ kind, slot, x, z });
  }
  return trails;
}

function animal(pen, trail, rng, big) {
  const { x, z, kind } = trail;
  const { line, dab } = pen;
  // 从脚下沿来路拖向光里。笔迹在血条下方露出，和意图图标错开。
  const length = big ? 2.15 : 1;
  const u = x - 4 * length, v = z + 11 * length;
  if (kind === 'slime' || kind === 'puddle') {
    const wet = kind === 'puddle';
    const water = wet ? P.water : shade(P.mossDark, -0.49);
    const count = wet ? 4 : 8;
    for (let i = 0; i < count; i++) {
      const a = u - i * (wet ? 1.78 : 1.28) + rng() * 2, b = v + i * 1.27;
      const r = (wet ? 4.6 : 2.76) * (0.45 + rng());
      dab(a, b, r * 1.19, r * 0.75, P.night, 0.58, 0.18);
      dab(a, b, r, r * 0.68, water, 0.37, 0.24);
      line(a - r * 0.74, b + r * 0.37, a + r * 0.2, b + r * 0.52, 0.13, P.silver, 0.32, 0.04);
      dab(a + r + rng() * 2, b, 0.46, 0.35, P.water, 0.53, 0.22);
    }
    if (wet) for (let i = 0; i < 2; i++) {
      const a = u - i * 6, b = v + 5 + i * 3.4;
      for (const d of [-1, 0, 1]) line(a, b, a + 2 + d * 1.2, b - 2 + d, 0.92, P.night, 0.66, 0.15);
    }
  } else if (kind === 'frost') {
    // 怨灵没有脚印，只在石面边缘留一缕断续的冰霜。
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 17; i++) {
        const t = i / 17, a = t * 3.92 + j * 2.13;
        const sx = u + Math.cos(a) * (4 + j * 3), sz = v + 3.4 + Math.sin(a) * 5.6;
        if (rng() < 0.21) continue;
        dab(sx, sz, 2, 1, P.water, 0.22);
        line(sx, sz, sx - Math.sin(a) * 2.4, sz + Math.cos(a) * 1.65,
          0.33, P.glowCyan, 0.35 * Math.sin(t * Math.PI), 0.04);
      }
    }
  } else if (kind === 'treads') {
    for (const side of [-1, 1]) for (let i = 0; i < 5; i++) {
      const a = u + side * 6.7 - 1.8 * i, b = v + side * 3.9 + 1.6 * i;
      line(a - 2, b - 1, a + 2, b + 1, 1.5, P.night, 0.68 - 0.08 * i);
      line(a - 2, b - 0.44, a + 2, b + 1.6, 0.24, P.boneDark, 0.32, 0.11);
    }
  } else if (kind === 'roots') {
    for (let i = -1; i <= 1; i++) {
      let a = x, b = z + 4;
      const n = big ? 11 : 7;
      for (let j = 0; j < n; j++) {
        const ax = a - 1.2 + i * 1.38 + rng() * 3 - 1.5, bz = b + 1.3 + rng() * 2;
        const size = (1 - j / n) * 1.33;
        dab(ax, bz, 2.2, 1.9, P.mossDark, 0.26);
        line(a, b, ax, bz, size + 0.47, P.night, 0.76, size);
        line(a, b, ax, bz, size * 0.55, P.wood, 0.72, size * 0.33);
        const s = rng() < 0.5 ? -1 : 1;
        line(ax, bz, ax + s * (1.3 + rng() * 2), bz + rng() * 2, 0.78, P.herb, 0.47, 0.04);
        if (j % 3 === 1) dab(ax + s, bz + 0.4, 0.52, 0.5, P.straw, 0.62, 0.24, 5);
        a = ax; b = bz;
      }
    }
  } else if (kind === 'claws' || kind === 'cracks') {
    const cuts = kind === 'claws';
    for (let i = 0; i < (cuts ? 3 : 6); i++) {
      const a = cuts ? u + i * 1.88 : u, b = cuts ? v + i * 1.07 : v;
      const angle = cuts ? 2.28 + i * 0.024 : rng() * Math.PI * 2;
      const reach = (7.8 + rng() * 4.5) * Math.min(1.45, length);
      const endX = a + Math.cos(angle) * reach, endZ = b + Math.sin(angle) * reach;
      const midX = (a + endX) / 2 + (cuts ? 0.87 : rng() * 5 - 2.5);
      const midZ = (b + endZ) / 2;
      line(a, b, midX, midZ, 0.13, P.night, 0.87, 0.83);
      line(midX, midZ, endX, endZ, 0.83, P.night, 0.87, 0.03);
      line(midX + 0.41, midZ + 0.22, endX, endZ, 0.21, P.silver, 0.31, 0.02);
      if (!cuts) line(midX, midZ, midX - 2.1, midZ + 3.4, 0.36, P.night, 0.86, 0.02);
    }
  } else if (kind === 'quills') {
    for (let i = 0; i < 8; i++) {
      const a = u + (rng() - 0.5) * 9, b = v + rng() * 7;
      const dx = rng() * 5 - 2.5, dz = rng() * 3.6 + 1;
      line(a, b, a + dx, b + dz, 0.64, P.night, 0.85, 0.08);
      line(a, b - 0.21, a + dx, b + dz, 0.39, P.bone, 0.46, 0.04);
    }
  } else {
    const fire = kind === 'cinders', dirt = kind === 'burrow';
    if (fire || dirt) dab(u, v, 8, 6.7, P.night, 0.85);
    for (let i = 0; i < 31; i++) {
      const t = rng() * Math.PI * 2, r = rng() * 8 + (dirt ? 3 : 0);
      const s = (0.27 + rng() * 0.53) * (dirt ? 1.53 : 0.59);
      dab(u + Math.cos(t) * r, v + Math.sin(t) * r, s, s * 0.77,
        fire ? P.copper : dirt ? P.clayDark : P.straw, 0.66, 0.24, 4);
    }
  }
}

function masonryWear(pen, plan, rng, heightAt) {
  const { line, dab } = pen;
  // 石板上的旧嵌线。回廊按拱跨重复菱形，库房两道平行车辙，兽栏只剩潮土。
  const dirt = plan.kind === 'collapse';
  const keeper = plan.kind === 'keep';
  const trim = plan.kind === 'cloister' || keeper;
  for (let i = 0; i < 66; i++) {
    const x = -53 + rng() * 99, z = -52 + rng() * 69;
    if (heightAt(x, z) !== 0) continue;
    dab(x, z, 3 + rng() * 5, 1.2 + rng() * 3.7, dirt ? P.mossDark : P.night, dirt ? 0.14 : 0.15);
    for (let j = 0; j < 3; j++) {
      const a = x + rng() * 4 - 2, b = z + rng() * 3 - 1.5;
      line(a, b, a + rng() * 2.4 + 0.45, b + 0.15, 0.10 + rng() * 0.21,
        j ? P.night : P.boneDark, j ? 0.27 : 0.14, 0.03);
    }
  }
  if (dirt) return;
  for (const offset of [-1, 1]) {
    for (let j = 0; j < 19; j++) {
      const x = -29 + j * 3.6, z = -20.7 + offset * (keeper ? 8.6 : 5.1);
      if (heightAt(x, z) !== 0 || heightAt(x + 3.6, z) !== 0 || rng() < 0.10 + plan.age * 0.27) continue;
      line(x, z, x + 3.54, z, 0.55, P.night, 0.43, 0.38);
      line(x, z - 0.2, x + 3.06, z - 0.2, 0.19, trim ? P.gold : P.slab, trim ? 0.46 : 0.35, 0.11);
    }
  }
  if (trim) for (let i = -2; i <= 2; i++) {
    const cx = i * 10.8, z = -20.7;
    if (heightAt(cx, z)) continue;
    for (const d of [-1, 1]) {
      line(cx - 5, z, cx, z + d * 3.72, 0.18, P.gold, 0.32, 0.13);
      line(cx, z + d * 3.72, cx + 5, z, 0.18, P.gold, 0.32, 0.13);
    }
    dab(cx, z, 0.91, 0.91, P.gold, 0.49, 0.2, 4);
  }
}

function contact(pen, p) {
  pen.y = p.y ?? 0;
  const x = pen.y ? p.hx + 0.88 : p.hx * 1.66;
  const z = pen.y ? p.hz + 0.83 : p.hz * 1.6;
  pen.dab(p.x, p.z, x, z, P.night, 0.77);
  pen.dab(p.x + 0.35, p.z - 0.1, Math.min(x - 0.4, p.hx * 1.18), Math.min(z - 0.12, p.hz * 1.02), P.night, 0.74);
  pen.y = 0;
}

export function buildFortressTraces(plan, layout, heightAt) {
  const pen = floorBrush(heightAt);
  const rng = createRng(plan.seed + ':wear');
  const { shell, exhibit, station, fires, trails } = layout;
  masonryWear(pen, plan, rng, heightAt);
  for (const t of trails) animal(pen, t, createRng(plan.seed + ':animal:' + t.kind + ':' + t.slot), !!plan.apron);
  for (const [x, z] of [[shell.west, shell.left], [shell.west, shell.z], [shell.east, shell.z]]) {
    contact(pen, { x, z, hx: 5.4, hz: 5.4 });
  }
  if (exhibit) {
    const a = exhibit.reserve[0];
    contact(pen, { x: (a.x0 + a.x1) / 2, z: (a.z0 + a.z1) / 2, hx: (a.x1 - a.x0) * 0.55, hz: (a.z1 - a.z0) * 0.6 });
  }
  for (const p of [...(exhibit?.pieces ?? []), ...station, ...fires]) contact(pen, p);
  for (const p of layout.guaranteed) if (!p.onWall) contact(pen, p);
  return finishFloorMarks(pen, plan.seed, heightAt);
}
