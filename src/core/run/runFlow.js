import { createRunState } from '../state/runState.js';
import { createBattle } from '../flow/battle.js';
import { spawnEnemy } from './floorEnemyGenerator.js';
import { getAllyDefinition } from '../allies/registry.js';
import { getEnemyDefinition } from '../enemies/registry.js';
import { spawnRewards, isRewardsClaimed } from './rewards.js';
import { ascensionReady } from './ascension.js';
import { ensureShopStock } from './rooms/shop.js';
import { enterSlotRoom } from './rooms/slotMachine.js';
import { accrueBankInterest, consumePendingDebuffs, bankOnDeath, bankOnVisit } from './rooms/bank.js';
import { ensureGurpasStock } from './rooms/gurpas.js';
import { activeRelics, grantRelic } from './prep.js';
import { getRelicDefinition } from '../relics/registry.js';
import { draftRelic } from '../relics/draft.js';
import { applyRoute } from './routes.js';
import { recordKills } from './runStats.js';
import { currentQuestion } from './questions.js';

// run 层流程：普通确定性状态机，不套结算指令树（RUN_DESIGN §6）。
// 战斗层与奖励房分层（TOWER.md）——阶段机按楼层 kind 分岔：
//   战斗类层（battle/elite/boss）：prep → battle → reward → 下一层（**战后不进房**）
//   房间类层（rest/shop/event/challenge/market/myth/gurpas）：prep → room → 下一层
//   挑战事件选打：room 内 resolve 挂 pendingOutcome → completeRoom 切 battle → reward → 下一层
//   购物事件选店：pendingOutcome 换房到 shop（房内换房，不推进楼层）
//   → [ascension（训练达标时插入，§5.3）] → prep(下一层) → … → end
// 本文件只管阶段迁移与楼层表；奖励/房间内部逻辑在 rewards.js 与 rooms/ 内。

import {
  TOWER_TOTAL_FLOORS, chapterOf, kindStaticOf, isBattleKind, isRoomKind,
  roomOfKind, buildKindTable, deriveBattleSeed,
} from './towerLayout.js';

// ---- 塔结构（唯一事实源 = towerLayout.js）----
export const TOTAL_FLOORS = TOWER_TOTAL_FLOORS;                       // 67 = 18×3 + 13
export const isBossFloor = (floor) => kindStaticOf(floor) === 'boss';
// Boss 掉落遗物的稀有度带（下标 = chapterOf 的章号，0 起）。除 Boss 掉落外，遗物来源只剩
// 商店房（老虎机/售货机/银行机三机同房）与古尔帕斯，正常局一局只见 0-2 件
// （遗物系统对玩家不可见）——Boss 掉落是遗物的结构来源而非加餐。Boss 是里程碑，
// 掉落该有获得感：rarity 数组配 weights（章1 B 占 65%、章3 A 占 50%），等概率一半掉 C
// 会让掉落形同空气。
const BOSS_RELIC_DROP = Object.freeze([
  { rarity: ['C', 'B'], weights: { C: 35, B: 65 } },
  { rarity: ['B'] },
  { rarity: ['B', 'A'], weights: { B: 50, A: 50 } },
  { rarity: ['A'] },
]);
export { deriveBattleSeed }; // 定义在 towerLayout（建表掷取同源）；本文件转发导出一份（tools/broadcast.mjs 从这里取）

// 塔楼 kind 表：开局按种子一次定死（同种子同塔；事件层掷成 事件/战斗/商店），
// 小标尺据此向玩家展示楼层身份——房间是路径级战略信息，到层才掷等于对玩家藏牌。
// 派生流独立于 run.rng：表不消耗奖励主账本（否则读档重导会推歪后续奖励序列）。
export function buildRoomTable(seed, totalFloors = TOWER_TOTAL_FLOORS) {
  return buildKindTable(seed, totalFloors);
}

/** 本层 kind（消费口径）：读 kind 表——createRun 与 restoreRunFromSave 两入口必写；
 * 缺表即契约破裂（显式炸，不回落现场随机——那会静默消耗 rng 主账本）。 */
export function roomOf(run, floor) {
  return run.roomTable[floor];
}

// 遭遇生成：floorEnemyGenerator 按楼层分段池产出可序列化描述符。
import { generateEncounter } from './floorEnemyGenerator.js';

// ---- 建局 ----
// profile：跨局持久内容（故事模式接缝 §6.4；单次游玩传空，行为不变）。
// totalFloors：塔高覆盖位（故事模式可变更塔结构；测试用）。
// route：开局路线（routes.js）——体系专属起始牌组 + 体系能力（体修路线无灵脉赠送、
// 无基础能力）。route = null 显式跳过（裸 fixture/调试用）；
// 读档不经这里（restoreRunFromSave 恢复现场）。
export function createRun({ seed = 1, profile = null, player = null, totalFloors = TOWER_TOTAL_FLOORS, route = 'body' } = {}) {
  const run = createRunState({ seed, profile, player });
  run.totalFloors = totalFloors;
  run.roomTable = buildRoomTable(seed, totalFloors); // kind 表开局定死（同种子同塔）
  ensureEncounter(run);                              // 第 1 层必为 battle（编排保证）
  if (route) applyRoute(run, route);
  return run;
}

