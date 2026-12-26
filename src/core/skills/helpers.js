import { getSkillDefinition } from './registry.js';
import { getAbilityDefinition } from '../abilities/registry.js';
import { handNeighbors } from '../state/battleState.js';
import {
  costOf, cooldownOf, keywordsOf, modsOf, rederiveDefModifiers,
  registerModifierHooks, hasModifierFlag,
} from './cardModifiers.js';

// 技能上下文：技能定义的所有方法（use/canUse/describe/subscriptions/activated.*）
// 只接触 sctx = { ...ctx, self, def }，看不到定义外的世界。
export function makeSkillCtx(ctx, self) {
  return { ...ctx, self, def: getSkillDefinition(self.defId) };
}

// 可用性基础检查（充能/咏唱规则/自定义条件/费用），费用修正（PRE 订阅）在结算时作用于
// 消耗指令，canUse 与结算的费用一致性由"消耗走资源指令"保证（多扣已在结算内，少扣由
// canUse 兜底）。资源不足时进入裁决链：任一能力的 canUseSkill 钩子返回 true 即放行
// （突破极限"蓝量大于1时可超费使用"等），结算侧由资源指令的 clamp 兜底。
// 裁决链第二环：手牌中已激活的咏唱卡可提供 activated.canUseSkill 钩子（卡牌级放行，
// 如「突破极限」——激活期间蓝大于 0 即可透支），与能力钩子同语义、同兜底。
// 咏唱双态规则：激活态打出 = 免费解除并离场（anchored 锁定除外）；未激活打出 = 付费发动，
// 发动合法性 = 激活后加权手牌数 ≤ 手牌上限（咏唱压力与手牌压力统一）。
export function canUseSkill(ctx, self) {
  const def = getSkillDefinition(self.defId);
  if (self.remainingUses <= 0) return false;
  if (hasModifierFlag(self, 'unplayable')) return false; // modifier 旗标：禁打本卡
  // 缄默类（mutesHand 旗标）：手中有此卡时，其余卡不可打出（持有者自身照常）
  for (const c of ctx.battleState.zones.hand) {
    if (c.uniqueID !== self.uniqueID && hasModifierFlag(c, 'mutesHand')) return false;
  }
  if (def.cardMode === 'chant') {
    if (self.isActivated) {
      if (keywordsOf(self).includes('anchored')) return false; // 封咏：不可主动解除
      // 终止打出恒放行（激活态的解除是结算出口，冷却不许锁死咏唱循环）；
      // 冷却门只管**未激活**的再发动（爆裂咏唱 cd4：两次爆发的节奏间距）
    } else {
      if (self.currentCooldown > 0) return false; // 冷却中：不可再发动
      if (!chantActivationLegal(ctx, self, def)) {
        return false; // 激活后手牌压力超限：发动无效果，可用性直接拒绝
      }
    }
  }
  if (def.canUse && !def.canUse(makeSkillCtx(ctx, self))) return false;
  const free = freeChantToggle(def, self);
  // X 费（'X'）消耗全部现有资源，X 可为 0 → 恒可打出
  // 费用取值统一走有效视图（def ⊕ modifier patch ⊕ legacy 通道末端合成，
  // 见 cardModifiers.costOf——X 费种对 modifier 免疫、覆写压制增量等口径都在那里）
  const { mana: manaCost, actionPoint: apCost } = costOf(self, makeSkillCtx(ctx, self));
  const manaOk = free || manaCost === 'X' || ctx.player.mana >= manaCost;
  const apOk = free || apCost === 'X' || ctx.player.actionPoints >= apCost;
  if (manaOk && apOk) return true;
  const budget = { manaOk, apOk };
  for (const id of ctx.player.abilities ?? []) {
    const verdict = getAbilityDefinition(id).canUseSkill?.(makeSkillCtx(ctx, self), budget);
    if (verdict === true) return true;
  }
  for (const card of ctx.battleState.zones.hand) {
    if (!card.isActivated || card.uniqueID === self.uniqueID) continue;
    const hook = getSkillDefinition(card.defId).activated?.canUseSkill;
    if (hook?.(makeSkillCtx(ctx, card), budget) === true) return true;
  }
  return false;
}

