import { AddEffectInstruction } from './effects.js';
import BattleInstruction from '../kernel/BattleInstruction.js';
import { aliveAllies, aliveEnemies } from '../state/battleState.js';
import { getAllyDefinition } from '../allies/registry.js';
import { getEnemyDefinition } from '../enemies/registry.js';
import { isAttackKind } from '../intentKinds.js';

// AI 单位行动：敌人与我方队友（瑞米）共用一条指令，
// 行为定义由 resolveDef 注入（敌方回合传敌人注册表，友方行动传队友注册表）。
// 行动序列推进 = actionIndex++；固定序列逻辑在 def.act 内按 actionIndex 分支。
export default class AIActInstruction extends BattleInstruction {
  constructor({ unit, resolveDef }) {
    super();
    this.unit = unit;             // AIUnit（Enemy | Ally）
    this.resolveDef = resolveDef; // (defId) => definition
  }

  execute(ctx) {
    if (this._stage === 0) {
      this._stage = 1;
      if (this.unit.isDead()) return true;
      // 破防占用一次真正的行动机会。额外玩家回合、转段净化均不能吞掉这次恢复。
      const u = this.unit;
      if (u.guard?.broken) {
        u.guard.broken = false;
        u.guard.lost = 0;
        if (u.getEffectStacks('stun')) ctx.kernel.submitInstruction(
          new AddEffectInstruction({ target: u, effectId: 'stun', stacks: -1 }), this);
        if (u.normalDefense) ctx.kernel.submitInstruction(
          new AddEffectInstruction({ target: u, effectId: 'defense', stacks: u.normalDefense }), this);
        return false;
      }
      // 敌方行动起手播报（fx 五模板通配）：意图快照（kinds/hits 标量）→ 舞台剧本
      // 按模板分流（攻击类不演、施法类起手）。瑞米等盟友（side 'player'）不报；
      // 晕眩行动被 PRE veto 在本 stage 之前，播报天然不发。
      if (this.unit.side === 'enemy' && ctx.presenter?.playScript) {
        const it = this.unit.intention ?? {};
        ctx.presenter.playScript({
          script: 'enemyAct',
          unit: this.unit.uniqueID,
          kinds: [...(it.kinds ?? [])],
          hits: it.hits ?? 0,
          // 内容侧演出分支标记：kinds 相同但演出不同的拍由内容自报语义
          // （如腐败之源的力量/回血同为 strongBuff），剧本不解析预告文案。
          fx: it.fx ?? null,
          // 联动演出按本拍目标寻址。只传 id，回放不需要访问真战场。
          ...(it.targets?.length ? { targets: [...it.targets] } : {}),
        });
      }
      const def = this.resolveDef(this.unit.defId);
      def.act({ ...ctx, unit: this.unit, def });
      this.unit.actionIndex += 1;
      return false;
    }
    // 行动结算（子节点）落地后刷新全体意图——意图依赖场面实时状态
    //（如大理石哨兵读受创差值），不刷会让玩家看着上一拍的预告做决策。
    refreshIntentions(ctx);
    return true;
  }
}

// AI 单位意图：定义带 getIntention 用之，否则未知
function intentionOf(def, unit, { battleState, player }) {
  return def.getIntention ? def.getIntention(unit, battleState, player) : { kinds: ['unknown'] };
}

// 意图数值口径要吃 PRE 修饰族里「结算前可预知」的部分：蓄势对该单位所有非固定伤害
// +层数（effects.js PRE 订阅），getIntention 的 damage 不含它的话预告系统性偏低
// （石茧预告 13 实打 17 一类）。攻击类数值统一加当前蓄势层数。
// 注：蓄势受生命伤害会掉层，玩家打完后实打可能低于预告——预报口径与既有一致。
function withMomentumBonus(unit, intention) {
  const stacks = unit.getEffectStacks('momentum');
  if (stacks > 0 && typeof intention?.damage === 'number' && intention.kinds?.some(isAttackKind)) {
    return {
      ...intention, damage: intention.damage + stacks,
      ...(intention.followUp == null ? {} : { followUp: intention.followUp + stacks }),
    };
  }
  return intention;
}

// 恢复防御占用本次行动，外显与普通眩晕一致。
function unitIntention(def, unit, ctx) {
  if (unit.guard?.broken) return { kinds: ['stun'], note: '恢复防御' };
  if (unit.getEffectStacks('stun') > 0) return { kinds: ['stun'], note: '跳过行动' };
  return withMomentumBonus(unit, intentionOf(def, unit, ctx));
}

// 全量刷新 AI 单位意图。调用点：战前初始意图（battleRoot.js，战前子指令落地后）、
// 敌方回合结束预算（turn.js）、每次 AI 行动结算后（本文件）、玩家每次出牌结算后
// （skill.js）、被动伤害触发破防晕眩时（battleRoot.js）。
export function refreshIntentions(ctx) {
  const { battleState } = ctx;
  for (const e of aliveEnemies(battleState)) {
    e.intention = unitIntention(getEnemyDefinition(e.defId), e, ctx);
  }
  for (const a of aliveAllies(battleState)) {
    a.intention = unitIntention(getAllyDefinition(a.defId), a, ctx);
  }
}
