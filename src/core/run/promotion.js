import { getSkillDefinition, hasSkill } from '../skills/registry.js';
import { createSkillRuntime } from '../state/skillRuntime.js';
import { maxRewardTier, packOf, TIER_RANK } from './rewards.js';

// 局外卡牌升级（晋升）：RUN_DESIGN §6.2。
// 机制 = 换绑 deck 内 runtime 的 defId + 重置运行时状态（充能/冷却/激活）。
// 卡定义契约：`promotesTo: defId | [defIds]`（支持分叉；分叉抉择由调用方传入，
// 缺省取第一个可用目标）。
// 注意边界：promotesTo 是**局外晋升专用**字段——局内转化链（斩系列「打出后进阶」）
// 走 `battlePromotesTo`，本模块不可见，斩卡因此永远不会出现在营地/训练场的升级候选里。
//
// 等阶门禁（§5.2，与抓牌同口径）：晋升目标等阶不得超过该卡**所属体系**当前解锁的
// 最高等阶（体修看隐藏 bodyLevel，灵脉看 leino 维度；0 级 → C，1 级 → B，2 级 → A）。
// 抓牌侧（rewards.js）有门禁，晋升侧也必须过同一道闸。

// 某定义当前可用的晋升目标（内容缺省/未注册的目标自动跳过）
export function promotionTargets(def) {
  if (!def?.promotesTo) return [];
  const ids = Array.isArray(def.promotesTo) ? def.promotesTo : [def.promotesTo];
  return ids.filter(hasSkill);
}

// 通用填充卡（拳/盾）：不走体修路线无法升级——填充卡是全体系
// 起始牌组的凑数位，晋升通道是体修路线的专属甜头（StS Strike/Defend 不可升级的变体口径）。
const FILLER_STARTERS = new Set(['punchC', 'guardC']);

// 过等阶门禁后的可用晋升目标（run 语境；UI 候选与执行判定都走这里，保证同源）。
// 训练场/老虎机升级一律到不了 S，神龛重铸单独走 mythTargets。
// 升级收益刻意做小（等阶扁平化），单步晋升是唯一口径。
export function gatedPromotionTargets(run, def) {
  if (FILLER_STARTERS.has(def?.id) && run.route !== 'body') return [];
  const cap = TIER_RANK[maxRewardTier(run, packOf(def))] ?? Infinity;
  return promotionTargets(def).filter(id => {
    const target = getSkillDefinition(id);
    if (target.tier === 'S') return false;
    return (TIER_RANK[target.tier] ?? Infinity) <= cap;
  });
}

// 神龛只走明确登记的局外 A → S 边，训练场与机器仍使用常规门禁。
export function mythTargets(def) {
  return def.tier === 'A' ? promotionTargets(def).filter(id => getSkillDefinition(id).tier === 'S') : [];
}

// 升级方向**预览**（卡组画廊点卡弹层）：不走等阶门禁——预览是规划视角，
// 未解锁等阶的目标照示（玩家要看「升上去是什么」来决定怎么升级最赚）。
// 填充拳/盾的路线门保留。肉鸽模式可预览神龛重铸方向。
export function previewPromotionTargets(run, def) {
  if (FILLER_STARTERS.has(def?.id) && run.route !== 'body') return [];
  return promotionTargets(def).filter(id => getSkillDefinition(id).tier !== 'S'
    || (!run.storyMode && def.tier === 'A'));
}

// deck 内某张 runtime 是否可升级（需传 run 以过等阶门禁）
export function canPromoteRuntime(runtime, run) {
  return gatedPromotionTargets(run, getSkillDefinition(runtime.defId)).length > 0;
}

// 晋升 deck 内一张卡。targetId 可选（分叉时指定）；**缺省且多分叉时按 run.rng 确定性
// 随机取一条**（随机升级随机选分叉——老虎机随机升级/headless 兜底都走
// 这条；营地/训练场等 UI 流由升级子面板显式传 targetId）。无可用目标（含被等阶门禁挡下）
// 返回 null（调用方决定跳过）。uniqueID 保持不变（牌面身份稳定），其余运行时状态
// 按新定义重置。
export function promoteCard(run, uniqueID, targetId = null, { myth = false } = {}) {
  const runtime = run.player.deck.find(s => s.uniqueID === uniqueID);
  if (!runtime) throw new Error(`卡组中不存在该卡：${uniqueID}`);
  const def = getSkillDefinition(runtime.defId);
  const targets = myth ? mythTargets(def) : gatedPromotionTargets(run, def);
  if (targetId !== null && !targets.includes(targetId)) {
    throw new Error(`'${targetId}' 不是 '${runtime.defId}' 的可用晋升目标（不存在或等阶未解锁）`);
  }
  const next = targetId
    ?? (targets.length > 1 && run.rng
      ? targets[Math.floor(run.rng.next() * targets.length)]
      : targets[0]);
  if (!next) return null; // 晋升目标内容缺省/被门禁挡下 → 跳过（占位）
  // 充能和冷却重置，检票等本局修正跟着卡实例走。旧定义自带的临时词条不继承。
  const modifiers = (runtime.modifiers ?? []).filter(m => !m.source?.startsWith?.('def:'));
  Object.assign(runtime, createSkillRuntime(next), { uniqueID: runtime.uniqueID, modifiers });
  runtime.promoted = true; // 「已升级」标记：卡面行为分叉用（火种系：升级=抽牌加一）
  return runtime;
}

// 晋升 deck 内一张卡；无可用目标（内容缺省/被等阶门禁挡下）直接抛错——
// 训练场/银行机/老虎机/调试面板的升级入口走这里（事件侧 runEffects.upgradeCard 要
// 「无目标返回 null 由内容叙述」，仍走 promoteCard）。
export function promoteOrThrow(run, uniqueID, targetId = null) {
  const rt = promoteCard(run, uniqueID, targetId);
  if (!rt) {
    const defId = run.player.deck.find(s => s.uniqueID === uniqueID).defId;
    throw new Error(`'${defId}' 暂无可用晋升目标`);
  }
  return rt;
}