// ---- 咏唱双态元语（无槽模型：压力走手牌上限加权口径）----
// 咏唱卡与普通卡同住四区；激活态 = isActivated（仅手牌中可为真，离手即熄）。
// 玩家获得所有已激活咏唱卡的 activated 能力；无激活数上限——其代价是手牌压力：
// 激活的咏唱卡按咏唱值（chantWeight）计多张手牌（咏唱3 = 占 3 张手牌位）。

// 手牌容量（跨回合留存口径；旧档无字段时兜底 5）：
// 回合开始抽牌抽到此上限，回合结束超载部分被尾弃（P9）。
// 紧勒/扩容经效果 statModifiers 折入（getStat），修正生命周期 = 效果实例生命周期；
// 下限 2——紧勒不把手牌挤到归零。
export function handLimitOf(ctx) {
  return Math.max(2, ctx.player.getStat('maxHandSize'));
}

// 咏唱容量：激活咏唱**先吃咏唱容量**、吃饱后的溢出部分才吃手牌容量。按咏唱开销
// （权重）计数，不按卡数。默认 2；参数化走 baseStats/runModifiers/battleModifiers
// （与 maxHandSize 同通道），空系未来在容量增加上动手脚。
export function chantCapacityOf(ctx) {
  return ctx.player.chantCapacity ?? 2;
}

// 手牌构成分解（口径函数/投影灯珠/headless 文本的唯一同源）：
// normal = 未激活卡张数（「迷你」卡计 0——见下）；chantW = 激活咏唱的共鸣石折扣后权重和。
export function handBreakdown(battleState, hand = battleState.zones.hand) {
  let normal = 0, chantW = 0, mini = 0;
  for (const c of hand) {
    if (c.isActivated) chantW += chantWeightOf(c, battleState);
    else if (!keywordsOf(c).includes('mini')) normal += 1; // 迷你 = 计 0 张
    else mini += 1;
  }
  return { normal, chantW, mini };
}

// 超载上限 = 容量 + 5。回合内的抽牌效果可以把手牌顶过容量、直到超载；
// 超载空间当回合有效、不过夜。
export const OVERLOAD_HEADROOM = 5;
export function overloadLimitOf(ctx) {
  return handLimitOf(ctx) + OVERLOAD_HEADROOM;
}

// 单卡的手牌压力权重：激活咏唱 = 咏唱值（缺省 1：大量 1 咏 / 中量 2 咏 /
// 少量强卡 3-4 咏），其余恒 1
export function handWeightOf(card) {
  return card.isActivated ? (getSkillDefinition(card.defId).chantWeight ?? 1) : 1;
}

// 共鸣石折扣（battleState.scratch.chantWeightDiscount，遗物挂载、随战斗消失）。
// 口径：折扣只作用于**权重 > 1** 的激活咏唱——每点 -1，且下限为 1；权重 1 的咏唱
// 纹丝不动（绝不砍到 0）；权重 0（牢大 A / 混元 A 的显式零容量压力）折扣同样
// 不作用、也不会被钳回 1。
// 一切加权口径（抽牌/尾弃/激活合法性）统一走这里。
function chantWeightOf(card, battleState) {
  const w = handWeightOf(card);
  if (!card.isActivated) return w;
  if (w <= 0) return 0;
  const discount = battleState?.scratch?.chantWeightDiscount ?? 0;
  return discount > 0 ? Math.max(1, w - discount) : w;
}

