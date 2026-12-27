import { createRng } from './rng.js';

// battleState：单场战斗寿命，进战斗装配、战斗结束销毁。
// zones 为有序数组（牌序玩法依赖顺序）；牌的 zone 不显式存储在 runtime 上，
// 由 zoneOf 反查派生，防双写失同步。
// 牌库 = 唯一循环区（FIFO：顶抽底还，无弃牌堆、无重洗）；打出/弃置/换牌/解除咏唱
// 等原因离手的非消耗卡一律落牌库底（数组尾），牌库抽空抽牌即落空。
// pending = 结算区（结算中的卡——主语或宾语）：跨节拍持有卡牌的指令先入 pending、
// 末段 zoneOf 校验后落位（惯例见 AGENTS.md）；单节拍原子指令（弃/焚/移）不经 pending。
// 与 battleState.pendingInput（输入仲裁）、sequencer 的 'pending'（演出状态）仅词根相同，互不相干。
// 咏唱无槽位、无激活数上限：咏唱卡与普通卡同住四区，激活态存 skillRuntime.isActivated
// （仅手牌中可为真，任何离手路径由指令层统一熄灭）；其压力走手牌上限的加权口径
// （激活咏唱按咏唱值计多张手牌，见 skills/helpers.js 的 effectiveHandCount）。
export const ZONES = ['hand', 'deck', 'burnt', 'pending'];

export function createBattleState({ enemies = [], allies = [], seed = 1 } = {}) {
  for (const e of enemies) e.side = 'enemy';
  for (const a of allies) a.side = 'player';
  return {
    enemies,        // 敌方单位（有序 = 行动顺序；死亡单位留在数组中，靠 isDead() 过滤）
    allies,         // 我方 AI 队友（如瑞米；有序 = 行动顺序，玩家回合先于玩家行动）
    zones: {
      hand: [],       // 手牌（有序，位置有语义：两侧/最右等；激活的咏唱卡也住这里）
      deck: [],       // 牌库（有序 FIFO：顶 = index 0 = 下次抽的卡；离手卡回尾 = 牌库底）
      burnt: [],      // 焚毁区（消耗卡去处，本场不回流）
      pending: [],    // 结算区（正在发动/被跨节拍结算搬运的卡；正常时序在结算树内清空，终局由 PostBattle 兜底）
    },
    turn: { count: 0, side: 'player' },             // side: 'player' | 'enemy'
    lastPlayerTarget: null, // 主角最后攻击过的敌人 uniqueID（瑞米索敌口径；null = 本场尚未攻击过）
    // 本场战斗级数值修正（内容侧只经 prep.applyBattleModifier 写入；随本对象一起消失，
    // 故「本场 +1 上限」类效果不需要任何战后回滚）。
    modifiers: { maxMana: 0, maxActionPoints: 0, attack: 0, defense: 0, maxHandSize: 0, chantCapacity: 0 },
    // 本场战斗的恶魔词条标量（银行机超额取款；PreBattle 从 run.pendingDebuffs 折入）：
    // { blind, drawPenaltyTurns, noManaRegenTurns, deathAtTurnEnd, dotFromTurn }
    debuffs: { blind: false, drawPenaltyTurns: 0, noManaRegenTurns: 0, deathAtTurnEnd: 0, dotFromTurn: null },
    swapCount: 0,       // 本场换牌次数（换牌费用 = swapBaseCost + swapCount）
    // 战斗寿命的内容私有标量收纳位（计数器/一次性旗标/回合标记/内容↔core 共享通道），
    // 随 battleState 一起消失，不需要任何战后回滚。共享通道用扁平语义键
    // （skipEnemyTurns/turnDrawBonus/chantWeightDiscount/bladeDoubleArmed/selfImmolateDouble），
    // 内容私有键带内容 id 前缀防碰撞（'ability:boxer:plays'）。
    // 纪律：这类状态一律放这里——不藏订阅闭包（重注册静默归零、dump 不可见），
    // 不在顶层惰性裸写字段。
    scratch: {},
    history: freshHistory(),
    rng: createRng(seed),
  };
}

// 换牌费用 = swapBaseCost + 本场换牌次数（首次 0，每次 +1）
export function swapCostOf(battleState) {
  return battleState.config.swapBaseCost + battleState.swapCount;
}

export function freshHistory() {
  const counters = () => ({
    played: 0, drawn: 0, discarded: 0, burnt: 0,
    // 本回合打出的卡 defId 明细（按打出顺序）——「打出过 N 张瞬击/火牌」类判据用；
    // 只在 turn 级有意义（battle 级不累计，freshHistory 共用工厂照带一份无害）。
    playedCards: [],
    // 本回合累计消耗的魏启（实付量：X 费全押/透支/减免都按 clamp 后真值）——
    // 「每消耗过 N 蓝回 M 蓝」类引擎卡（余热系列）的读数口径；由 battleRoot 的
    // core:manaLedger 订阅累加，resetTurnHistory 随回合重置。
    manaConsumed: 0,
  });
  return { turn: counters(), battle: counters() };
}

export function resetTurnHistory(battleState) {
  const counters = freshHistory().turn;
  battleState.history.turn = counters;
}

// 反查卡牌所在 zone：'hand' | 'deck' | 'burnt' | 'pending' | null
export function zoneOf(battleState, uniqueID) {
  for (const name of ZONES) {
    if (battleState.zones[name].some(c => c.uniqueID === uniqueID)) return name;
  }
  return null;
}

