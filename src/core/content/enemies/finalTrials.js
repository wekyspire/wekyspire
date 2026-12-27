// 终塔试炼。招式表既驱动行动，也生成意图。跳过行动不会暗中推进招式。
import Enemy from '../../state/enemy.js';
import { registerEnemy } from '../../enemies/registry.js';
import { registerEffect } from '../../effects/registry.js';
import { registerSkill } from '../../skills/registry.js';
import { aliveEnemies } from '../../state/battleState.js';
import { ApplyDamageInstruction, DealDamageInstruction, GainShieldInstruction } from '../../instructions/combat.js';
import { AddEffectInstruction } from '../../instructions/effects.js';
import { AddCardInstruction } from '../../instructions/cards.js';

const effect = (ctx, target, effectId, stacks, parent) => ctx.kernel.submitInstruction(
  new AddEffectInstruction({ target, effectId, stacks }), parent);
const junk = (ctx, defId, parent) => ctx.kernel.submitInstruction(
  new AddCardInstruction({ defId, toZone: 'deck', index: 'random' }), parent);

function strike(ctx, beat) {
  const { unit, player, kernel } = ctx;
  const amount = beat.base + unit.getStat('attack');
  for (let i = 0; i < (beat.hits ?? 1); i++) {
    kernel.submitInstruction(new DealDamageInstruction({ source: unit, target: player, amount }));
  }
}

function forecast(unit, beat, note = beat.note) {
  if (!beat.base) return { kinds: [beat.kind], shield: beat.shield, note };
  const hits = beat.hits ?? 1;
  const damage = beat.base + unit.getStat('attack');
  const kinds = [damage * hits >= 18 ? 'heavy' : 'attack'];
  if (beat.debuff || beat.junk) kinds.push('debuff');
  return { kinds, damage, hits, note };
}

// 三将各自按三拍循环。重击错开，打断其中一人会改变之后的合击时机。
function general(id, name, maxHp, beats) {
  registerEnemy({
    id, name,
    createUnit: () => new Enemy({ defId: id, name, maxHp }),
    getIntention: unit => forecast(unit, beats[unit.actionIndex % beats.length]),
    act(ctx) {
      const beat = beats[ctx.unit.actionIndex % beats.length];
      if (beat.base) strike(ctx, beat);
      for (const target of aliveEnemies(ctx.battleState)) {
        if (beat.shield) ctx.kernel.submitInstruction(new GainShieldInstruction({ target, amount: beat.shield }));
        if (beat.rally) effect(ctx, target, 'strength', beat.rally);
      }
      if (beat.debuff) effect(ctx, ctx.player, ...beat.debuff);
    },
  });
}

general('redGeneral', '赤旌将军', 106, [
  { base: 18, note: '落霞斩' },
  { kind: 'buff', rally: 2, note: '扬旗，全军力量增加2' },
  { base: 6, hits: 2, note: '回锋' },
]);
general('jadeGeneral', '青垒将军', 130, [
  { kind: 'defend', shield: 10, note: '列阵，全军获得10护盾' },
  { base: 19, note: '撞城' },
  { kind: 'defend', shield: 14, note: '坚壁，全军获得14护盾' },
]);
general('frostGeneral', '霜翎将军', 88, [
  { base: 7, note: '试弦' },
  { base: 5, debuff: ['weaken', 2], note: '封脉箭，赋予虚弱2' },
  { base: 6, hits: 3, note: '三雁齐飞' },
]);

// 何其正残影的三段生命共用一根血条。阶段地板挡住溢伤，后续连击段能继续进下一段。
const EXAMS = [
  { name: '问心', floor: 540, beats: [
    { base: 8, junk: 2 }, { base: 6, hits: 2, junk: 1 }, { base: 10, junk: 2 }, { base: 16, junk: 1 },
  ] },
  { name: '炼身', floor: 300, beats: [
    { base: 12, debuff: ['weaken', 2], note: '虚弱2' },
    { base: 7, hits: 3, debuff: ['poison', 4], note: '中毒4' },
    { base: 12, debuff: ['burn', 5], note: '燃烧5' },
    { base: 7, hits: 3, note: '连掌' },
  ] },
  { name: '归一', floor: 0, beats: [
    { base: 12, hits: 3, note: '三叩' }, { base: 26, note: '镇岳' },
    { base: 8, hits: 2, note: '合掌' }, { kind: 'stun', note: '回气，不行动' },
  ] },
];

registerSkill({
  id: 'distraction', image: 'distraction', name: '杂念', type: 'normal', tier: 'Z',
  cost: { mana: 0, actionPoint: 1 }, charges: { max: Infinity, cooldownTurns: 0 },
  cardMode: 'normal', targetMode: 'none', keywords: ['exhaust'], canSpawnAsReward: false,
  use: () => true, describe: () => '无效果。',
});