// 手牌容量占用序列（容量 point bar 的显示口径：占用点的相对
// 顺序贴手牌从左到右）：三段 = [空咏唱容量] + [手牌序占用] + [空手牌容量/超载]。
// 手牌序里每张卡按类型展开——普通卡 1 颗（type 'hand'）、迷你卡 1 条幻影竖线
// （type 'mini'，计 0 容量）、激活咏唱按折扣后权重逐颗展开（先吃咏唱容量
// 'chant'，容量吃满的溢出颗 'chantOverflow'）。超载红珠（'overflow'）**归属
// 将弃卡本尊**（pickOverflowVictims 同一算法——hover 超载卡即亮它自己的红珠）；
// 理论余量（无卡
// 可弃的纯咏唱压力极端）才落尾段聚合。slot 带 card（uniqueID）供 hover 联动
// 定位；填充行无主。聚合计数字段与 handBreakdown 同源兼容。
export function handCapacitySlots(ctx) {
  const bs = ctx.battleState;
  const chCap = chantCapacityOf(ctx);
  const max = handLimitOf(ctx);
  let chantLeft = chCap, normal = 0, chantW = 0, mini = 0, doomedN = 0;
  const victims = new Set(pickOverflowVictims(bs.zones.hand, ctx));
  const seq = [];
  for (const c of bs.zones.hand) {
    if (c.isActivated) {
      const w = chantWeightOf(c, bs);
      chantW += w;
      const inCap = Math.min(w, chantLeft);
      chantLeft -= inCap;
      for (let k = 0; k < inCap; k++) seq.push({ type: 'chant', card: c.uniqueID });
      for (let k = inCap; k < w; k++) seq.push({ type: 'chantOverflow', card: c.uniqueID });
    } else if (keywordsOf(c).includes('mini')) {
      mini += 1;
      const doom = victims.has(c.uniqueID);   // 迷你也会被尾弃（core 口径）：红竖线
      if (doom) doomedN += 1;
      seq.push(doom ? { type: 'mini', card: c.uniqueID, doom: true } : { type: 'mini', card: c.uniqueID });
    } else {
      normal += 1;
      const doomed = victims.has(c.uniqueID);
      if (doomed) doomedN += 1;
      seq.push({ type: doomed ? 'overflow' : 'hand', card: c.uniqueID });
    }
  }
  const overflowUsed = Math.max(0, chantW - chCap); // 吃手牌容量的咏唱部分
  const overload = Math.max(0, normal + overflowUsed - max);
  const slots = [];
  for (let k = 0; k < chantLeft; k++) slots.push({ type: 'chantIdle' });
  slots.push(...seq);
  for (let k = 0; k < Math.max(0, max - normal - overflowUsed); k++) slots.push({ type: 'empty' });
  for (let k = 0; k < Math.max(0, overload - doomedN); k++) slots.push({ type: 'overflow' });
  return { slots, normal, chantW, mini, chCap, max };
}

// 加权手牌数（抽牌满手判定 / 咏唱发动合法性共用口径）：
// = 普通张数 + max(0, 激活咏唱权重和 − 咏唱容量)——容量内的咏唱不占手牌。
// 收 ctx 而非 battleState：容量是 run 级参数，收 battleState 会让调用点漏传 cap 静默回退。
export function effectiveHandCount(ctx) {
  const { normal, chantW } = handBreakdown(ctx.battleState);
  return normal + Math.max(0, chantW - chantCapacityOf(ctx));
}

// P9 超载尾弃的对象枚举（核心清理与前端「将弃」预告共用同一算法，两处不得漂移）：
// 从手牌尾部（最新到的卡）向前枚举，**跳过激活咏唱**（豁免——付费点亮的咏唱
// 不得被系统掐灭），直到加权手牌数 ≤ 容量。
// 返回 uniqueID 数组，尾部在前——弃置顺序即数组顺序（最右最先回牌库底，FIFO 确定）。
export function pickOverflowVictims(hand, ctx) {
  const capacity = handLimitOf(ctx);
  const { normal, chantW } = handBreakdown(ctx.battleState, hand);
  let total = normal + Math.max(0, chantW - chantCapacityOf(ctx));
  const victims = [];
  for (let i = hand.length - 1; i >= 0 && total > capacity; i--) {
    const card = hand[i];
    if (card.isActivated) continue; // 激活咏唱豁免（付费点亮不得被系统掐灭）
    victims.push(card.uniqueID);
    // 迷你排在尾部也会随队弃置，但它不占容量，不能替前一张普通牌抵掉超载。
    if (!keywordsOf(card).includes('mini')) total -= 1;
  }
  return victims;
}

