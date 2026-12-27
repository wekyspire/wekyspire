// 这里仅产生平面图。承重、展台、道具与灯使用同一张占地表，最后只搭建入选的一间。
import { createRng } from '../kit/scatter.js';
import { getProp } from '../props/index.js';
import { coveredBy, roomFraming, screenBox } from './roomFraming.js';
import { FLOOR_X0, BACK_WALL_Z } from './walls.js';
import { planTrails } from './fortressTraces.js';
import { rectsIntersect } from './roomKeepout.js';

const rect = (x, z, hx, hz) => ({ x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz });
const footprint = p => rect(p.x, p.z, p.hx + 0.35, p.hz + 0.35);
const fits = (r, blocked) => r.x0 >= FLOOR_X0 + 8 && r.z0 >= BACK_WALL_Z + 6
  && !blocked.some(other => rectsIntersect(r, other));

// 估计可见高度，不需要预构建道具。长件绕 Y 旋转后按外接矩形占地。
const HEIGHT = {
  weaponRack: 7, bowRack: 5.5, weaponCart: 3.6, armorStand: 5.6, spearBundle: 7.4,
  arrowTarget: 6.4, crateLong: 1.9, mapTable: 5, benchHall: 2.7, benchStone: 3.2,
  lecternPodium: 5, bookStack: 1.2, scrollRolls: 1.2, wellIndoor: 6, ropeCoil: 0.6,
  barrelWood: 4.5, barricadeWood: 4.5, logPile: 1.8, rubblePile: 2.5,
  brazierFire: 4.2, candelabraFloor: 8.8, stoolThree: 2.6, sideTableNarrow: 2.7,
  toolRackSmith: 4.4, crateWood: 3, sackOpen: 2, barrelStack: 5.7, shieldStack: 4.3,
  anvilIron: 2.8, rootsCreep: 0.7, mushroomsGlow: 1, puddleWater: 0.3, bonesBound: 1.3, graveShallow: 1.5,
};

function item(id, scale, ry = 0) {
  const fp = getProp(id).footprint ?? { x: 2, z: 2 };
  const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
  return { id, scale, ry,
    hx: (fp.x * c + fp.z * s) * scale / 2,
    hz: (fp.z * c + fp.x * s) * scale / 2, height: (HEIGHT[id] ?? 4.1) * scale };
}

function place(obj, x, z, y = 0) {
  return { ...obj, x, y, z };
}

function structure(plan, rng) {
  // 每跨的支脚立在陈列区背后，近端留出一条沿墙的过道。抬高的是展台，战线始终平整。
  const west = -77 + rng() * 3;
  const east = plan.kind === 'keep' ? -44 : -40.6 + rng() * 3.3;
  const z = -66 + rng() * (plan.axis === 'near' ? 11.8 : 6.4);
  const left = -23 + rng() * 9;
  const high = plan.kind === 'cloister' || plan.kind === 'keep';
  const height = (high ? 31 : 25) + rng() * 4;
  const railY = plan.structure === 'loft' ? height - 4 : height;
  const lamp = {
    x: west + 4.2, z: left + (z - left) * (0.16 + rng() * 0.58),
    y: (high ? 29.2 : 28.6) + rng() * 2.3,
    height: 9.9 + rng() * 1.5,
  };
  const supports = [rect((west + east) / 2, z, (east - west) / 2 + 4, 4),
    rect(west, (z + left) / 2, 3.7, (left - z) / 2 + 3.7)];
  // 通道在后墙延续同一套建筑比例，禁入区域内仅做贴墙变化。
  const door = plan.kind === 'keep' ? { x: 24, w: 18, h: 28 } : {
    x: (plan.axis === 'deep' ? 29 : plan.axis === 'side' ? 18 : 34) + rng() * 6 - 3,
    w: plan.kind === 'armory' ? 17 : 13, h: plan.kind === 'cloister' ? 28 : 22,
  };
  // 旗杆落在承重梁或拱顶，断梁上的挂件跟着低端下沉。
  const ratio = { hoist: 0.26, loft: 0.26, arcade: 0.75, choir: 0.5, pens: 0.34, rafters: 0.73 };
  const at = ratio[plan.structure];
  const banner = at && {
    x: west + (east - west) * at, z: z + 3.2,
    y: plan.structure === 'pens' ? height * (1 - 0.47 * at)
      : plan.structure === 'rafters' ? 3.6 + (height - 3.6) * at : railY,
  };
  return { west, east, z, left, height, railY, lamp, banner, supports, door };
}

