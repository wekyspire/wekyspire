import { swapCostOf } from '../core/state/battleState.js';
import { getSkillDefinition } from '../core/skills/registry.js';
import { getEffectDefinition, hasEffect } from '../core/effects/registry.js';
import { makeSkillCtx, canUseSkill, chantActivationLegal, pickOverflowVictims, handCapacitySlots } from '../core/skills/helpers.js';
import {
  costOf, keywordsOf, hasCardModifier, hasCardModifierDef, getCardModifier,
} from '../core/skills/cardModifiers.js';
import { isWaitingPlayerInput } from '../core/flow/battle.js';
import { createSkillRuntime } from '../core/state/skillRuntime.js';

// 状态投影：battleState → 前端只读视图（纯数据、可序列化）。
// 约定：runtime 上 `_` 结尾的字段是后端私有（_input/_draw/_slots…），一律不外发；
// 定义数据经注册表反查后压平进视图，Stage/Shell 不需要 import Core 注册表。

export function projectSkill(rt) {
  return {
    uniqueID: rt.uniqueID,
    defId: rt.defId,
    power: rt.power,
    // 卡牌 modifier 徽章数据（定义元数据压平；未注册定义按 id 兜底——旧存档宽松口径）
    mods: (rt.modifiers ?? []).map(m => {
      const d = hasCardModifierDef(m.modId) ? getCardModifier(m.modId) : null;
      return {
        id: m.modId,
        name: d?.name ?? m.modId,
        icon: d?.icon ?? null,
        color: d?.color ?? null,
      };
    }),
    remainingUses: rt.remainingUses,
    currentCooldown: rt.currentCooldown,
    isActivated: rt.isActivated,
  };
}

export function projectUnit(u) {
  return {
    uniqueID: u.uniqueID,
    defId: u.defId ?? null,
    name: u.name,
    side: u.side,
    slot: u.slot ?? null, // 敌排固定槽位号（舞台按槽位表换算位置，数量增减不重排）
    hp: u.hp,
    maxHp: u.maxHp,
    shield: u.shield,
    isDead: u.isDead(),
    // 假死中（将复苏：reviveKit 挂了复活倒计时）——前端死亡演出走「倒地留尸」分支，
    // 复活时由 ANIM_UNIT_SPAWN（复苏节拍）从倒地姿态重新立起；意图固定为未知
    // （尸体还在战场上，不能空意图让玩家误当彻底死亡）
    reviving: (u._reviveCountdown ?? 0) > 0,    effects: u.effects.map(e => {
      // 定义元数据压平进视图（Stage 渲染效果行用，不 import Core 注册表）；
      // 未注册的效果（防御路径）按 id 兜底显示
      const def = hasEffect(e.effectId) ? getEffectDefinition(e.effectId) : null;
      return {
        effectId: e.effectId,
        stacks: e.stacks,
        name: def?.name ?? e.effectId,
        type: def?.type ?? 'buff', // 'buff'（层数绿）| 'debuff'（层数红）
        color: def?.color ?? null, // 特征色（richtext 颜色名）
        icon: def?.icon ?? null,
      };
    }),
    intention: (u._reviveCountdown ?? 0) > 0
      ? { kinds: ['unknown'], note: '假死：将复苏' }
      : (u.intention ?? null),
  };
}

// 卡牌完整视图（Stage 烘焙纹理用）：runtime 投影 + 定义元数据 + 动态描述文本
// 关键词 id → 卡面页脚标签（drawFooter 直出；未映射的透传原词）。
// 导出供 shell 侧同源卡面预览（CardFacePreview）复用同一映射。
export const KEYWORD_LABELS = Object.freeze({
  exhaust: '消耗',
  innate: '固有',
  transient: '短暂',
  slowStart: '慢热',
  anchored: '封咏', // 咏唱不可主动解除；旧名「锁定」让位给无人战体的锁牌机制
  blood: '卖血',
  mini: '迷你', // 计为 0 张手牌（不占手牌计数，；只管计数，与弃牌无关）
  locked: '锁定', // 焚毁烙印 modifier（词条经 patch 进视图——挂上即随卡面重烘见页脚）
});