// 以“现在结束回合”为准估算留手。短暂自由牌会先离手，之后才执行超载尾弃。
// 施术和回合末订阅还可能改动手牌，敌方真正行动时以结算后的现场为准。
export function heldForEnemy(battleState, player) {
  const hand = battleState.zones.hand;
  if (!player || battleState.turn.side !== 'player') return hand;
  const kept = hand.filter(c => c.isActivated || !keywordsOf(c).includes('transient'));
  const overflow = pickOverflowVictims(kept, { battleState, player });
  return overflow.length ? kept.filter(c => !overflow.includes(c.uniqueID)) : kept;
}

// 咏唱发动合法性：**激活后口径直算**——自身从普通卡(1)变为激活咏唱(weight)，
// 激活后的加权手牌数 = (普通−1) + max(0, W+weight−容量) ≤ 手牌上限。
// ⚠ 不可用「effective + weight − 1」近似：容量>0 时第一张咏唱（W=0）的 weight 被容量
// 兜住不占手牌，近似式会把它误算成占用、对无咏唱构筑多收 1（双重囤牌税）。
// 卡在手牌中调用（结算中的卡已离手，先放回再算）。
export function chantActivationLegal(ctx, self, def = getSkillDefinition(self.defId)) {
  const base = def.chantWeight ?? 1;
  const discount = ctx.battleState?.scratch?.chantWeightDiscount ?? 0;
  // 折扣地板与 chantWeightOf 同口径：只削权重 >1（下限 1，权重 1 不砍到 0）；
  // 权重 0 = 显式零容量压力，折扣不作用。
  const weight = base <= 0 ? 0 : Math.max(1, base - discount);
  const { normal, chantW } = handBreakdown(ctx.battleState);
  return (normal - 1) + Math.max(0, chantW + weight - chantCapacityOf(ctx)) <= handLimitOf(ctx);
}

// 激活态打出 = 免费关停
export function freeChantToggle(def, self) {
  return def.cardMode === 'chant' && self.isActivated;
}

/**
 * 熄灭咏唱（唯一出口）：onDisable → 摘旗 → 冷却锚定 → 注销激活订阅 → 播报。
 * 激活订阅 owner = `${uniqueID}:chant`——只拆激活这一组，常驻订阅（owner = 裸
 * uniqueID，如短暂回库）活到离场，不被熄灭误拆。
 * 调用方：打出已激活咏唱（免费解除，随后按卡牌特性离场）、离手不变量
 * （弃/焚/移出/转化——任何离开手牌的路径先经此，卡还在手时调用）、沉默等远程熄灭。
 * 咏唱冷却自**终止**起算（激活/持续激活不计时）：一切终止路径统一在此锚定，
 * 冷却门只挡未激活的再发动（canUseSkill）。
 * 幂等：未激活静默落空。anchored 不设防——离手熄灭是物理事实，封咏只挡主动解除。
 */
export function deactivateChant(ctx, skill, reason, target = null) {
  if (!skill?.isActivated) return false;
  const sctx = makeSkillCtx(ctx, skill);
  if (target) sctx.target = target; // 解除路径的出牌目标（终止类群伤的软指定用）
  sctx.def.activated?.onDisable?.(sctx, reason);
  skill.isActivated = false;
  const cd = cooldownOf(skill); // 冷却时长走有效视图（modifier 可 patch）
  if (cd > 0) skill.currentCooldown = cd;
  ctx.kernel.removeSubscriptionsByOwner(`${skill.uniqueID}:chant`);
  ctx.presenter?.chantToggled?.({ skill, on: false, reason });
  return true;
}