registerEffect({
  id: 'examWall', type: 'buff', stacking: 'count', name: '考核壁', icon: '◈', color: 'cyan',
  description: '问心阶段每段至多损失30生命。生命降至540、300时转段，清除自身效果，但保留本回合破防造成的晕眩。最后一阶段会针对你此前的打法反制。',
  statModifiers: {
    damageLimit: (_, u) => u.examIndex === 0 ? 30 : 0,
    minHp: (_, u) => EXAMS[u.examIndex]?.floor ?? 0,
  },
});

// 以达到各项门槛的比例比较不同量纲，平局按表序。记录只占本场寿命。
function counter(ctx, unit, hit) {
  const { battleState: bs, player } = ctx;
  const choices = [
    { score: unit.examDot / Math.max(1, unit.examLost) / 0.35, name: '清心', buffs: [['pure', 7]] },
    { score: unit.examHits >= 8 ? 12 * unit.examHits / Math.max(1, unit.examDirect) : 0,
      name: '刺甲', buffs: [['thorns', 7]] },
    { score: bs.history.battle.drawn / Math.max(1, bs.turn.count) / 7, name: '禁卷',
      curses: ['forget', 'distort', 'painCurse', 'hush', 'evilHex'] },
    { score: player.maxHandSize <= 5 ? 1 : 0, name: '束手', debuff: ['constrict', 2] },
  ];
  const pick = choices.filter(c => c.score >= 1).sort((a, b) => b.score - a.score)[0]
    ?? { name: '金身', buffs: [['strength', 9], ['pure', 3], ['defense', 6]] };
  unit.examCounter = pick.name;
  for (const buff of pick.buffs ?? []) effect(ctx, unit, ...buff, hit);
  if (pick.debuff) effect(ctx, player, ...pick.debuff, hit);
  for (const id of pick.curses ?? []) junk(ctx, id, hit);
}

function currentBeat(unit) {
  const exam = EXAMS[unit.examIndex ?? 0];
  return exam.beats[unit.actionIndex % exam.beats.length];
}

registerEnemy({
  id: 'masterEcho', name: '何其正残影',
  createUnit: () => new Enemy({ defId: 'masterEcho', name: '何其正残影', maxHp: 720 }),
  onBattleStart(ctx, unit) {
    unit.examIndex = unit.examLost = unit.examDot = unit.examHits = unit.examDirect = 0;
    effect(ctx, unit, 'examWall', 1);
    ctx.kernel.addSubscription({
      when: ApplyDamageInstruction, phase: 'post', priority: 50, owner: 'enemy:' + unit.uniqueID + ':exam',
      filter: hit => hit.target === unit && unit.examIndex < 2 && hit.result.dealt > 0,
      react(hit, c) {
        const lost = hit.result.dealt;
        unit.examLost += lost;
        if (hit.tags.includes('burn') || hit.tags.includes('poison')) unit.examDot += lost;
        else if (hit.source === c.player && hit.type === 'major') {
          unit.examHits++;
          unit.examDirect += lost;
        }
        if (unit.hp > EXAMS[unit.examIndex].floor) return;
        unit.examIndex++;
        unit.actionIndex = 0;
        for (const e of unit.effects) {
          // 本回合刚打出的破防不能被转阶段吞掉。
          if (e.effectId === 'stun' && unit.guard?.broken) continue;
          if (e.effectId !== 'examWall' || unit.examIndex === 2) effect(c, unit, e.effectId, -e.stacks, hit);
        }
        if (unit.examIndex === 2) counter(c, unit, hit);
        c.presenter?.playScript?.({ script: 'bosses/exam', unit: unit.uniqueID, phase: unit.examIndex });
      },
    });
  },
  act(ctx) {
    const beat = currentBeat(ctx.unit);
    if (beat.base) strike(ctx, beat);
    if (beat.debuff) effect(ctx, ctx.player, ...beat.debuff);
    if (beat.junk) {
      for (let i = 0; i < beat.junk; i++) junk(ctx, 'distraction');
      effect(ctx, ctx.unit, 'dodge', 1);
      effect(ctx, ctx.unit, 'strength', 2);
    }
  },
  getIntention(unit) {
    const exam = EXAMS[unit.examIndex ?? 0];
    const beat = currentBeat(unit);
    const note = beat.junk ? `洗入${beat.junk}张杂念，自身闪避1、力量2` : beat.note;
    const intent = forecast(unit, beat, `${exam.name}，${note}` + (unit.examCounter ? `（反制招式「${unit.examCounter}」）` : ''));
    return { ...intent, fx: ['mind', 'body', 'one'][unit.examIndex ?? 0] };
  },
});
