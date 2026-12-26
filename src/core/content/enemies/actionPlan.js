// 塔里还在值班的几组敌人。一次读招返回意图和结算，预览只取前者。
// 读招是纯函数，行动时才执行指令。晕眩会跳过整拍，不推进各自的轮次。
import Enemy from '../../state/enemy.js';
import { aliveEnemies } from '../../state/battleState.js';
import { registerEnemy } from '../../enemies/registry.js';
import {
  DealDamageInstruction, GainShieldInstruction, ApplyHealInstruction,
} from '../../instructions/combat.js';
import { AddEffectInstruction } from '../../instructions/effects.js';

export function shift({ id, name, hp, difficulty, read, onBattleStart }) {
  registerEnemy({
    id, name, difficulty, onBattleStart,
    createUnit: () => new Enemy({ defId: id, name, maxHp: hp }),
    getIntention: (unit, bs, player) => read(unit, bs, player).intent,
    act: ctx => read(ctx.unit, ctx.battleState, ctx.player).perform(ctx),
  });
}

export const effect = (ctx, target, effectId, stacks) =>
  ctx.kernel.submitInstruction(new AddEffectInstruction({ target, effectId, stacks }));
export const shield = (ctx, target, amount) =>
  ctx.kernel.submitInstruction(new GainShieldInstruction({ target, amount }));
export const heal = (ctx, target, amount) =>
  ctx.kernel.submitInstruction(new ApplyHealInstruction({ target, amount }));
export const others = (unit, bs) => aliveEnemies(bs).filter(e => e !== unit);
export const played = bs => bs.history.turn.played;

export function strike(unit, base, note, fx, { kind = 'attack', hits = 1, extra, after } = {}) {
  const damage = base + unit.getStat('attack');
  return {
    intent: { kinds: extra ? [kind, extra] : [kind], damage, hits, note, fx },
    perform(ctx) {
      for (let i = 0; i < hits; i++) {
        ctx.kernel.submitInstruction(new DealDamageInstruction({ source: unit, target: ctx.player, amount: damage }));
      }
      after?.(ctx);
    },
  };
}

export function guard(amount, note, fx, targets) {
  return {
    intent: { kinds: ['defend'], shield: amount, note, fx, targets: targets.map(t => t.uniqueID) },
    perform(ctx) {
      for (const target of targets) shield(ctx, target, amount);
    },
  };
}