// 注册技能常驻订阅（触发器）。战斗开始时对每张技能调用一次（window:'battle'），
// zone 限定写在订阅 filter 里（匹配时查 zoneOf），卡牌换 zone 无需重新注册。
// modifier 订阅一并在此编译注册（owner = uniqueID:mod:modId——挂载指令路径
// AddCardModifierInstruction 同样经 registerModifierHooks，两条路径不会双注册）。
export function registerSkillSubscriptions(ctx, self) {
  const def = getSkillDefinition(self.defId);
  const sctx = makeSkillCtx(ctx, self);
  const subs = [];
  if (def.subscriptions) subs.push(...def.subscriptions(sctx));
  for (const inst of modsOf(self)) registerModifierHooks(ctx, sctx, inst);
  return subs.map(sub =>
    ctx.kernel.addSubscription({ window: 'battle', ...sub, owner: self.uniqueID })
  );
}

// ---- 卡牌进出战斗的生命周期元语 ----
// 一切"卡牌进入战斗"（起手构筑 / AddCard 造牌 / Transform 重绑定）都必须走 enterBattle，
// 否则新卡的常驻订阅不会注册、充能状态不受定义约束。leaveBattle 是其逆操作。

// 进入战斗：def 声明式 modifier 打包对账（转化/晋升后重推导）→ 按有效视图初始化
// 充能/冷却（slowStart/冷却时长都吃 modifier patch）→ 注册常驻订阅（含 modifier 订阅）。
export function enterBattle(ctx, self) {
  const def = getSkillDefinition(self.defId);
  rederiveDefModifiers(self, def);
  const slow = keywordsOf(self).includes('slowStart');
  const max = def.charges?.max ?? Infinity;
  self.remainingUses = slow ? 0 : max;
  // 咏唱开局即绪（冷却只管「两次爆发的间距」，不管开局——cd4 咏唱若按定义值
  // 起跳，首个激活要等到第 4 回合，节奏语义错）；普通卡的「入场充能冷却」照旧
  self.currentCooldown = def.cardMode === 'chant' ? 0 : cooldownOf(self);
  self.isActivated = false;
  registerSkillSubscriptions(ctx, self);
  return self;
}

// 离开战斗（或转化时的换绑前奏）：注销该卡名下全部订阅——常驻（owner = 裸 uniqueID）
// + 激活咏唱（`${uniqueID}:chant`）+ 每条 modifier（`${uniqueID}:mod:` 前缀整体拆除）。
export function leaveBattle(ctx, uniqueID) {
  ctx.kernel.removeSubscriptionsByOwner(uniqueID);
  ctx.kernel.removeSubscriptionsByOwner(`${uniqueID}:chant`);
  ctx.kernel.removeSubscriptionsByOwnerPrefix(`${uniqueID}:mod:`);
}

// ---- 出牌时点位置查询 ----
// 结算中的发动卡已离手（hand→pending，UseSkill stage 1）且带捕获手位 sctx.handIndexAtPlay；
// 预览态（canUse / battleDescribe / projection）自身在手，无捕获值。两条路径经此组助手
// 取得一致口径——位置类语义（最左端 / 唯一手牌 / 两侧邻牌）永远读「打出那一刻」。

// 自身的出牌时点手位：结算中读捕获值，预览态实时查询。
export function handIndexAtPlay(sctx) {
  if (sctx.handIndexAtPlay != null) return sctx.handIndexAtPlay;
  return sctx.battleState.zones.hand.findIndex(c => c.uniqueID === sctx.self.uniqueID);
}

// 自身的出牌时点两侧邻牌：结算中按捕获 index 对当前 hand 换算（移除自身后 left=hand[i-1]、
// right=hand[i]）；预览态回落实时 handNeighbors。返回 { left, right }（卡 runtime 或 null）。
export function handNeighborsAtPlay(sctx) {
  if (sctx.handIndexAtPlay != null) {
    const hand = sctx.battleState.zones.hand;
    const i = sctx.handIndexAtPlay;
    return { left: hand[i - 1] ?? null, right: hand[i] ?? null };
  }
  return handNeighbors(sctx.battleState, sctx.self.uniqueID);
}
