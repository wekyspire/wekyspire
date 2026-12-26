import BattleInstruction, { WAIT } from '../kernel/BattleInstruction.js';
import { resetTurnHistory, aliveAllies, aliveEnemies } from '../state/battleState.js';
import { resetGuards } from '../state/guard.js';
import { DrawCardsInstruction, DiscardOverflowInstruction } from './cards.js';
import { effectiveHandCount, handLimitOf } from '../skills/helpers.js';
import { AddEffectInstruction } from './effects.js';
import { SweepSkillCooldownInstruction } from './skill.js';
import { GainManaInstruction } from './resources.js';
import { DealDamageInstruction } from './combat.js';
import AIActInstruction, { refreshIntentions } from './aiAct.js';
import { getAllyDefinition } from '../allies/registry.js';
import { getEnemyDefinition } from '../enemies/registry.js';

// ---- 回合标记指令：本身无结算，是效果订阅的挂载点（回合开始/结束效果 = 其 POST 订阅） ----

export class TurnStartInstruction extends BattleInstruction {
  constructor(side) {
    super();
    this.side = side;   // 燃烧等效果按 side 过滤（自己的回合开始才 tick）
  }
  execute() { return true; }
}

export class TurnEndInstruction extends BattleInstruction {
  constructor(side) {
    super();
    this.side = side;
  }
  execute(ctx) {
    // turn 窗口订阅（如"本回合内丢牌时抽牌"）随回合结束清扫
    ctx.kernel.clearWindow('turn');
    return true;
  }
}

export class PlayerTurnStartInstruction extends TurnStartInstruction {
  constructor() { super('player'); }
}
export class EnemyTurnStartInstruction extends TurnStartInstruction {
  constructor() { super('enemy'); }
}
export class PlayerTurnEndInstruction extends TurnEndInstruction {
  constructor() { super('player'); }
}
export class EnemyTurnEndInstruction extends TurnEndInstruction {
  constructor() { super('enemy'); }
}

// 咏唱触发挂载点（battle.md P5「主角咏唱卡触发」）：本身无结算，激活咏唱卡的
// 触发效果 = 其 POST 订阅（activated.subscriptions 注册，owner = 卡牌，熄灭时注销）。
// 「快速咏唱」等价于提前提交一次本指令——同一挂载点复用，触发逻辑单一。
export class ChantTriggerInstruction extends BattleInstruction {
  execute() { return true; }
}

// ---- 玩家回合：阶段机（battle.md §3.1 阶段映射）----
// P1 回合开始 → P2 冷却推进 → P3 抽牌 → P4 WAIT 玩家操作 → P5 咏唱触发
// → P7 盟友行动 → P6/P8 回合结束结算（主角回合结束与"回合结束类触发"合并为一枚指令：
//   现有机械内容——滞气递减、短暂回库、turn 窗口清扫——全部属于 P8；P6 在本实现里
//   只是"玩家操作结束"的边界，由 P7 之前的位置天然表达）
// → P9 清理段（超载尾弃：超出容量的手牌从尾部弃回牌库底，激活咏唱豁免）
export class PlayerTurnInstruction extends BattleInstruction {
  constructor() {
    super();
    this.endRequested = false;   // 玩家点"结束回合"时由流程层置位
  }