// ---- 阶段迁移 ----

function expectStage(run, stage) {
  if (run.gameStage !== stage) {
    throw new Error(`run 阶段不符：期望 '${stage}'，实际 '${run.gameStage}'（floor=${run.floor}）`);
  }
}

// prep → battle（战斗类楼层；房间类楼层走 enterRoomFromPrep）
export function enterBattle(run) {
  expectStage(run, 'prep');
  if (!run.encounter?.length) {
    throw new Error(`第 ${run.floor} 层没有遭遇（kind=${roomOf(run, run.floor)}）——房间层用 enterRoomFromPrep 进房`);
  }
  run.gameStage = 'battle';
  return run;
}

// 按当前 run 装配战斗单位与种子。单一事实源：headless（createRunBattle）与
// 真实游戏（runController → createBridge）共用，瑞米出战/种子派生规则改一处即可。
export function assembleBattle(run) {
  if (!run.encounter?.length) {
    throw new Error(`第 ${run.floor} 层没有遭遇（kind=${roomOf(run, run.floor)}）——战斗只能从战斗类层进入`);
  }
  const enemies = run.encounter.map(spawnEnemy); // 描述符 | 裸 id（测试直塞）
  // 敌人开局被动：onSpawn(unit, enemies) 在进战斗前执行——
  // 持盾像的群体初始盾要赶在玩家先手前生效（真·抗首回合爆发）。战斗内时点的开局特性
  // （塞牌类）不走此钩子，走敌方首拍行动（AddCard 只有战斗内才有 zones 可落）。
  for (const unit of enemies) getEnemyDefinition(unit.defId).onSpawn?.(unit, enemies);
  return {
    enemies,
    allies: (!run.storyMode || run.remi.drivenOff) ? [] : [getAllyDefinition('remi').createUnit()],
    seed: deriveBattleSeed(run.seed, run.floor),
  };
}

// 按当前遭遇装配战斗（战斗种子 = derive(runSeed, floor)；瑞米是故事模式同伴，
// 肉鸽模式不出战），故事模式里被打跑则不再出战直至营地找回。
export function createRunBattle(run, { presenter = null, config = {} } = {}) {
  expectStage(run, 'battle');
  const { enemies, allies, seed } = assembleBattle(run);
  return createBattle({ runState: run, enemies, allies, seed, presenter, config });
}

// 战斗终局回写：胜利 → reward（生成战后固定奖励）；失败 → end(defeat)。
// battle 传入时同步瑞米状态：HP 归零 = 被打跑（§3），之后不再出战直至营地找回。
// Boss 通关奖励：HP 回满——章间是头号死亡漏斗，「险胜 Boss 带残血进下一章被处刑」
// 由满血进章化解；营地休整比例相应下调（见 camp.js 的 restHealRatio）。
export function finishBattle(run, verdict, battle = null) {
  expectStage(run, 'battle');
  const remi = battle?.battleState.allies.find(a => a.defId === 'remi');
  if (remi?.isDead()) run.remi.drivenOff = true;
  if (verdict === 'victory') {
    // 战绩统计：胜利 = 出场敌人全歼，按编成一次性记账（结算屏「讨伐」数据源）
    recordKills(run, battle?.battleState?.enemies);
    // 遗物的战斗胜利钩子：**run 级资源只在 run 层改**（战斗内订阅不得直写 run 状态）。
    // 放在 spawnRewards 之前——遗物收益与战后奖励分开记账。
    for (const id of activeRelics(run)) getRelicDefinition(id).onBattleVictory?.(run, battle);
    if (isBossFloor(run.floor)) {
      run.pendingCardRemoval += 1; // Boss 奖励：删卡机会（§2.1）——Shell 领完奖励就地弹选卡（放弃即作废，不留存）
      run.player.hp = run.player.maxHp; // 章间休整：HP 回满
      // Boss 掉落遗物：抽取走 draft.js 统一 SDK（权重/门禁/驱重/池空兜底集中一处，
      // Boss 掉落只是又一个调用方）；特写由 Shell 的拥有集差分自动兜，这里不声明演出。
      const drop = BOSS_RELIC_DROP[chapterOf(run.floor)];
      const relicId = draftRelic(run, { rarity: drop.rarity, weights: drop.weights });
      if (relicId) grantRelic(run, relicId);
    }
    run.gameStage = 'reward';
    // 来源通道（等阶门禁按来源制）：精英/Boss 战后走
    // elite 通道（B/A 分布——A 直出只挂在这里）；普通战后走 normal（C/B，上限 B）。
    // encounter 元素可能是缩放描述符（{defId,...}），取 defId 反查。
    const defIdOf = (e) => (typeof e === 'string' ? e : e?.defId);
    const isEliteFight = (run.encounter ?? []).some(e => getEnemyDefinition(defIdOf(e)).difficulty?.elite);
    spawnRewards(run, { channel: (isBossFloor(run.floor) || isEliteFight) ? 'elite' : 'normal' });
  } else {
    run.gameStage = 'end';
    run.result = 'defeat';
    bankOnDeath(run);   // 死亡导致银行机存款清空（SLOT_MACHINE.md）
  }
  // 跨战斗恶魔词条：本场已消耗一场
  consumePendingDebuffs(run);
  return run;
}

