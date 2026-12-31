// 地毯、嵌铜线和雨水共用地面印记。只在湿石上画几道断开的反光，不开反射相机。
import { createRng, P, shade } from '../kit/index.js';
import { DUNGEON, slotTransform } from '../dungeon.js';
import { floorBrush, finishFloorMarks } from './floorMarks.js';

const TAU = 2 * Math.PI;
function serviceLines(line, wing, end) {
  // 文书厅依照候办队列留下两行地钉。工坊两轨通往地面的检修盘。
  for (const d of [-1, 1]) {
    const x = d * (wing ? 10.8 : 7.6);
    line(x, -64, x, end, wing ? 1.34 : 0.68, P.night, 0.67);
    line(x, -64, x, end, wing ? 0.49 : 0.21, wing ? P.copper : P.straw, 0.43);
    for (let i = -60; i < end; i += wing ? 7 : 11) {
      if (wing) {
        line(x - 0.89, i, x + 0.89, i, 0.64, P.boneDark, 0.35);
      } else if (i < -15 || i > 13) {
        line(x + d * 1.36, i, x - d * 1.36, i, 0.58, P.gold, 0.47);
        line(x - d * 1.36, i, x - d * 1.36, i + 2, 0.58, P.gold, 0.47);
      }
    }
  }
}

export function palaceAisle(plan, layout) {
  const cx = -6, cz = -19;
  const slope = (layout.shell.door.x - cx) / (cz + 80);
  const cos = 1 / Math.hypot(1, slope), sin = slope * cos;
  return { cx, cz, cos, sin, width: plan.apron ? 15 : 13.3, end: plan.apron ? 39 : 33 };
}

function aisle(p, plan, layout) {
  const { cx, cz, cos, sin, width, end } = palaceAisle(plan, layout);
  const line = (x, z, u, v, ...args) =>
    p.line(cx + x * cos - z * sin, cz + z * cos + x * sin, cx + u * cos - v * sin, cz + v * cos + u * sin, ...args);
  const c = shade(P.straw, -0.28);
  if (plan.wing === 2) {
    const tone = plan.structure === 'verdict' || plan.structure === 'oath' ? P.bannerBlue : P.wine;
    line(0, -66, 0, end, width * 2, shade(tone, -0.67), 0.49);
    line(0, -63, 0, end - 2.3, width * 1.57, P.night, 0.24);
    for (const d of [-1, 1]) {
      const edge = d * width;
      line(edge, -65, edge, end, 0.65, P.night, 0.69);
      line(edge * 0.89, -65, edge * 0.89, end, 0.28, c, 0.35);
      line(edge * 0.81, -65, edge * 0.81, end, 0.15, P.parchment, 0.19);
      for (let z = -61; z < end - 2; z += 8) {
        line(edge * 0.89, z, edge * 0.73, z + 1.37, 0.46, c, 0.51, 0.18);
        line(edge * 0.73, z + 1.37, edge * 0.89, z + 2.74, 0.18, c, 0.51, 0.46);
      }
      line(edge, end, 0, end, 0.75, P.night, 0.6);
      line(edge * 0.89, end - 1, 0, end - 1, 0.36, c, 0.32);
      for (let i = 0; i < 22; i++) {
        const x = i * edge / 22;
        line(x, end, x, end + 1.42 + 0.41 * (i % 3), 0.35, P.straw, 0.29, 0.18);
      }
    }
  } else serviceLines(line, plan.wing, end);
  // 从石面嵌线延续到礼毯中央的四向菱形纹。
  const sides = plan.wing === 1 ? 12 : 8;
  for (let i = 0; i < sides; i++) {
    const a = i * TAU / sides, b = a + TAU / sides;
    const r = plan.wing === 0 ? 7.6 : 10.51;
    line(r * Math.sin(a), r * Math.cos(a), r * Math.sin(b), r * Math.cos(b), 0.38, c, 0.41);
    const k = plan.wing === 1 ? 7.46 : 4.29;
    if (plan.wing) line(k * Math.sin(a), k * Math.cos(a), r * Math.sin(a), r * Math.cos(a),
      i % 2 ? 0.96 : 2.49, c, 0.31, 0.13);
  }
  if (plan.wing === 0) {
    // 撕开的凭单。双斜线和出件柜上的蜡封相互呼应。
    line(0, -3.52, 0, 3.52, 9.5, P.parchment, 0.091);
    for (const d of [-1, 1]) line(4.42 * d, -3.36, 0, 0.71, 0.49, P.night, 0.54);
    p.dab(cx, cz, 1.46, 1.46, P.blood, 0.53, 0.42, 8);
  } else p.dab(cx, cz, 4.17, 4.17, P.night, 0.41, 0.38, 8);
}

function rain(p, plan, leaks, rng) {
  // 几笔断掉的镜像。沿相机的水平投影拉长，横向用冷色短笔切断。
  for (const { x, z, ink } of leaks) {
    const width = 5.7 + 4 * rng();
    for (let j = -4; j <= 4; j++) {
      const u = x + j * 1.21 + rng() * 3 - 1.5, v = z + j * 1.76;
      const w = width * (1.07 - Math.abs(j) * 0.16) * (0.59 + rng() * 0.48);
      p.dab(u, v, w, w * 0.64, P.water, 0.057, 0, 11);
      const l = w * (0.2 + 0.49 * rng());
      p.line(u - l, v + l * 0.67, u + l, v - l * 0.67, 0.27 + rng() * 0.45,
        P[ink], 0.044 + 0.083 * rng(), 0.061);
      const offset = w * (rng() - 0.5) * 2;
      p.line(u + offset, v - offset * 0.67 + 0.81, u + offset + 1.9, v - offset * 0.67 - 0.45,
        0.32, P.silver, 0.07 + 0.13 * rng(), 0.04);
    }
  }
  for (const member of plan.staff) {
    const { x, z } = slotTransform(DUNGEON, 'enemy', member.slot ?? 2);
    const id = member.defId;
    const moth = /nymph/i.test(id), clerk = id === 'lampClerk' || id === 'bishopMarchand';
    // 翅粉、算珠与湿脚印只沿开场的那一条路留下。
    for (let i = 0; i < (moth ? 15 : 5); i++) {
      if (moth) {
        p.dab(x + rng() * 13 - 8.6, z + 1.2 + rng() * 8, 0.51, 0.39, P.bone, 0.42, 0.04, 4);
      } else if (clerk) {
        p.dab(x + rng() * 7 - 7, z + rng() * 8, 0.66, 0.62, id === 'lampClerk' ? P.gold : P.wine, 0.68, 0.21, 7);
      } else {
        const px = x - i * 1.68 + (i % 2 ? 0 : -2.4), pz = z + i * 2.62;
        p.line(px, pz, px - 1.17, pz + 2.08, 1.28, P.night, 0.52 - i * 0.061, 0.86);
        p.line(px, pz, px + 0.17, pz + 0.78, 0.72, P.boneDark, 0.16, 0.12);
      }
    }
  }
}

export function buildPalaceTraces(plan, layout, heightAt) {
  const p = floorBrush(heightAt);
  aisle(p, plan, layout);
  for (const q of [layout.deck, ...layout.station]) {
    p.dab(q.x, q.z, q.hx * 1.54, q.hz * 1.39, P.night, 0.88, 0.01, 21);
  }
  rain(p, plan, layout.leaks, createRng(plan.seed + ':water'));
  const marks = finishFloorMarks(p, plan.seed, heightAt);
  marks.mesh.name = 'palace:floorMarks';
  return marks;
}