  execute(ctx) {
    switch (this._stage) {
      case 0:
        ctx.battleState.turn.side = 'player';
        ctx.battleState.turn.count += 1;
        resetGuards(ctx.battleState.enemies);
        resetTurnHistory(ctx.battleState);
        // 护盾重置不在这里——它由 battleRoot 注册的订阅在**回合开始效果结算之后**执行
        // （先清盾会让燃烧等固定伤害永远吃不到护盾——顺序敏感，勿调换）
        ctx.player.actionPoints = ctx.player.maxActionPoints;
        // 魏启自然恢复：每回合开始 +1（battle.md §6；走指令——上限截断与 PRE 修饰同管线）
        // 银行机恶魔词条（无梦/噩梦/失眠）在指定回合内暂停自动回复
        if (ctx.battleState.debuffs.noManaRegenTurns <= 0) {
          ctx.kernel.submitInstruction(new GainManaInstruction({ amount: 1 }), this);
        }
        ctx.kernel.submitInstruction(new PlayerTurnStartInstruction(), this);
        return false;
      case 1:
        // 晕眩（效果 'stun'）：本回合跳过行动段（P4）。判定固定在回合开始的这一拍
        // （回合开始效果 tick 之后读层数 + 记旗标 + 层数 -1）——不能放在 case 3：
        // WAIT 续跑（每次出牌后 kernel.resume）会反复重入 case 3，当回合内新获得的
        // 晕眩（如打出午休）会立刻掐断当前回合。AI 单位的晕眩由效果订阅 veto
        // AIActInstruction 实现（content/effects.js）；玩家的「行动」是 WAIT 段，
        // 订阅无法 veto，只能由阶段机按旗标短路。
        this._stunned = ctx.player.getEffectStacks('stun') > 0;
        if (this._stunned) {
          ctx.kernel.submitInstruction(
            new AddEffectInstruction({ target: ctx.player, effectId: 'stun', stacks: -1 }), this);
        }
        // 冷却推进（P2）：回合开始对手牌与牌库中计时未尽的卡各推进 1 拍
        ctx.kernel.submitInstruction(new SweepSkillCooldownInstruction(), this);
        return false;
      case 2:
        // 首回合不抽牌：起手牌由 PreBattle 的 initialDraw 发放
        if (ctx.battleState.turn.count > 1) {
          const d = ctx.battleState.debuffs;
          // 这是剩余次数，回合末已经递减。监察在敌方行动时施加，下一回合立即生效。
          const penalty = d.drawPenaltyTurns > 0 ? 1 : 0;
          // 抽到**手牌容量**（加权口径，两级手牌制）：留手 = 放弃等额新牌，
          // 囤牌自动被课税。config.drawPerTurn 是"每回合抽牌数上限"调参旋钮——
          // 99 ≈ 必抽满，调小则每回合最多抽 N 张
          const room = handLimitOf(ctx) - effectiveHandCount(ctx);
          // turnDrawBonus：遗物/效果给的「下回合抽牌 +N」（囤囤鼠之宝藏：尾手自由牌 ≤2 时记 1），
          // 加在 room 上 = 可以顶过容量抽（占用超载空间、当回合有效），随取用清零
          const bonus = ctx.battleState.scratch.turnDrawBonus ?? 0;
          ctx.battleState.scratch.turnDrawBonus = 0;
          const count = Math.max(0, Math.min(ctx.battleState.config.drawPerTurn, room + bonus) - penalty);
          // 回合抽牌指令**无条件提交**（count 0 = 空抽）：「回合抽牌之后再抽一次」类
          // 效果（润滑油：第二回合开始时抽 4）挂本指令 POST 即得稳定时点，不必新增
          // 回合阶段。被滞气 veto 的抽牌不触发 POST——滞气 = 一切抽牌禁止，口径自洽。
          ctx.kernel.submitInstruction(
            new DrawCardsInstruction({ count, reason: 'turnStart' }), this);
        }
        return false;
      case 3:
        // 起手补牌、弃牌和额外回合会改变按留牌或本回合出牌数计算的意图。
        refreshIntentions(ctx);
        if (this._stunned) return false;   // 晕眩：跳过行动段（P5 咏唱/P7 盟友/P8 照常）
        if (this.endRequested) return false;
        return WAIT;
      case 4:
        // P5 咏唱触发：激活咏唱卡的每回合触发效果（无激活咏唱时本指令空转）
        ctx.kernel.submitInstruction(new ChantTriggerInstruction(), this);
        return false;
      case 5:
        // P7 盟友行动（玩家操作之后）
        for (const ally of aliveAllies(ctx.battleState)) {
          ctx.kernel.submitInstruction(
            new AIActInstruction({ unit: ally, resolveDef: getAllyDefinition }), this);
        }
        return false;
      case 6: {
        // 银行机恶魔词条（回合末结算）：落魄/失望的持续伤害、绝望的定时死亡，
        // 以及「前 N 回合」类计数的递减（在回合末推进，下一回合开始即生效）
        const d = ctx.battleState.debuffs;
        const t = ctx.battleState.turn.count;
        if (d.dotFromTurn && t >= d.dotFromTurn.turn) {
          ctx.kernel.submitInstruction(new DealDamageInstruction({
            target: ctx.player, amount: d.dotFromTurn.amount, tags: ['demonDot'], type: 'minor',
          }), this);
        }
        if (d.deathAtTurnEnd && t === d.deathAtTurnEnd) {
          // 绝望：第 N 回合结束时死亡——穿透一切（护盾/防御都不该救）
          ctx.kernel.submitInstruction(new DealDamageInstruction({
            target: ctx.player, amount: 9999, pierce: true, tags: ['despair'], type: 'minor',
          }), this);
        }
        if (d.drawPenaltyTurns > 0) d.drawPenaltyTurns -= 1;
        if (d.noManaRegenTurns > 0) d.noManaRegenTurns -= 1;
        ctx.kernel.submitInstruction(new PlayerTurnEndInstruction(), this);
        return false;
      }
      case 7:
        // P9 清理段·超载尾弃：回合结束触发全部结算完之后，把超出容量的手牌从尾部
        // 弃回牌库底（激活咏唱豁免）——「回合内抽上来的牌不过夜」
        ctx.kernel.submitInstruction(new DiscardOverflowInstruction(), this);
        return false;
      default:
        return true;
    }
  }
}

