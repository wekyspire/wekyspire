// 两份值班表分别来自南孚宫和庄园。确认使只会回答是非，塔楼程序只会照本宣科。
import { getEnemyDefinition } from '../../enemies/registry.js';
import { UnitSpawnInstruction } from '../../instructions/units.js';
import { shift, strike, guard, others, played, effect, shield } from './actionPlan.js';

const test = '这一回合打满三张牌了吗？答对的一位出手，另一位给它加盾。';
function oracle(id, name, hp, yes) {
  const other = yes ? 'oracleNo' : 'oracleYes';
  shift({
    id, name, hp, difficulty: { base: 6, floorMin: 22, floorMax: 22 },
    read(u, bs) {
      const twin = others(u, bs).find(e => e.defId === other);
      if (!twin) {
        const hard = u.actionIndex % 2 === 1;
        return strike(u, hard ? 19 : 6, '另一端没了回音。独自交替使出三连击与重击。', 'severed',
          { hits: hard ? 1 : 3, kind: hard ? 'heavy' : 'attack' });
      }
      const answer = played(bs) >= 3;
      if (answer !== yes) return guard(9, test + '护住' + twin.name + '。', 'twinWard', [twin]);
      if (yes) return strike(u, 7, test + '答「是」，落下三道白雷。', 'yes', { hits: 3 });
      return strike(u, 15, test + '答「否」，附加虚弱 1。', 'no',
        { extra: 'debuff', after: ctx => effect(ctx, ctx.player, 'weaken', 1) });
    },
  });
}
oracle('oracleYes', '确认使·是', 108, true);
oracle('oracleNo', '确认使·否', 116, false);

// 原岗在开场就坏了。换班与倒地走正常节拍，换人前后一刻也不让战场判空。
shift({
  id: 'lastSentinel', name: '百年不动的门神', hp: 238,
  difficulty: { base: 14, floorMin: 33, floorMax: 33 },
  onBattleStart({ kernel }, unit) {
    kernel.submitInstruction(new UnitSpawnInstruction({
      unit: getEnemyDefinition('understudy').createUnit(), replaces: unit,
    }));
  },
  // 若召唤被否决，老守关者仍有自己的轮次。
  read: u => strike(u, 16, '门轴转动。', 'stoneGate', { kind: 'heavy' }),
});

shift({
  id: 'understudy', name: '塔楼程序（代班）', hp: 238,
  read(u, bs) {
    // 两句一样的台词会让它看串行。空白拍只消耗本次动作，给留对子一个用途。
    const lines = bs.history.turn.playedCards;
    const misread = lines.length >= 2 && lines.at(-1) === lines.at(-2);
    const cue = '本回合最后两张打出的牌相同时，代班者会念错行，跳过这招。';
    if (misread) return {
      intent: { kinds: ['idle'], note: '“下面一句我刚才是不是念过了？”\n' + cue, fx: 'lostLine' },
      perform() {},
    };
    switch (u.actionIndex % 3) {
      case 0: return strike(u, 17, '“门轴转动。”\n' + cue, 'readLine', { kind: 'heavy' });
      case 1: return {
        intent: { kinds: ['defend', 'buff'], shield: 18, note: '“在这里作威武状。”自身获得 3 力量。\n' + cue, fx: 'prompt' },
        perform(ctx) {
          shield(ctx, u, 18);
          effect(ctx, u, 'strength', 3);
        },
      };
      default: return strike(u, 7, '“咚。咚。括号，第三声比前两声响，括号。”\n' + cue,
        'curtain', { hits: 3 });
    }
  },
});
