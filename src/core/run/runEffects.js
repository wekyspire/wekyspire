// run 状态效果原语：**内容（事件/剧情）改 run 状态的唯一入口**。
//
// 设计：事件内容"主动施加效果 + 主动要求演出"，
// 而不是返回 `{ money: 15 }` 让 Shell 去解释执行——那样每加一种事件效果都要改 runController，
// 效果语义被摊在表现层，故事模式无法承载。现在内容这样写：
//
//   import { gainMoney, damagePlayer } from '../../run/runEffects.js';
//   resolve(run, choiceId, ctx) {
//     if (choiceId === 'takeAll') { gainMoney(ctx, 15, { source: '钱袋' }); return { pages: [...] }; }
//     const lost = damagePlayer(ctx, 5, { source: '钱袋 · 铁牌' });   // 返回实际值，可写进文案
//     ...
//   }
//
// 每个原语做三件事：①改 run（唯一事实源）②记 `ctx.log`（纯描述，文本前端 / 日志用）
// ③按需向 `ctx.presenter.showcase(...)` 声明表现意图（**怎么演是 Shell 的事**）。
// 约定：治疗/伤害不打断叙事（不声明特写），获得物才特写；遗物特写由 Shell 的差分机制
// 自动兜（Shell 在 notify 里 diff `run.player.relics`），所以 gainRelic 不重复声明。
import { createSkillRuntime } from '../state/skillRuntime.js';
import { getSkillDefinition } from '../skills/registry.js';
import {
  attachModifierInstance, detachModifierInstance, getCardModifier,
} from '../skills/cardModifiers.js';
import { getRelicDefinition } from '../relics/registry.js';
import { grantRelic } from './prep.js';
import { promoteCard } from './promotion.js';
import { recordEffect } from './runContext.js';
import { recordGold } from './runStats.js';

/** 获得金币（amount ≤ 0 视为无事发生：不记账、不演出）。 */
export function gainMoney(ctx, amount, { source = '' } = {}) {
  const n = Math.max(0, Math.floor(amount ?? 0));
  if (n <= 0) return 0;
  ctx.run.player.money += n;
  recordGold(ctx.run, n); // 战绩统计：金币流入（结算屏「金币获得」数据源）
  // source 只进日志（归因），不上特写——事件对话刚演过来源，界面复述即冗余
  recordEffect(ctx, { kind: 'money', amount: n, source });
  ctx.presenter.showcase({ kind: 'gold', amount: n, title: `+${n} 金币` });
  return n;
}

/** 花费金币（不够则不动账并返回 false，由内容决定怎么叙述）。 */
export function spendMoney(ctx, amount, { source = '' } = {}) {
  const n = Math.max(0, Math.floor(amount ?? 0));
  if (n <= 0) return true;
  if (ctx.run.player.money < n) return false;
  ctx.run.player.money -= n;
  recordEffect(ctx, { kind: 'spend', amount: n, source });
  return true;
}

/** 回复生命（封顶 maxHp）；返回**实际**回复量，供内容写进文案。 */
export function healPlayer(ctx, amount, { source = '' } = {}) {
  const p = ctx.run.player;
  const healed = Math.max(0, Math.min(p.maxHp - p.hp, Math.floor(amount ?? 0)));
  if (healed <= 0) return 0;
  p.hp += healed;
  recordEffect(ctx, { kind: 'heal', amount: healed, source });
  return healed;
}

/**
 * 扣除生命（默认 1 点地板，事件不致死）；返回**实际**扣除量。
 * @param opts.floor 生命地板（默认 1：事件房不杀人）
 */
export function damagePlayer(ctx, amount, { source = '', floor = 1 } = {}) {
  const p = ctx.run.player;
  const lost = Math.max(0, Math.min(p.hp - floor, Math.floor(amount ?? 0)));
  if (lost <= 0) return 0;
  p.hp -= lost;
  recordEffect(ctx, { kind: 'damage', amount: lost, source });
  return lost;
}

/** 下场战斗开局额外魏启（与老虎机赠品同一机制：战斗根节点兑现即清）。 */
export function grantManaBonus(ctx, amount = 1, { source = '' } = {}) {
  const n = Math.max(0, Math.floor(amount ?? 0));
  if (n <= 0) return 0;
  ctx.run.pendingManaBonus = (ctx.run.pendingManaBonus ?? 0) + n;
  recordEffect(ctx, { kind: 'manaBonus', amount: n, source });
  return n;
}

/**
 * 获得遗物。声明获得特写意图（kind 'relic'，Shell 的遗物特写队列承接——时序归 Shell）。
 * 一局内遗物唯一 → 可能重复触发的事件请在 `choices`/`requires` 里用 hasRelic 先挡。
 */