// ---- 敌方回合：敌人按数组序依次行动，行动后预算下回合意图 ----
export class EnemyTurnInstruction extends BattleInstruction {
  execute(ctx) {
    switch (this._stage) {
      case 0:
        ctx.battleState.turn.side = 'enemy';
        resetGuards(ctx.battleState.enemies);
        // 行动者快照在回合开始效果**之前**取：EnemyTurnStart
        // 的订阅链会复活单位（腐败根须 reviveKit）——刚复活的敌人不得卷入本回合
        // 行动（与召唤尾插同语义：本回合出现的单位下回合起参战）。
        this._actors = aliveEnemies(ctx.battleState);
        ctx.kernel.submitInstruction(new EnemyTurnStartInstruction(), this);
        return false;
      case 1:
        // 短暂牌、尾弃、复苏与回合初持续伤害都可能改招。起手演出也读这次刷新。
        refreshIntentions(ctx);
        // 快照里的单位此刻可能已死（回合开始效果的极端情况）——行动前再验活
        for (const e of this._actors) {
          if (e.isDead()) continue;
          ctx.kernel.submitInstruction(
            new AIActInstruction({ unit: e, resolveDef: getEnemyDefinition }), this);
        }
        this._actors = null;
        return false;
      case 2:
        // 下回合意图预算：敌我 AI 单位同刷（盟友行动在玩家回合 P7，此处一并预告）。
        // 带晕眩层数的单位意图覆写为「晕眩」——预告 = 实际（其下回合行动必被
        // veto 跳过，显示脚本意图会误导），也是 'stun' 意图 kind 的通用来源。
        // 刷新本体在 aiAct.js（出牌/AI 行动后也按同一口径刷，预告不陈旧）。
        refreshIntentions(ctx);
        ctx.kernel.submitInstruction(new EnemyTurnEndInstruction(), this);
        return false;
      default:
        return true;
    }
  }
}

// ---- 回合循环：交替提交玩家/敌方回合，直到内核终局 abort（战斗结束的唯一出口） ----
export class TurnLoopInstruction extends BattleInstruction {
  execute(ctx) {
    // 额外回合（〈盗取时间〉）：本拍轮到敌方回合时消费跳过标记，不提交任何回合指令，
    // 下一次执行落在偶数位 = 立刻开始玩家的下一个回合（敌方回合整段不发生，
    // 含其回合开始效果 tick 与意图刷新）
    if (this._stage % 2 === 1 && (ctx.battleState.scratch.skipEnemyTurns ?? 0) > 0) {
      ctx.battleState.scratch.skipEnemyTurns -= 1;
      return false;
    }
    if (this._stage % 2 === 0) {
      ctx.kernel.submitInstruction(new PlayerTurnInstruction(), this);
    } else {
      ctx.kernel.submitInstruction(new EnemyTurnInstruction(), this);
    }
    return false;
  }
}
