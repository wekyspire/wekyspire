// 南孚宫。文书沿街收进来，机器照旧运转，越往上越接近没有宾客的内廷。
// 这里只给已发生的战斗挑布景。固定战斗排两轮，可选路线不占下一间，也不消耗玩法随机流。
import { chapterStart, chapterOf, isBattleKind, kindStaticOf } from '../../../core/run/towerLayout.js';
import { createRng } from '../kit/scatter.js';
import { roomFraming, screenBox } from './roomFraming.js';
import { buildKeepout, rectsIntersect } from './roomKeepout.js';

const WINGS = [
  ['seal', 'post'],
  ['conductor', 'dial'],
  ['audience', 'banquet'],
];
const BOSS = {
  knightCommander: 'oath', candleWarden: 'belfry', bishopMarchand: 'chalice',
  oracleYes: 'verdict', oracleNo: 'verdict',
};
const START = chapterStart(1);
const pick = (rng, options) => options[Math.floor(rng() * options.length)];

function route(seed, floor) {
  const rng = createRng(seed + ':palace:route');
  // 第一扇门是街口的公署或工坊。内廷不排在门口，第二次经过同一部门会进到另一侧。
  const order = rng() < 0.5 ? [0, 1, 2] : [1, 0, 2];
  const second = rng() < 0.5 ? [1, 0, 2] : [0, 2, 1];
  const steps = order.concat(second.map(i => order[i]));
  const sides = WINGS.map(() => rng() < 0.5 ? 0 : 1);
  let index = 0, gap = 0;
  for (let f = START; f < floor; ++f) {
    if (isBattleKind(kindStaticOf(f))) { index++; gap = 0; }
    else if (['event', 'challenge'].includes(kindStaticOf(f))) gap++;
  }
  const fixed = isBattleKind(kindStaticOf(floor));
  const prev = steps[(index + steps.length - 1) % steps.length];
  const next = steps[index % steps.length];
  // 两次正战之间若连进两场支线，分别看未经过的部门的正厅与内间。
  const wing = fixed ? next : WINGS.findIndex((_, i) => i !== prev && i !== next);
  const side = (sides[wing] + (fixed ? Math.floor(index / 3) : gap)) % 2;
  return { wing, structure: WINGS[wing][side], axis: (Math.floor(rng() * 3) + index + (fixed ? 0 : gap + 1) + (index >= 3 ? 1 : 0)) % 3 };
}

export function planPalace(recipe, seed) {
  if (recipe.id !== 'palace') return null;
  const floor = recipe.towerFloor ?? START;
  if (chapterOf(floor) !== 1) return null;
  const rng = createRng(seed + ':palace:detail');
  const boss = kindStaticOf(floor) === 'boss';
  const guardian = boss ? recipe.encounter?.find(e => BOSS[e.defId])?.defId : null;
  const kind = boss ? { wing: 2, structure: BOSS[guardian] ?? 'oath', axis: 1 }
    : route(recipe.towerSeed ?? seed, floor);
  return {
    ...kind, guardian, towerFloor: floor, seed: seed + ':palace',
    apron: boss ? { x0: -38, x1: 48, z0: -67, z1: -24 } : null,
    wind: 0.72 + 0.45 * rng(), tide: rng(), high: rng() < 0.5,
    file: pick(rng, ['wine', 'bannerBlue', 'bannerRed']),
    // 编队只影响值班痕迹，召唤和击退不改开场的建筑、站位或存档。
    staff: (recipe.encounter ?? []).map(({ defId, slot }) => ({ defId, slot })),
  };
}

function bounds(p) {
  return { x0: p.x - p.hx, x1: p.x + p.hx, z0: p.z - p.hz, z1: p.z + p.hz };
}

function span(x, z, ry, w, d, height) {
  const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
  return { x, z, ry, hx: (c * w + s * d) / 2, hz: (s * w + c * d) / 2, height };
}