// 同一面朝外陈列的主件、并列的伴件，以及被留在台阶下的取用件。
// 前两件共用基座，保证高低差来自台阶，避免一只脚落在高度图的裂口里。
function display(plan, x, z, dir, rng, across, raised) {
  const [a, b, c] = plan.cluster;
  const angle = raised ? 0.12 + rng() * 0.18 : (across ? -0.58 : 0.16) + rng() * 0.46;
  const displaced = plan.condition !== 'kept';
  const rise = raised ? 5.4 : plan.kind === 'cloister' ? 3.6 : plan.kind === 'armory' ? 2.25 : 1.15;
  const scale = raised ? 0.86 : 1;
  const main = place(item(a, scale * Math.min(2.36, 13.1 / getProp(a).footprint.x), angle), x, z, rise);
  const side = item(b, scale * 1.92, angle + (displaced ? 0.52 : 0.08) * dir);
  const pair = place(side, x + dir * (main.hx + side.hx + 1.2), z - dir * 1.75, rise);
  const deck = {
    x0: Math.min(x - main.hx, pair.x - side.hx) - 1.4,
    x1: Math.max(x + main.hx, pair.x + side.hx) + 1.4,
    z0: Math.min(z - main.hz, pair.z - side.hz) - 1.1,
    z1: Math.max(z + main.hz, pair.z + side.hz) + 1.1,
    rise, steps: Math.min(4, Math.ceil(rise / 1.24)),
  };
  const landing = { ...deck, z1: deck.z1 + deck.steps * 1.45 };
  const low = item(c, Math.min(1.92, 11 / getProp(c).footprint.x),
    displaced ? angle - dir * (0.56 + rng() * 0.7) : 0.08);
  const front = place(low, x + dir * (displaced ? 0.8 : 3.7), landing.z1 + low.hz + 1.4);
  if (!across) return { deck, pieces: [main, pair, front], reserve: [landing] };
  // 沿左墙陈列时以主件为轴转过九十度，台阶、占地、朝向必须一起转。
  const pieces = [main, pair, front].map(p => ({
    ...p, x: x + (p.z - z), z: z - (p.x - x), hx: p.hz, hz: p.hx, ry: p.ry + Math.PI / 2,
  }));
  const base = { x0: x + (landing.z0 - z), x1: x + (landing.z1 - z),
    z0: z - (landing.x1 - x), z1: z - (landing.x0 - x) };
  return { deck: { ...deck, pivot: { x, z } }, pieces, reserve: [base] };
}

const SITES = [
  [-62, -44], [-55, -46], [-49, -44], [-43, -42], [-60, -32], [-51, -34],
  [-44, -32], [-35, -30], [-49, -23], [-41, -24], [-31, -26], [-29, -31],
  [-73, 4, true], [-70, 7, true], [-68, 11, true], [-72, 12, true],
];

// 后排紧凑台设在柱脚之间。下沿抬高，从同行意图上方露出来，台阶照样计入占地。
const HIGH_SITES = [
  [-43, -45], [-46, -42], [-52, -46], [-35, -35], [-31, -34], [-37, -33],
  [-34, -36], [-38, -36], [-33, -32], [-29, -35],
];
const WITH_GALLERY = [...SITES, ...HIGH_SITES.map(([x, z]) => [x, z, false, true])];

