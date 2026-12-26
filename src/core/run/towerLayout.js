// towerLayout：塔楼楼层表（TOWER.md）——塔结构的**唯一事实源**。
//
// 战斗与奖励房分为不同楼层，房间类型展开为独立楼层。楼层语义 = **显式 kind 表**：
// 编排开局定死、局间零结构随机，随机性来自事件内容、遭遇编成与事件层的战斗/商店掷取。
//
// kind 谱系：
//   battle    普通战斗（战后 = 金币 + 卡包三选一，打完直接下一层，战后不进房）
//   elite     精英战斗（elite 通道战后奖励）
//   boss      Boss 战（删卡 + 回满血 + 掉遗物 + elite 通道）
//   rest      休息房 = 营地 & 训练场合并房（currentRoom 'campTraining'）
//   shop      商店房（老虎机 + 银行机 + 售货机三机同房）
//   event     随机事件层——建表时按种子掷成 事件/战斗/商店（见 EVENT_ROLL）
//   challenge 挑战事件（固定事件，三选一：精英战/普通战/安全小路）
//   market    购物事件（固定事件，本层分岔：变商店房/金钱事件）
//   restEvent 休息事件（固定事件：进休息房篝火休整（无训练桩）或领取其它补给）
//   myth      断剑神龛（肉鸽专属遗物、S 阶重铸、疗伤）
//   gurpas    古尔帕斯之店
//
// 章 1-3 共用同一张 18 层表（TOWER.md「前三章节固定为18层」）；章 4 为 13 层表
// （三将军、怪异的瑞米、神兵躯壳、何其正残影四场试炼），总层数 67。
//
// band 坐标：敌人难度带、遭遇模板区间、Boss 池等**内容侧全量使用 1..44 的 band 绝对坐标**，
// 塔层 → band 坐标经 bandFloor() 线性映射：章起点对齐章起点、章末
// Boss 对齐章末 Boss（ch1-3：rel1→1 … rel17→11；ch4：rel1→34 … rel13→44）。

import { createRng, weightedPick } from '../state/rng.js';

// ---- 章 1-3 共用表（TOWER.md 编排；下标 0 = 章内第 1 层）----
const CH1_3_LAYOUT = Object.freeze([
  'battle', 'battle', 'event', 'rest', 'shop', 'challenge', 'battle', 'battle', 'event',
  'event', 'restEvent', 'elite', 'battle', 'challenge', 'market', 'rest', 'boss', 'myth',
]);
// ---- 章 4 表（TOWER.md：考验 = 普通战斗；8/9/10/13 为 Boss 位）----
const CH4_LAYOUT = Object.freeze([
  'myth', 'battle', 'gurpas', 'battle', 'battle', 'rest', 'shop',
  'boss', 'boss', 'boss', 'myth', 'rest', 'boss',
]);

const CHAPTER_LAYOUTS = Object.freeze([CH1_3_LAYOUT, CH1_3_LAYOUT, CH1_3_LAYOUT, CH4_LAYOUT]);

export const TOWER_TOTAL_FLOORS = CHAPTER_LAYOUTS.reduce((s, l) => s + l.length, 0); // 67
/** 正式版故事模式开放至第一章，肉鸽开放全塔。 */
export const FIRST_CHAPTER_FLOORS = CHAPTER_LAYOUTS[0].length; // 18

// 各章绝对楼层起点（下标 = 章号 0 起；与 CHAPTER_LAYOUTS 累计长度对账）
const CHAPTER_STARTS = [1, 19, 37, 55];

export function chapterOf(floor) {
  let ch = 0;
  for (let i = 0; i < CHAPTER_STARTS.length; i++) if (floor >= CHAPTER_STARTS[i]) ch = i;
  return ch;
}

export const chapterStart = (ch) => CHAPTER_STARTS[Math.max(0, Math.min(ch, CHAPTER_LAYOUTS.length - 1))];
export const chapterLength = (ch) => CHAPTER_LAYOUTS[Math.max(0, Math.min(ch, CHAPTER_LAYOUTS.length - 1))].length;
export const floorInChapter = (floor) => floor - chapterStart(chapterOf(floor)) + 1;

/** 楼层的**静态** kind（建表掷取前的编排原样；越界返回 null）。 */
export function kindStaticOf(floor) {
  if (!Number.isInteger(floor) || floor < 1 || floor > TOWER_TOTAL_FLOORS) return null;
  return CHAPTER_LAYOUTS[chapterOf(floor)][floorInChapter(floor) - 1] ?? null;
}

