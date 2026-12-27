// 第一章的要塞布景。在已确定的战斗房里按旅途安排建筑用途，楼层种子负责局部变化。
// 不推断玩家所在房型，不回写共享配方，也不消耗旅途与战斗随机流。
import { isBattleKind, kindStaticOf, chapterOf, nextBossFloor } from '../../../core/run/towerLayout.js';
import { createRng } from '../kit/scatter.js';
import { planFortressLayout } from './fortressLayout.js';
import { buildKeepout } from './roomKeepout.js';

const BOSS_FLOOR = nextBossFloor(1);
const HALLS = [
  { kind: 'armory', banner: '旧旗', breeze: 0.76,
    tags: { barrack: 3.6, generic: 1.3, container: 0.9, rubble: 1.3 },
    terrain: { amp: 11, fissures: 0, slopes: 1 }, slabs: 7,
    structures: ['hoist', 'loft'],
    groups: [
      ['weaponRack', 'armorStand', 'crateLong'],
      ['bowRack', 'arrowTarget', 'barrelWood'],
      ['weaponCart', 'spearBundle', 'ropeCoil'],
    ] },
  { kind: 'cloister', banner: '旧旗', breeze: 0.43,
    tags: { chapel: 4.5, cloth: 2.8, generic: 1.1, crypt: 3.3, rubble: 0.9 },
    terrain: { amp: 7, fissures: 0, slopes: 0 }, slabs: 4,
    structures: ['arcade', 'choir'],
    groups: [
      ['altarStone', 'lecternPodium', 'benchHall'],
      ['mapTable', 'prieDieu', 'bookStack'],
      ['benchStone', 'urnLidded', 'scrollRolls'],
    ] },
  { kind: 'collapse', banner: '藤架', breeze: 1.1,
    tags: { nature: 4.2, rubble: 5, stone: 2.2, generic: 0.9 },
    terrain: { amp: 17, fissures: 2, slopes: 2 }, slabs: 13,
    structures: ['pens', 'rafters'],
    groups: [
      ['wellIndoor', 'barrelRainwater', 'ropeCoil'],
      ['barricadeWood', 'barrelWood', 'logPile'],
      ['boulderMossy', 'spearBundle', 'rubblePile'],
    ] },
];
const KEEP = { kind: 'keep', banner: '旧旗', breeze: 0.65, structures: ['portcullis'] };

// 前三间固定战斗各取一种，下一轮反序错位。只用楼层表计数，读档、跳层与挑战事件不改变顺序。
function hallFor(seed, floor) {
  const route = createRng(seed + ':fortress:route');
  const offset = Math.floor(route() * HALLS.length);
  const direction = route() < 0.5 ? -1 : 1;
  let index = 0;
  for (let i = 1; i < floor; i++) if (isBattleKind(kindStaticOf(i))) index++;
  const order = [0, 1, 2, 1, 0, 2];
  const fixed = isBattleKind(kindStaticOf(floor));
  const next = order[index % order.length];
  // 可选战已由旅途决定是否进入。只插入相邻两座固定厅都没用过的那一种，不改变后面的轮次。
  const previous = order[(index + order.length - 1) % order.length];
  const step = fixed ? next : 3 - previous - next;
  const hall = HALLS[(3 + offset + direction * step) % 3];
  // 同一用途再次出现时换一种承重结构。路线上只数固定战斗，挑战和事件战不占位。
  const lap = fixed ? Math.floor(index / 3) % 2 : floor % 2;
  const variant = (Math.floor(route() * 2) + lap) % 2;
  // 位置也分两轮。按用途错位，使同一种厅堂第二次必定换偏好，且两轮交界不连用同一侧。
  const start = Math.floor(route() * 3);
  const axis = ['deep', 'near', 'side'][(start + step + 2 * lap) % 3];
  // 每个厅独立推进。初遇或有收整，重访时至少换掉一组展品。
  const state = createRng(seed + ':fortress:' + hall.kind);
  const first = state() < 0.69 ? 0 : 1;
  const group = lap ? (first === 1 || state() < 0.54 ? 2 : 1) : first;
  return { ...hall, structure: hall.structures[variant], axis, group };
}

export function planFortress(recipe, seed) {
  if (recipe.id !== 'fortress' && recipe.id !== 'boss') return null;
  const floor = recipe.towerFloor ?? (recipe.id === 'boss' ? BOSS_FLOOR : 1);
  if (chapterOf(floor) !== 0) return null;
  const rng = createRng(seed + ':fortress:detail');
  const hall = recipe.id === 'boss' ? KEEP : hallFor(recipe.towerSeed ?? seed, floor);
  // 宽体首领的前爪和落地特效伸到一般站位之外。平整这一段，也禁止翘板横切爪痕。
  const apron = hall === KEEP ? { x0: -38, x1: 46, z0: -67, z1: -25 } : null;
  // 程序仍在照料展厅，越往上，兽群侵入陈列区的痕迹越多。
  const age = Math.min(1, (floor - 1) / (BOSS_FLOOR - 1));
  const pick = hall.group ?? 2;
  return {
    ...hall, towerFloor: floor, apron, age, guardian: apron ? recipe.encounter?.[0]?.defId : undefined,
    condition: ['kept', 'empty', 'claimed'][pick],
    cluster: hall.groups?.[pick] ?? [], structure: hall.structure ?? hall.structures[0],
    bannerX: -55 + (rng() - 0.5) * 9,
    wind: hall.breeze * (0.84 + rng() * 0.32),
    seed: seed + ':fortress',
  };
}

export function dressFortress(recipe, plan, keepout) {
  if (!plan) return recipe;
  const add = plan.tags ?? {};
  const layout = planFortressLayout(plan, recipe, keepout ?? buildKeepout(plan));
  return {
    ...recipe, towerFloor: plan.towerFloor, fortress: plan, layout,
    floor: { ...recipe.floor, slabCount: plan.slabs ?? 4, patches: 0,
      terrain: { ...recipe.floor.terrain, ...plan.terrain } },
    facade: { ...recipe.facade, structureProb: 0.13, structureOverlapProb: 0,
      decorProb: { high: 0.045, mid: 0.12, low: 0.065 }, tags: { ...recipe.facade.tags, ...add } },
    guaranteed: layout.guaranteed, fires: layout.fires, decals: { ...recipe.decals, count: 0 },
    ceiling: { chandeliers: 0 },
  };
}

// 从实际墙面扣掉扶壁、破洞与塌口，选最靠近预期构图的一段完整墙。空间不够就只挂旧旗。
export function chooseFortressBay(plan, wall) {
  const blocks = [...wall.relief, ...(wall.skin?.holes || [])].sort((a, b) => a.u0 - b.u0);
  let left = -83, best = null;
  for (const b of [...blocks, { u0: -24, u1: -24 }]) {
    const right = Math.min(-24, b.u0);
    if (right - left >= 14) {
      const half = Math.min(14, (right - left) / 2 - 0.6);
      const center = Math.max(left + half + 0.6, Math.min(right - half - 0.6, plan.bannerX));
      const score = half - Math.abs(center - plan.bannerX) * 0.8;
      if (!best || score > best.score) best = { center, half, score };
    }
    left = Math.max(left, b.u1);
    if (left >= -24) break;
  }
  return best;
}