// 台阶前的小件可贴近两端，也可挪到台侧。遇到同行时给立牌和意图让路，不把道具夹在两者中间。
function fitLanding(set, blocked, frame, a, b) {
  const { pieces, reserve } = set;
  const front = pieces[2], base = reserve[0];
  const [u, v] = set.deck.pivot ? ['z', 'x'] : ['x', 'z'];
  const u0 = base[u + '0'], u1 = base[u + '1'];
  const v0 = base[v + '0'], v1 = base[v + '1'];
  const du = front['h' + u] + 1.1, dv = front['h' + v] + 1.1;
  let best = null;
  function offer(along, out, bias) {
    const p = { ...front, [u]: along, [v]: out };
    const r = footprint(p);
    if (!fits(r, blocked) || rectsIntersect(r, base)) return;
    const box = screenBox(p);
    const visible = frame.visibility(box);
    const score = visible - 0.42 * (coveredBy(box, a) + coveredBy(box, b)) + bias;
    if (!best || score > best.score) best = { p, r, score, visible, box };
  }
  offer(front[u], front[v], 0.055);
  for (const edge of [u0, u1]) {
    const dir = edge === u0 ? -1 : 1;
    offer(edge - dir * du, front[v], 0.04);
    offer(edge, front[v], 0);
  }
  // 相机在 +x、+z 侧。只取面向镜头的一翼，背面的小件即便投影落在空处也会被台基挡住。
  offer(u1 + du, v1 - dv, -0.04);
  offer(u1 + du, (v0 + v1) / 2, -0.08);
  offer(u1 + du, v0 + dv, -0.12);
  if (!best) return null;
  pieces[2] = best.p;
  reserve.push(best.r);
  return best;
}

function chooseDisplay(plan, blocked, frame, shell, hasAlly) {
  const { lamp } = shell;
  const glow = screenBox({ ...lamp, y: lamp.y - lamp.height, hx: 5.4, hz: 2 });
  const rng = createRng(plan.seed + ':display');
  const side = plan.axis === 'side';
  const deep = plan.axis === 'deep';
  let best = null, tried = 0;
  const sites = hasAlly ? WITH_GALLERY : SITES;
  for (const [cx, cz, across, raised] of sites) for (const dir of [-1, 1]) {
    const set = display(plan, cx + rng() * 4 - 2, cz + rng() * 4 - 2, dir, rng, across, raised);
    if (!fits(set.reserve[0], blocked)) continue;
    const a = screenBox(set.pieces[0]), b = screenBox(set.pieces[1]);
    const visible = frame.visibility(a);
    if (visible < 0.93) continue;
    const landing = fitLanding(set, blocked, frame, a, b);
    if (!landing) continue;
    const c = landing.box;
    const overlap = coveredBy(a, b) + coveredBy(a, c) + coveredBy(a, glow);
    // 优先保留这一层的构图方向，但允许严重遮挡时整组换位。相近的构图由种子裁决。
    const preferred = across ? side : !side && deep === (cz < -37);
    const pair = frame.visibility(b);
    const accessory = Math.min(pair, landing.visible);
    const preference = preferred ? 4.6 * Math.max(0, Math.min(1, (accessory - 0.5) / 0.34)) : 0;
    const score = preference + visible * 9 + pair * 4.6 + landing.score * 5.2
      - overlap * 3.2 - coveredBy(b, c) - coveredBy(b, glow) + rng() * 0.87;
    tried++;
    if (!best || score > best.score) best = { ...set, score, visible };
  }
  return best && { ...best, tried };
}

// 值守处总有一件还在原位，一件随时间撤走或倾斜。火盆也占格，避让主陈列与牌桌。
const DESK = {
  armory: ['toolRackSmith', 'crateWood'], cloister: ['sideTableNarrow', 'stoolThree'],
  collapse: ['barrelRainwater', 'sackOpen'], keep: ['shieldStack', 'crateWood'],
};
const LAMPS = [
  [-68, 10], [-62, 15], [-58, 21], [-71, 3], [-54, -29], [-39, -28], [-47, -17],
  [-64, -43], [-45, -43], [-23, -22], [-24, -29], [33, -29], [42, -27],
];
function firstFit(candidates, blocked, frame, rng, avoid) {
  let best = null, value = -Infinity;
  for (const candidate of candidates) {
    if (!fits(footprint(candidate), blocked)) continue;
    const box = screenBox(candidate);
    const score = frame.visibility(box) - avoid.reduce((n, b) => n + coveredBy(box, b), 0);
    if (score < 0.72) continue;
    const v = score + rng() * 0.34;
    if (v > value) { best = candidate; value = v; }
  }
  if (best) { blocked.push(footprint(best)); avoid.push(screenBox(best)); }
  return best;
}