// 远端高台、斜向柜台和近侧廊下共用一个可见性测试。栏杆侵占不到演员脚下，
// 同行时把主件从耳朵和意图后面让出来。侧面另留出一条供挑灯人通过的过道。
export function planPalaceLayout(plan, recipe, keepout = buildKeepout(plan)) {
  const { visibility } = roomFraming(recipe.encounter, !!plan.apron, recipe.allyCount);
  const rng = createRng(plan.seed + ':floor');
  const boss = !!plan.apron;
  const high = plan.high ? 2.6 : 1.7;
  let best, merit = -Infinity;
  const candidates = [
    [-56, -60, 0.11], [-62, -50, 0.71], [-50, -37, 0.16],
    [-54, -57, 0.22], [-59, -46, 0.94], [-53, -39, 0.38],
    [-60, -58, 0.31], [-58, -55, 0.52], [-49, -42, 0.12],
    [-59, -54, 0.32], // 最后一处避开所有硬占地，不加随机偏移
  ];
  for (const [i, [cx, cz, angle]] of candidates.entries()) {
    const k = i === candidates.length - 1 ? 0 : 1;
    const x = cx + k * 7 * (rng() - 0.5), z = cz + k * 7 * (rng() - 0.5), ry = angle + k * 0.13 * (rng() - 0.5);
    const deck = span(x, z, ry, 32, 19, 33);
    const rect = bounds(deck);
    if (rect.x0 < -83 || rect.z0 < -74 || keepout.hard.some(b => rectsIntersect(rect, b))) continue;
    const focus = { ...span(x, z, ry, boss ? 20 : 18, 5.4, 22), y: high + 3 };
    const visible = visibility(screenBox(focus));
    const score = visible * 5 - (visible < 0.95 ? 2 : 0) + (i % 3 === plan.axis ? 0.36 : 0) + rng() * 0.24 - (k ? 0 : 1);
    if (score > merit) { best = { deck, focus, visible }; merit = score; }
  }
  if (!best) throw new Error('宫殿没有可用的高台');
  const { deck } = best;
  const reserve = [bounds(deck)];
  const station = [];
  // 同一幢楼的侧廊也在换班。按实际阵容放行李，再在两处之间试放拦绳或搬运车。
  const staff = plan.staff.map(e => e.defId);
  const cargo = staff.some(id => /^(recruitGunner|sniper|legionnaire|courtSquire|ironGuard|knightCommander)/.test(id))
    ? 'parade' : staff.some(id => /nymph/i.test(id)) ? 'dust' : staff.includes('lampClerk') ? 'tally' : null;
  const tender = cargo ?? ['postbag', 'coil', 'service'][plan.wing];
  function fit(id, slots, w, d, h, min) {
    let choice;
    for (const [x, z, yaw] of slots) {
      const p = span(x + rng() * 3, z + rng() * 3, yaw + rng() * 0.19, w, d, h);
      const box = bounds(p);
      if (box.x0 < -80 || [...reserve, ...keepout.hard].some(b => rectsIntersect(box, b))) continue;
      const visible = visibility(screenBox(p));
      if (visible >= min && (!choice || visible > choice.visible)) choice = { id, ...p, visible };
    }
    if (choice) { station.push(choice); reserve.push(bounds(choice)); }
  }
  const stool = tender === 'parade' ? 12.2 : 9.5;
  fit(tender, [[-76, -6, 1.1], [-74, 1, 1.2], [-77, -18, 1.1], [-74, -11, 0.77]], 11, 6, stool, 0.76);
  const aux = pick(rng, [['queue', 'cart'], ['pipe', 'cart'], ['queue', 'bench']][plan.wing]);
  fit(aux, [[-64, 10, 1.29], [-58, 12, 0.81], [-69, -21, 0.62], [-56, 18, 0.33], [-65, 2, 0.97]],
    15.6, 6.4, 7.1, 0.72);
  const shell = {
    door: { x: 33 + rng() * 3, w: 14, h: 25 }, high,
    span: [14, 20, 22][plan.wing] + rng() * 4, spring: [24, 28, 31][plan.wing] + rng() * 3.2,
    side: pick(rng, [['grille', 'panel'], ['rail', 'counterweight'], ['fold', 'balcony']][plan.wing]),
    lamp: { x: -79, y: 33 + 2 * rng(), z: -12 - 9 * rng(), height: 13.5 },
  };
  // 斜雨越过左墙。三处水痕接住值房的灯光，微动的涟漪和地面的碎笔共用落点。
  const water = createRng(plan.seed + ':leaks');
  const leaks = [[-75, 12], [-57, 5], [-44, 10]].map(([x, z]) =>
    ({ x: x + 6 * water(), z: z + 6 * water(), ink: 'water' }));
  for (const t of [17, 26]) leaks.push({
    x: deck.x + t * 0.63 + (water() - 0.5) * 8, z: deck.z + t,
    ink: plan.wing === 1 ? 'silver' : 'straw',
  });
  return { ...best, shell, reserve, station, leaks };
}

export function dressPalace(recipe, plan, keepout) {
  return { ...recipe, towerFloor: plan.towerFloor, palace: plan,
    layout: planPalaceLayout(plan, recipe, keepout) };
}
