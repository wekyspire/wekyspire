// 神龛专属遗物。均不占槽，选择时即可比较效果。战斗内记账只用 scratch。
import { registerRelic } from '../relics/registry.js';
import { ApplyDamageInstruction, DealDamageInstruction, GainShieldInstruction } from '../instructions/combat.js';
import { PlayerTurnStartInstruction, PlayerTurnEndInstruction } from '../instructions/turn.js';
import { GainManaInstruction, GainActionPointsInstruction } from '../instructions/resources.js';
import { DrawCardsInstruction } from '../instructions/cards.js';

function shrineRelic(def) {
  registerRelic({ rarity: 'S', nonSlot: true, acquisition: ['myth'], ...def });
}

function firstBreak(id, reward) {
  return () => [{
    when: ApplyDamageInstruction, phase: 'post',
    filter: (hit, { battleState: bs }) => hit.result?.guardBreak && bs.scratch[id] !== bs.turn.count,
    react(hit, ctx) {
      ctx.battleState.scratch[id] = ctx.battleState.turn.count;
      for (const instr of reward()) ctx.kernel.submitInstruction(instr, hit);
    },
  }];
}

shrineRelic({
  id: 'breachBell', name: '破阵铃',
  description: '每回合首次使敌人/named{破防}时，获得1行动力。',
  flavor: '铃舌早就断了。敌人脚下那一声脆响，恰好替它报了时。',
  subscriptions: firstBreak('relic:breachBell', () => [new GainActionPointsInstruction({ amount: 1 })]),
});

shrineRelic({
  id: 'hiddenSheath', name: '藏锋鞘',
  description: '回合结束时若还有行动力，下回合额外获得1行动力并抽1张牌。',
  flavor: '归鞘时留一寸，出鞘时快一步。',
  subscriptions: () => [{
    when: PlayerTurnEndInstruction, phase: 'post',
    filter: (_, ctx) => ctx.player.actionPoints > 0,
    react: (_, ctx) => { ctx.battleState.scratch['relic:hiddenSheath'] = true; },
  }, {
    when: PlayerTurnStartInstruction, phase: 'post',
    filter: (_, ctx) => ctx.battleState.scratch['relic:hiddenSheath'],
    react(instr, ctx) {
      const s = ctx.battleState.scratch;
      s['relic:hiddenSheath'] = false;
      s.turnDrawBonus = (s.turnDrawBonus ?? 0) + 1;
      ctx.kernel.submitInstruction(new GainActionPointsInstruction({ amount: 1 }), instr);
    },
  }],
});

shrineRelic({
  id: 'pairedJade', name: '同心环',
  description: '每回合对同一敌人每命中3段攻击，追加5点固定伤害。',
  flavor: '两环相撞，第三声从骨头里传来。',
  subscriptions: () => [{
    when: ApplyDamageInstruction, phase: 'post',
    filter: (hit, ctx) => ctx.battleState.turn.side === 'player' && hit.source === ctx.player
      && hit.type === 'major' && hit.target.side === 'enemy' && !hit.target.isDead(),
    react(hit, ctx) {
      const { scratch, turn } = ctx.battleState;
      const key = 'relic:pairedJade:' + hit.target.uniqueID;
      if (scratch[key + ':turn'] !== turn.count) {
        scratch[key + ':turn'] = turn.count;
        scratch[key] = 0;
      }
      if (++scratch[key] % 3 === 0) ctx.kernel.submitInstruction(new DealDamageInstruction({
        source: ctx.player, target: hit.target, type: 'minor', amount: 5, fixed: true,
      }), hit);
    },
  }],
});

shrineRelic({
  id: 'clockworkHeart', name: '发条心',
  description: '受伤后若生命不超过一半，获得18护盾。每场战斗限一次。',
  flavor: '心跳最慢的时候，发条绷得最紧。',
  subscriptions: () => [{
    when: ApplyDamageInstruction, phase: 'post', window: 'once',
    filter: (hit, { player }) => hit.target === player && hit.result?.dealt > 0
      && !player.isDead() && player.hp * 2 <= player.maxHp,
    react: (hit, ctx) => ctx.kernel.submitInstruction(
      new GainShieldInstruction({ target: ctx.player, amount: 18 }), hit),
  }],
});

shrineRelic({
  id: 'azureQuill', name: '回蓝羽',
  description: '每回合首次使敌人/named{破防}时，回复1魏启并抽1张牌。',
  flavor: '蘸一点碎甲的粉末，就能续写咒文。',
  subscriptions: firstBreak('relic:azureQuill', () => [
    new GainManaInstruction({ amount: 1 }), new DrawCardsInstruction({ count: 1 }),
  ]),
});

shrineRelic({
  id: 'lionAegis', name: '狮首盾',
  description: '你的回合开始时，额外获得3护盾。',
  flavor: '它替每个守夜人站第一班岗。',
  subscriptions: () => [{
    when: PlayerTurnStartInstruction, phase: 'post', priority: -100,
    react: (instr, ctx) => ctx.kernel.submitInstruction(
      new GainShieldInstruction({ target: ctx.player, amount: 3 }), instr),
  }],
});