// 按 uniqueID 取卡牌实例（任意 zone，按 ZONES 序扫）；不在任何 zone → null（过期引用无害）
export function cardById(battleState, uniqueID) {
  for (const name of ZONES) {
    const card = battleState.zones[name].find(c => c.uniqueID === uniqueID);
    if (card) return card;
  }
  return null;
}

// 在 zone 内/间移动卡牌（保持数组为唯一事实源）
export function moveCard(battleState, uniqueID, toZone, { index = null } = {}) {
  const from = zoneOf(battleState, uniqueID);
  if (!from) throw new Error(`卡牌 ${uniqueID} 不在任何 zone`);
  const fromArr = battleState.zones[from];
  const i = fromArr.findIndex(c => c.uniqueID === uniqueID);
  const [card] = fromArr.splice(i, 1);
  const toArr = battleState.zones[toZone];
  if (index === null) toArr.push(card);
  else toArr.splice(index, 0, card);
  return card;
}

// 手牌位置查询（两侧/索引，供"飞刀弃两侧"类机制）
export function handNeighbors(battleState, uniqueID) {
  const hand = battleState.zones.hand;
  const i = hand.findIndex(c => c.uniqueID === uniqueID);
  if (i < 0) return { left: null, right: null };
  return { left: hand[i - 1] ?? null, right: hand[i + 1] ?? null };
}

// ---- 单位选择器（主语/宾语解析用） ----

export function aliveEnemies(battleState) {
  return battleState.enemies.filter(e => !e.isDead());
}

export function aliveAllies(battleState) {
  return battleState.allies.filter(a => !a.isDead());
}

// 默认攻击目标：第一个存活敌人
export function firstAliveEnemy(battleState) {
  return aliveEnemies(battleState)[0] ?? null;
}

// 某阵营的全部存活单位（我方 = 存活盟友 + 玩家本体）
export function unitsOfSide(battleState, player, side) {
  if (side === 'enemy') return aliveEnemies(battleState);
  const units = [...aliveAllies(battleState)];
  if (!player.isDead()) units.unshift(player);
  return units;
}

// 全场存活单位
export function allAliveUnits(battleState, player) {
  return [...unitsOfSide(battleState, player, 'player'), ...aliveEnemies(battleState)];
}

// ---- 敌排固定槽位（槽位位置定死，数量增减不重排）----
// slot = 敌人在敌排的固定站位号（0 起，标量随单位可序列化），位置换算在舞台槽位表
// （stage/scenes：slotTransform 敌排分支）。分配规则：
//   · 初始编成按「对称集合」占槽——1 只居中（Boss 单挑位）、3 只满幅；
//   · 战斗中召唤默认取最低空槽，成队的随从优先填该编成里的空位；
//   · 占用口径 = 活体或假死（将复苏的尸体还躺着，别让新怪叠上去）；真死单位的槽位可被
//     复用（尸体隐藏，同槽无视觉冲突），召唤型 Boss 杀完仆从还能再召。
// 上限 = DEFAULT_MAX_ENEMIES（唯一全局常量，禁止各处写死）：召唤守卫的缺省值，
// 同时是舞台槽位表长度（ENEMY_SLOT_COUNT 派生自它）——初始编成与召唤同一口径。
export const DEFAULT_MAX_ENEMIES = 5;
export const ENEMY_SLOT_COUNT = DEFAULT_MAX_ENEMIES; // 舞台槽位表长度（dungeon.js 表条数须与之一致）

// 初始编成对称占槽表（下标 = 初始敌数 - 1；表长随 DEFAULT_MAX_ENEMIES 走，
// 加槽时在此补对应行，超出防御性回落到顺序占槽）
export const ENEMY_INITIAL_SLOTS = Object.freeze([
  [2],             // 1 只：正中（Boss 单挑位）
  [1, 3],          // 2 只：对称两翼
  [0, 2, 4],       // 3 只：满幅三连
  [0, 1, 3, 4],    // 4 只：对称四连（中留一门给召唤）
  [0, 1, 2, 3, 4], // 5 只：满员
]);

export function enemySlotCap(battleState) {
  return battleState.config.maxEnemies;
}

// 初始编成占槽（createBattle 装配后调用一次）
export function assignInitialEnemySlots(battleState) {
  const n = battleState.enemies.length;
  const fill = n >= 1 && n <= ENEMY_SLOT_COUNT ? ENEMY_INITIAL_SLOTS[n - 1] : null;
  battleState.enemies.forEach((e, i) => {
    e.slot = fill?.[i] ?? Math.min(i, ENEMY_SLOT_COUNT - 1);
  });
}

// 成队召唤复用初始编成的对称站位。例如居中的首领带两名随从，先补左翼，再补右翼。
// 只选新来者的位置。预期位置已满时照常取最低空槽，满员才返回 null。
export function lowestFreeEnemySlot(battleState, formationSize = 0) {
  const occupied = new Set();
  for (const e of battleState.enemies) {
    if (!e.isDead() || (e._reviveCountdown ?? 0) > 0) occupied.add(e.slot);
  }
  const preferred = ENEMY_INITIAL_SLOTS[formationSize - 1]?.find(s => !occupied.has(s));
  if (preferred != null) return preferred;
  for (let s = 0; s < ENEMY_SLOT_COUNT; s++) {
    if (!occupied.has(s)) return s;
  }
  return null;
}