// 全量卡投影。previewTarget = 卡面预览目标（瞄准/拖牌掠过敌人时由表现层指定）：
// 设了就按该目标算卡面数字；不设由内容侧的预览口径取敌人里的最小值。
export function projectCardFull(battle, rt, previewTarget = null) {
  const def = getSkillDefinition(rt.defId);
  const sctx = makeSkillCtx(battle.ctx, rt);
  if (previewTarget) sctx.target = previewTarget;
  return {
    ...projectSkill(rt),
    name: def.name ?? rt.defId,
    tier: def.tier ?? null,
    type: def.type ?? 'normal',
    series: def.series ?? null,
    subsystem: def.subsystem ?? null, // 子体系归属（页脚小项展示；亲和/成员判定的事实源）
    image: def.image ?? null,
    // 费用徽章统一走有效视图（def ⊕ modifier patch ⊕ legacy 通道，与结算/canUse 同口径）；
    // AP 负值显示钳 0（结算侧同口径免付），X 费原样透传。手牌 sig 含 cost，
    // patch/掷值变化会触发卡面重烘，徽章不漂移。
    cost: (() => {
      const c = costOf(rt, sctx);
      return {
        ...def.cost,
        mana: c.mana,
        actionPoint: typeof c.actionPoint === 'number' ? Math.max(0, c.actionPoint) : c.actionPoint,
      };
    })(),
    // keywords = 展示用中文标签（KEYWORD_LABELS 翻译后，如 'mini' → '迷你'）——判英文
    // 词条键永不命中，别拿它做逻辑判断（弃牌坏态根因）；逻辑判定读 core 侧 def。
    // 读有效视图（modifier 挂上的词条照常显示）
    keywords: keywordsOf(rt).map(k => KEYWORD_LABELS[k] ?? k),
    cardMode: def.cardMode ?? 'normal',
    chantWeight: def.chantWeight ?? null,
    pack: def.pack ?? null, // 'common' = 通用灰卡：卡面走偏白主题色
    // 前端交互声明：'enemy' = 需指定敌方目标（瞄准交互）；'none' = 免目标（拖拽出牌）
    targetMode: def.targetMode ?? 'none',
    charges: def.charges ?? null,
    // 战斗卡面 = 应用后描述（实时结算，previewDamage 干跑）；缺省回落应用前机制描述
    text: def.battleDescribe?.(sctx) ?? (def.describe ? def.describe(sctx) : ''),
    // 未应用描述（机制详情）：仅双轨卡提供（战斗卡面按住 Shift 临时切换），
    // 纯机制卡（无 battleDescribe）本身就是未应用口径，无切换意义 → null
    textAlt: def.battleDescribe && def.describe ? def.describe(sctx) : null,
  };
}

/** 手牌卡投影（projectBattle 的手牌逐张口径）。previewTarget 见 projectCardFull。 */
export function projectHandCard(battle, rt, previewTarget = null) {
  const ctx = battle.ctx;
  const usable = canUseSkill(ctx, rt);
  // 不可用原因（首期只标「咏唱发动会被手牌压力挡下」——这类灰卡玩家看不出原因，
  // 需要 UI 给出提示；资源/冷却不足肉眼可读，不在此列）
  const def = getSkillDefinition(rt.defId);
  const blocked = (!usable && def?.cardMode === 'chant' && !rt.isActivated
    && !chantActivationLegal(ctx, rt, def)) ? 'chantPressure' : null;
  // locked（无人战体「解除威胁」）：被锁定的卡——回合结束时仍在手则被焚毁，
  // 离手即免除；不影响任何操作（BattleStage 据此挂四角锁定标记）。
  // 锁定已迁移为内建 `locked` modifier，此处投影派生布尔（stage 零改动）
  // 条件满足金光：def.condition 声明的条件加成此刻成立（蓄满一击手牌数/火墙
  // 有燃烧等）；仅在卡可用时点亮（冷却中亮 = 噪音）。flexible = 灵活卡标记
  //（弃牌选卡期间前端给这类卡打金光——弃它 = 触发其灵活效果）。
  const condMet = usable && !!def?.condition && (() => {
    try { return !!def.condition(makeSkillCtx(ctx, rt)); } catch { return false; }
  })();
  return {
    ...projectCardFull(battle, rt, previewTarget), usable, blocked,
    locked: hasCardModifier(rt, 'locked'), condMet, flexible: !!def?.flexible,
  };
}