// reward 阶段完成（奖励领取逻辑在 rewards.js；未抉择完奖励不允许推进）。
// 战斗层打完**直接下一层**——「进房」只发生在 prep（enterRoomFromPrep）。
export function completeRewards(run) {
  expectStage(run, 'reward');
  if (!isRewardsClaimed(run)) throw new Error('战后奖励尚未领取，不能离开 reward 阶段');
  run.rewards = null;
  return advanceFloor(run);
}

// 进房副作用（唯一权威口径；enterRoomFromPrep / completeRoom 换房 / debug ops 共用）：
// 商店房 = 三机同房（售货机掷货架 + 老虎机赠免费抽 + 银行机记一次到访）；
// 古尔帕斯进店掷货架（同层不重掷）。事件抽取是懒取（eventScriptOf 首取掷），无进房钩子。
export function enterRoomEffects(run, room) {
  run.currentRoom = room;
  run.gameStage = 'room';
  if (room === 'shop') {
    ensureShopStock(run);
    enterSlotRoom(run);   // 老虎机进房赠免费抽（含银行配对语义：见银行机一次，递减黑名单）
    bankOnVisit(run);
  }
  if (room === 'gurpas') ensureGurpasStock(run);
  return run;
}

// prep → room（房间类楼层的唯一进房入口；战斗类楼层走 enterBattle）。
export function enterRoomFromPrep(run) {
  expectStage(run, 'prep');
  const kind = roomOf(run, run.floor);
  if (!isRoomKind(kind)) {
    throw new Error(`本层不是房间层（kind=${kind}），prep 只能进战斗或房间层之一`);
  }
  return enterRoomEffects(run, roomOfKind(kind));
}

// room 阶段完成（房间内部逻辑在 rooms/，本函数只迁移阶段）。
// 训练 = 必做阶段且先于篝火——campTraining/training 房未训练不许离房。进阶事件已在
// 训练开始时房内先行（beginTraining），下面的达标检查保留为兜底（编排层异常漏播时
// 离房仍能接上）。
// 离房义务门（问句协议单一执法点）：任何待答问句（包未开/产出未领/词条未选/尾款
// 未清……）都不许离房——答案可以是放弃，但必须玩家亲手给出。shell/场景端的检查
// 只是提示 UX，执法在这里（headless 直调同样被拦）。
// 事件结局出口（pendingOutcome，由事件 resolve 挂起、事件过场播完才执行）：
//   battle = 挑战事件选打——切战斗（战后奖励走 completeRewards 推进楼层）；
//   room   = 购物事件选店——房内换房（不推进楼层，商店义务门接管）。
//   event  = 接续同层的另一件事（独立选择与结算，不再掷事件池）。
//   victory = 在云海结算，保留实际到达层数。
export function completeRoom(run) {
  expectStage(run, 'room');
  const room = run.currentRoom;
  if (room === 'campTraining' && !run.roomData?.trained) {
    throw new Error('训练是必做阶段：先完成训练才能离开');
  }
  const question = currentQuestion(run);
  if (question) {
    throw new Error(`房间还有未决事项（${question.kind}）：先处理完再离开`);
  }
  const outcome = run.roomData?.pendingOutcome ?? null;
  run.currentRoom = null;
  run.roomData = null;
  if (outcome?.battle) {
    run.encounter = outcome.battle;
    run.gameStage = 'battle';
    return run;
  }
  if (outcome?.room) {
    return enterRoomEffects(run, outcome.room);
  }
  if (outcome?.event) {
    run.roomData = { eventId: outcome.event };
    return enterRoomEffects(run, 'event');
  }
  if (outcome?.victory) {
    run.gameStage = 'end';
    run.result = 'victory';
    return run;
  }
  if (room === 'campTraining' && ascensionReady(run)) {
    run.gameStage = 'ascension';
    return run;
  }
  return advanceFloor(run);
}

// 当层遭遇按 kind 生成（战斗类层才有遭遇；advanceFloor / createRun / 调试跳层共用）。
export function ensureEncounter(run) {
  const kind = roomOf(run, run.floor) ?? null;
  run.encounter = isBattleKind(kind) ? generateEncounter(run) : null;
  return run;
}

// 进入下一层：登顶 → end(victory)；否则回 prep。房间类层无遭遇（enemy 预告层不显示）。
export function advanceFloor(run) {
  run.floor += 1;
  if (run.floor > run.totalFloors) {
    run.gameStage = 'end';
    run.result = 'victory';
    return run;
  }
  run.gameStage = 'prep';
  // 银行机计息（SLOT_MACHINE.md：每过一层连击 +1 并按档位结算存款利息）
  accrueBankInterest(run);
  ensureEncounter(run);
  return run;
}
