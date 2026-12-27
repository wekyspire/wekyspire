// 按结算指令比对意图。校验目标是怪物本次实际打出的每一击（未扣玩家的防御和护盾）。
import assert from 'node:assert/strict';
import '../src/core/content/index.js';
import { allEnemies } from '../src/core/enemies/registry.js';
import { BattleDriver } from '../src/core/sdk/driver.js';
import { DealDamageInstruction } from '../src/core/instructions/combat.js';
import { AddCardInstruction } from '../src/core/instructions/cards.js';
import AIActInstruction, { refreshIntentions } from '../src/core/instructions/aiAct.js';
import { attackNumbers } from '../src/core/intentKinds.js';
import { heldForEnemy, pickOverflowVictims } from '../src/core/skills/helpers.js';

const deck = Array(12).fill('punchC');
const fight = (id, opts = {}) => new BattleDriver({ enemies: [id], deck, ...opts }).start();
const add = defId => new AddCardInstruction({ defId, toZone: 'hand' });

// 预告跟手牌变化，首拍不能读“上次行动时的上限”。
{
  const d = fight('ledgerImp');
  const [e] = d.state.enemies;
  assert.equal(e.intention.damage, 19);
  d.dump('punchC');
  assert.equal(e.intention.damage, 13);
  d.endTurn();
  assert.equal(e.getEffectStacks('strength'), 0);
  assert.equal(e.intention.shield, 6);
}
{
  const d = fight('manorLord');
  const [e] = d.state.enemies;
  assert.equal(e.intention.damage, 9);
  d.endTurn();
  assert.deepEqual(e.intention.kinds, ['summon']);
  d.endTurn();
  assert.equal(e.intention.damage, 13);
  d.endTurn();
  assert.equal(e.intention.shield, 8);
  d.endTurn().endTurn();
  assert.equal(e.intention.damage, 9); // 已有仆人
}
{
  const d = fight('candleWarden', { config: { initialDraw: 5 } });
  const [e] = d.state.enemies;
  e._bellCount = 3;
  refreshIntentions(d.ctx);
  assert.equal(attackNumbers(e.intention), '10+12');
  d.dump('punchC');
  assert.equal(attackNumbers(e.intention), '10');
  d.dispatch(add('whetstoneC')); // 短暂，敌人行动前会离手
  assert.equal(d.handIds().length, 5);
  assert.equal(e.intention.fx, 'muted');
  assert.equal(heldForEnemy(d.state, d.player).length, 4);
  d.endTurn();
  assert.equal(d.calls('playScript').find(c => c.args[0].script === 'enemyAct').args[0].fx, 'muted');
}
{
  const d = fight('candleWarden', { player: { maxHandSize: 4 } });
  const [e] = d.state.enemies;
  e._bellCount = 3;
  d.dispatch(add('punchC')).dispatch(add('badOmenC'));
  const hand = d.state.zones.hand;
  assert.deepEqual(pickOverflowVictims(hand, d.ctx), [hand.at(-1).uniqueID, hand.at(-2).uniqueID]);
  assert.equal(e.intention.fx, 'muted');
  d.endTurn();
  assert.deepEqual(d.handIds(), Array(4).fill('punchC'));
}
{
  const d = new BattleDriver({ enemies: ['ferryKeeper'], deck: ['punchC', 'whetstoneC', 'whetstoneC'] });
  d.player.relics.push('cloudBottle');
  d.start();
  assert.equal(d.state.enemies[0].intention.damage, 15, '摆渡人只看能留到他出手时的那张拳');
  d.endTurn();
  assert.equal(d.player.hp, d.player.maxHp - 12);
  assert.equal(d.player.shield, 3, '临时在手的磨刀不能触发一瓶晴天');
}
{
  const d = fight('acadMonitor');
  d.endTurn().endTurn().dump('punchC').endTurn();
  assert.equal(d.handIds().length, 4, '驳回应使第四回合少抽一张');
  d.endTurn();
  assert.equal(d.handIds().length, 5);
}
for (const id of ['dizzy', 'muddle', 'daze']) {
  const d = new BattleDriver({ enemies: ['slime'], deck });
  d.ctx.runState.pendingDebuffs = [{ id, battlesLeft: 1 }];
  d.start();
  assert.equal(d.handIds().length, id === 'daze' ? 3 : 4);
  d.endTurn();
  assert.equal(d.handIds().length, 4);
  d.endTurn();
  assert.equal(d.handIds().length, id === 'daze' ? 4 : 5);
}

// 三组局面分别覆盖常规循环、低血转段和有同伴时的条件行动。跳拍不触发行动 POST。
let count = 0;
for (const { id } of allEnemies()) {
  for (const mode of ['单独', '残血', '结伴']) {
    const d = fight(id, { enemies: mode === '结伴' ? [id, 'slime'] : [id], player: { maxHp: 20000 } });
    const [e] = d.state.enemies;
    if (mode === '残血') {
      e.hp = Math.ceil(e.hp * 0.25);
      refreshIntentions(d.ctx);
    }
    let actual, expected;
    d.kernel.addSubscription({
      when: AIActInstruction, phase: 'pre', filter: i => i.unit === e,
      react() {
        actual = [];
        const it = e.intention;
        expected = it?.damage == null ? [] : Array(it.hits ?? 1).fill(it.damage);
        if (it?.followUp != null) expected.push(it.followUp);
      },
    });
    d.kernel.addSubscription({
      when: DealDamageInstruction, phase: 'post',
      filter: i => i.source === e && i.target === d.player,
      react(i) { actual.push(i.payload.damage); },
    });
    d.kernel.addSubscription({
      when: AIActInstruction, phase: 'post', filter: i => i.unit === e,
      react() {
        assert.deepEqual(actual, expected, `${id} · ${mode} · 第 ${d.state.turn.count} 回合`);
        count++;
      },
    });
    for (let t = 0; t < 14 && !d.isFinished(); t++) d.endTurn();
  }
}
console.log('意图检测通过 ·', count, '次行动，以及收账、鸣钟、超载弃牌和抽牌惩罚');