// 首领自带的道具保留种类、朝向和行为。柱脚、召唤位或画外的旧落点改从两翼就近取空位。
// 祭坛是门下的固定件，交叉剑挂回闸柱。其余物件和普通房走同样的地面占用与视线检查。
function fitFixtures(guaranteed, shell, blocked, avoid, frame) {
  const sites = [[-55, -46], [-62, -43], [-47, -41], [-57, -36], [-68, -33], [-44, -29],
    [-53, -25], [-63, -23], [-49, -17], [-39, -19], [-70, 9], [-62, 14], [-72, 1], [-68, -8],
    [33, -18], [39, -13], [51, -24], [57, -12]];
  return guaranteed.map(g => {
    if (getProp(g.id).place === 'wallDecor') {
      return { ...g, onWall: true, x: shell.east, y: 12.6, z: shell.z + 3.6, ry: 0 };
    }
    const altar = g.id === 'altarDark';
    const scale = g.scale ?? (altar ? 1 : getProp(g.id).place === 'floorDecal' ? 1.95 : 1.55);
    let best, value = -Infinity;
    for (const [x, z] of [[g.x, g.z], ...sites]) {
      const candidate = place(item(g.id, scale, g.ry), x, z);
      const rect = footprint(candidate);
      if (!fits(rect, blocked)) continue;
      const box = screenBox(candidate);
      const separation = frame.visibility(box) - avoid.reduce((d, b) => d + coveredBy(box, b), 0);
      const score = separation + coveredBy(box, frame.bounds) - Math.hypot(x - g.x, z - g.z) / 420;
      if (score > value) { best = candidate; value = score; }
      if (altar) break;
    }
    // 外部配方过密时仍保留它原先明确指定的构图件，不让装饰缺位阻断进战。
    best ??= place(item(g.id, g.scale ?? 1, g.ry), g.x, g.z);
    blocked.push(footprint(best));
    avoid.push(screenBox(best));
    return { ...g, ...best };
  });
}

export function planFortressLayout(plan, recipe, keepout) {
  const boss = plan.kind === 'keep';
  const frame = roomFraming(recipe.encounter, boss, recipe.allyCount);
  const rng = createRng(plan.seed + ':stations');
  const shell = structure(plan, createRng(plan.seed + ':structure'));
  const blocked = [...keepout.hard, ...shell.supports];
  const avoid = [];
  // 首领至少留一只见光的火盆，尤其要保住燃焰术士转段时的火光。
  const fires = [];
  function addFire() {
    const lamp = firstFit(LAMPS.map(([x, z]) => place(item('brazierFire', 1.62 + rng() * 0.3),
      x + rng() * 3 - 1.5, z + rng() * 3 - 1.5)), blocked, frame, rng, avoid);
    if (lamp) fires.push(lamp);
  }
  if (boss) addFire();
  const guaranteed = fitFixtures(recipe.guaranteed ?? [], shell, blocked, avoid, frame);
  const exhibit = boss ? null : chooseDisplay(plan, blocked, frame, shell, recipe.allyCount > 0);
  const pieces = exhibit?.pieces ?? [];
  blocked.push(...(exhibit?.reserve ?? []));
  avoid.push(...pieces.map(screenBox));
  addFire();
  const [host, loose] = DESK[plan.kind];
  const desk = firstFit([[-75, -4], [-74, 1], [-73, 10], [-68, 15], [-50, -44], [-44, -28], [-39, -38], [-28, -25]]
    .map(([x, z]) => place(item(host, 1.85, 0.8 + rng() * 0.4), x, z)), blocked, frame, rng, avoid);
  const station = [];
  if (desk) {
    station.push(desk);
    const neighbors = [[2, desk.hz + 4.2], [-1, -desk.hz - 4.2], [desk.hx + 4.2, -2], [-desk.hx - 4.2, 1]];
    const accessory = firstFit(neighbors.map(([dx, dz]) =>
      place(item(loose, 1.55, rng() * 1.8), desk.x + dx, desk.z + dz)), blocked, frame, rng, avoid);
    if (accessory) station.push(accessory);
  }
  return { shell, exhibit, station, fires, guaranteed, trails: planTrails(recipe.encounter),
    reserve: blocked.slice(keepout.hard.length) };
}