export function projectBattle(battle) {
  const { battleState, ctx } = battle;
  return {
    turn: { count: battleState.turn.count, side: battleState.turn.side },
    verdict: ctx.kernel.verdict,
    result: battleState.result,
    waitingPlayerInput: isWaitingPlayerInput(battle),
    pendingInput: battleState.pendingInput
      ? (() => {
        const req = battleState.pendingInput.request;
        // 「定义池选卡」（source 'pool'，发现类）：候选不在任何区——用一次性 runtime
        // 现投影（与真实区卡同形状，前端 _openPick 走 instantiate 分支直接实例化；
        // runtime 不入任何 zone，选完即弃，不影响对账）。
        // req.overrides（如无上的 0 费覆写）盖进一次性 runtime，候选卡面显示覆写后费用。
        let poolCards = null;
        if (req?.source === 'pool') {
          poolCards = {};
          for (const id of req.candidates ?? []) {
            try { poolCards[id] = projectCardFull(battle, createSkillRuntime(id, req.overrides ?? {})); }
            catch { poolCards[id] = null; }   // 定义缺失等异常：跳过该候选的渲染
          }
        }
        return poolCards ? { request: req, poolCards } : { request: req };
      })()
      : null,
    swapCost: swapCostOf(battleState),
    player: {
      ...projectUnit(ctx.player),
      mana: ctx.player.mana,
      maxMana: ctx.player.maxMana,
      actionPoints: ctx.player.actionPoints,
      maxActionPoints: ctx.player.maxActionPoints,
    },
    enemies: battleState.enemies.map(projectUnit),
    // 失明（银行机恶魔词条）：玩家看不见敌人意图（Stage 据此隐藏意图条）
    blind: !!battleState.debuffs?.blind,
    allies: battleState.allies.map(projectUnit),
    // 手牌额外带 usable：可用性判定本体在 core（canUseSkill），本地渲染直接调 core；
    // 但直播观战端没有 core，只能吃投影——故随投影下发，远端 bridge 据此回答
    // intents.canPlayCard（BattleStage.js:811 用它定手牌亮度）
    hand: battleState.zones.hand.map(rt => projectHandCard(battle, rt)),
    // 结算区（发动/被跨节拍处理的卡）：仅 id 列表——手牌来源的卡视图已在离手前
    // 的 hand 投影中建好；牌库来源（如斩进阶的宾语转化）无既有卡面，由 presenter
    // 的 cardShowcased/cardTransformed 载荷代投影 cardView（cardAdded 同款协议）。
    // Stage 据此将其映射为 held 展示态（停展示位等离场节拍，防对账绊线误杀）；
    // 咏唱卡结算后回手（发动/关停都留在手牌，激活态 = isActivated）
    pending: battleState.zones.pending.map(rt => rt.uniqueID),
    // P9 超载尾弃预告：此刻点结束回合会被弃掉的手牌（uniqueID 列表，尾部在前）。
    // BattleStage 在回合结束按钮 hover 时给这些卡打「将弃」标记——算法与核心清理
    // 共用 pickOverflowVictims（helpers.js），两处不得各自实现
    overflowVictims: pickOverflowVictims(battleState.zones.hand, ctx),
    // 手牌容量（批次 13 灯珠指示器）：slots = 占用序列（core handCapacitySlots
    // 唯一事实源：空咏唱容量 | 手牌序占用 | 空手牌容量/超载，迷你 = 幻影竖线）；
    // 聚合计数字段保留给调试/旧消费者。蓝=咏唱容量占用、绿=普通占用、
    // 黄=溢出激活咏唱占用、灰=空、红=超载（尾弃预告）。
    handCapacity: (() => {
      const hcs = handCapacitySlots(ctx);
      return {
        max: hcs.max,
        chantCap: hcs.chCap,
        normalUsed: hcs.normal,
        chantCapUsed: Math.min(hcs.chantW, hcs.chCap),
        chantOverflowUsed: Math.max(0, hcs.chantW - hcs.chCap),
        miniUsed: hcs.mini,
        slots: hcs.slots,
      };
    })(),
    // 覆盖层（牌库/焚毁区查看器）用完整列表（含牌面烘焙所需的定义数据）；常规 HUD 只读 counts
    counts: {
      deck: battleState.zones.deck.length,
      burnt: battleState.zones.burnt.length,
    },
    zones: {
      deck: battleState.zones.deck.map(rt => projectCardFull(battle, rt)),
      burnt: battleState.zones.burnt.map(rt => projectCardFull(battle, rt)),
    },
  };
}