export function gainRelic(ctx, relicId, { source = '' } = {}) {
  grantRelic(ctx.run, relicId);
  recordEffect(ctx, { kind: 'relic', relicId, name: getRelicDefinition(relicId).name, source });
  ctx.presenter.showcase({ kind: 'relic', defId: relicId });
  return relicId;
}

/** 获得一张卡（入构筑牌组尾；立刻可用，不占卡包名额）。 */
export function gainCard(ctx, defId, { source = '' } = {}) {
  const def = getSkillDefinition(defId); // 未注册直接抛错（内容笔误要早暴露）
  ctx.run.player.deck.push(createSkillRuntime(defId));
  recordEffect(ctx, { kind: 'card', defId, name: def.name, source });
  ctx.presenter.showcase({ kind: 'card', defId, title: def.name });
  return defId;
}

/**
 * 卡牌晋升（局外升级）：晋升 deck 内一张卡 + 声明「卡牌升级」变身演出意图
 * （原卡金闪变新卡后飞入牌库——Shell 在揭幕后排水播放，见 runShowcase）。
 * @param targetId 分叉目标（缺省且多分叉时按 run.rng 随机取一条，同 promoteCard）
 * @returns 晋升后的 runtime；无可用目标（内容缺省/被等阶门禁挡下）返回 null，内容自行叙述
 */
export function upgradeCard(ctx, uniqueID, targetId = null, { source = '', myth = false } = {}) {
  const rt = ctx.run.player.deck.find(s => s.uniqueID === uniqueID);
  if (!rt) throw new Error(`卡组中不存在该卡：${uniqueID}`);
  const fromDefId = rt.defId;
  const next = promoteCard(ctx.run, uniqueID, targetId, { myth });
  if (!next) return null;
  const fromName = getSkillDefinition(fromDefId).name;
  const toDef = getSkillDefinition(next.defId);
  recordEffect(ctx, { kind: 'upgrade', defId: next.defId, name: `${fromName}→${toDef.name}`, source });
  ctx.presenter.showcase({
    kind: 'cardUpgrade', fromDefId, toDefId: next.defId,
    title: toDef.name, desc: `${fromName} → ${toDef.name}`,
  });
  return next;
}

// ---- 卡牌 modifier（run 级：一次游玩持久，战斗克隆自动继承；机制见
// quest_prompts/CARD_MODIFIERS.md。战斗外挂载无 kernel 语境——只动数据，
// 钩子在下次 enterBattle 对账时注册）----

/**
 * 给 run 牌组的某张卡挂 modifier。同 modId 重挂 = 覆盖 data（存储序不变）。
 * modId 未注册会在 getCardModifier 处抛错（定义期错误就地暴露）。
 * @returns 挂上的实例；卡不在牌组 → null（内容自行叙述）
 * 与获得卡牌共用特写，标明修改了哪一张卡和实际效果。
 */
export function attachCardModifier(ctx, uniqueID, modId, data = {}, { source = 'event' } = {}) {
  const card = ctx.run.player.deck.find(s => s.uniqueID === uniqueID);
  if (!card) return null;
  const { inst } = attachModifierInstance(card, { modId, data, source });
  const def = getCardModifier(modId);
  recordEffect(ctx, { kind: 'cardMod', modId, uniqueID, name: def.name, source });
  ctx.presenter.showcase({ kind: 'card', defId: card.defId,
    title: getSkillDefinition(card.defId).name, desc: def.describe?.(card, inst) ?? def.name });
  return inst;
}

/**
 * 摘除 run 牌组某张卡上的 modifier（幂等：未挂载返回 false）。
 * 战斗外的摘除同样不跑 onDetach（无 kernel 语境）。
 */
export function detachCardModifier(ctx, uniqueID, modId) {
  const card = ctx.run.player.deck.find(s => s.uniqueID === uniqueID);
  if (!card) return false;
  return detachModifierInstance(card, modId) != null;
}

// ---- 剧情旗标（故事模式的"记忆"；run 内存续，跨 run 的进度放 run.profile）----
export function setFlag(ctx, key, value = true) {
  const run = ctx.run;
  run.eventFlags = { ...(run.eventFlags ?? {}), [key]: value };
  return value;
}

export const hasFlag = (run, key) => !!(run.eventFlags ?? {})[key];

/**
 * 单位演出指令：事件驱动房间单位（骑士/瑞米/未来 NPC）的移动与形态。
 * 指令描述符原样上行（{unit, op:'moveTo'|'pose'|'face'|'wander', ...}，可序列化，
 * 直播回放直接重放）；headless 无表现层时是 noop（null presenter）。
 * @param {object} ctx run 上下文（ctx.presenter.unitCommand）
 * @param {...object} cmds 单位指令描述符（逐条排队，Shell 按序执行）
 */
export function unitAction(ctx, ...cmds) {
  for (const cmd of cmds) ctx.presenter.unitCommand(cmd);
  return cmds;
}
