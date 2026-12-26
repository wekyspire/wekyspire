// 旅途中带走的小东西。固定事件按来源筛去已持有项，商店、神龛和掉落池均不抽。
import { registerRelic } from '../relics/registry.js';
import { ApplyDamageInstruction, DealDamageInstruction, GainShieldInstruction } from '../instructions/combat.js';
import { PlayerTurnStartInstruction, PlayerTurnEndInstruction } from '../instructions/turn.js';
import { DiscardOverflowInstruction } from '../instructions/cards.js';
import { GainManaInstruction, GainActionPointsInstruction } from '../instructions/resources.js';

function keepsake(def) {
  registerRelic({ rarity: 'A', nonSlot: true, acquisition: ['event'], ...def });
}

keepsake({
  id: 'rainStamp', name: '回邮信封',
  description: '每场战斗的第二回合多抽2张牌，额外获得1行动力。',
  flavor: '别舔封口。伸到屋檐外就好。',
  subscriptions: () => [{
    when: PlayerTurnStartInstruction, phase: 'post',
    filter: (_, c) => c.battleState.turn.count === 2,
    react(instr, c) {
      const s = c.battleState.scratch;
      s.turnDrawBonus = (s.turnDrawBonus ?? 0) + 2;
      c.kernel.submitInstruction(new GainActionPointsInstruction({ amount: 1 }), instr);
    },
  }],
});

keepsake({
  id: 'cloudBottle', name: '一瓶晴天',
  description: '回合结束时至少留有2张未咏唱的手牌，下回合开始额外获得4护盾。',
  flavor: '说明书上写着，阴天也能打开。',
  subscriptions: () => [{
    when: DiscardOverflowInstruction, phase: 'post',
    react(_, c) {
      // 短暂、锁定与尾弃都已落地，敌人还没开始塞牌，只认真正留下来的手牌。
      const bs = c.battleState;
      bs.scratch['cloudBottle:ready'] = bs.zones.hand.filter(card => !card.isActivated).length >= 2;
    },
  }, {
    when: PlayerTurnStartInstruction, phase: 'post', priority: -100,
    filter: (_, c) => c.battleState.scratch['cloudBottle:ready'],
    react(instr, c) {
      c.battleState.scratch['cloudBottle:ready'] = false;
      c.kernel.submitInstruction(new GainShieldInstruction({ target: c.player, amount: 4 }), instr);
    },
  }],
});

keepsake({
  id: 'lightningBell', name: '引雷铃', rarity: 'B',
  description: '每回合你的攻击首次被护盾吸收时，对该敌人追加6点穿透伤害。',
  flavor: '哑了两百年，淋场雨就好了。',
  subscriptions: () => [{
    when: ApplyDamageInstruction, phase: 'post',
    filter: (hit, c) => hit.source === c.player && hit.type === 'major' && hit.target.side === 'enemy'
      && !hit.target.isDead() && hit.result?.shieldAbsorbed > 0 && c.battleState.turn.side === 'player'
      && c.battleState.scratch.lightningBell !== c.battleState.turn.count,
    react(hit, c) {
      c.battleState.scratch.lightningBell = c.battleState.turn.count;
      c.kernel.submitInstruction(new DealDamageInstruction({
        source: c.player, target: hit.target, amount: 6, type: 'minor', pierce: true,
      }), hit);
    },
  }],
});

keepsake({
  id: 'slowWatch', name: '慢半拍的表', rarity: 'B',
  description: '若上一回合恰好打出2张牌，回合开始额外回复1魏启。',
  flavor: '每到整点，先听见隔壁那一声。',
  subscriptions: () => [{
    when: PlayerTurnEndInstruction, phase: 'post',
    react(_, c) { c.battleState.scratch.slowWatch = c.battleState.history.turn.played === 2; },
  }, {
    when: PlayerTurnStartInstruction, phase: 'post',
    filter: (_, c) => c.battleState.scratch.slowWatch,
    react(instr, c) {
      c.battleState.scratch.slowWatch = false;
      c.kernel.submitInstruction(new GainManaInstruction({ amount: 1 }), instr);
    },
  }],
});