/** 战斗类楼层（进战斗、有战后奖励；房间只从 prep 进，战后不进房）。 */
export const isBattleKind = (kind) => kind === 'battle' || kind === 'elite' || kind === 'boss';
/** 房间类楼层（prep 直接进房，无战斗）。 */
export const isRoomKind = (kind) =>
  kind === 'rest' || kind === 'shop' || kind === 'event' || kind === 'challenge'
  || kind === 'market' || kind === 'restEvent' || kind === 'myth' || kind === 'gurpas';

/** kind → currentRoom 值。 */
export const roomOfKind = (kind) => ({
  rest: 'campTraining',
  myth: 'event', challenge: 'event', market: 'event', restEvent: 'event',
}[kind] ?? kind);

/** 固定事件层的事件 id（普通 event 层走加权池，见 rooms/event.js）。 */
export function fixedEventOfKind(kind, run = null) {
  if (run && !run.storyMode) {
    const ch = chapterOf(run.floor);
    const rel = floorInChapter(run.floor);
    if (ch === 1 && kind === 'market') return 'nightPost';
    if (ch === 2 && kind === 'restEvent') return 'lastBoat';
    if (ch === 2 && kind === 'myth' && run.totalFloors > run.floor) return 'cloudGate';
    if (ch === 3 && kind === 'myth') return rel === 1 ? 'cloudReply' : 'lastFolio';
  }
  return ({ challenge: 'challenge', market: 'market', restEvent: 'restEvent', myth: 'myth' })[kind] ?? null;
}

/** ≥ floor 的最近 Boss 层（无则塔顶）。 */
export function nextBossFloor(floor) {
  for (let f = Math.max(1, floor); f <= TOWER_TOTAL_FLOORS; f++) {
    if (kindStaticOf(f) === 'boss') return f;
  }
  return TOWER_TOTAL_FLOORS;
}

// ---- band 坐标（见文件头）----
export const BAND_START = [1, 12, 23, 34]; // band 坐标各章起点（章末 Boss = 11/22/33/44）
// 章末 Boss 位（章 1-3 = rel17、章 4 = rel13）：band 映射把章末 Boss 位精确对齐 band 坐标
// 的章末（章 1-3 分母 16、章 4 分母 12）。章 4 前三个 Boss 位是途中 Boss，映射按章末锚。
const CHAPTER_BOSS_REL = CHAPTER_LAYOUTS.map(l => l.lastIndexOf('boss') + 1);
export function bandFloor(floor) {
  const ch = chapterOf(floor);
  const rel = floorInChapter(floor);
  return BAND_START[ch] + (rel - 1) * 10 / (CHAPTER_BOSS_REL[ch] - 1);
}

// ---- 建表（开局定死；同种子同塔）----
// 事件层掷取权重：普通事件为主，偶发战斗/商店补充结构随机性。
const EVENT_ROLL = Object.freeze({ event: 60, battle: 25, shop: 15 });

// 战斗种子派生：同 runSeed 同 floor 恒定，整局可复现（RUN_DESIGN §6.1）。
// 建表掷取（下方）与战斗装配同源；runFlow.js 转发导出一份（tools/broadcast.mjs 从那里取）。
export function deriveBattleSeed(seed, floor) {
  let h = (seed ^ Math.imul(floor, 0x9E3779B9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45D9F3B) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

// 房间表派生流独立于 run.rng：表不消耗奖励主账本（否则读档重导会推歪后续奖励序列）。
const ROOM_TABLE_SALT = 0x5F3A9C17;

/**
 * 塔楼 kind 表（1 起下标，totalFloors 可截短）。
 * `event` 编排位掷成具体 kind（事件/战斗/商店），其余层原样落地。掷取按楼层序
 * 消费同一条派生 rng：同种子同塔，重导同分布。
 */
export function buildKindTable(seed, totalFloors = TOWER_TOTAL_FLOORS) {
  const rng = createRng(deriveBattleSeed(seed, ROOM_TABLE_SALT));
  const table = new Array(Math.min(totalFloors, TOWER_TOTAL_FLOORS) + 1).fill(null);
  for (let f = 1; f < table.length; f++) {
    const kind = kindStaticOf(f);
    table[f] = kind === 'event' ? rollEventFloor(rng) : kind;
  }
  return table;
}

function rollEventFloor(rng) {
  return weightedPick(Object.entries(EVENT_ROLL), rng)[0];
}
