import { encounter, result } from './encounters.js';
import { healPlayer, grantManaBonus } from '../../run/runEffects.js';

encounter(2, {
  id: 'rollCall', name: '缺席的那一声',
  pages: [{ speaker: '旁白', text: '一把号角躺在湿漉漉的台阶上。它每吹一声，墙后就有人答到。吹到第三声，墙后静了。' }],
  prompt: '号角把第三声又吹了一遍。',
  choices: () => [
    { id: 'answer', label: '大声答到', hint: '开战前魏启 +2。对阵点名号手与引雷铁卫，获战斗奖励' },
    { id: 'sleep', label: '把头盔扣在号角上', hint: '恢复 14 生命' },
    { id: 'listen', label: '等第三个人来', hint: '下场战斗初始魏启 +1，恢复 5 生命' },
  ],
  resolve(run, choice, ctx) {
    const source = '点名';
    if (choice === 'answer') {
      grantManaBonus(ctx, 2, { source });
      return { ...result('好。现在两人一组，拿迟到的那位练一下。', '点名号手'),
        outcome: { battle: ['lateBugler', 'wireGuard'] } };
    }
    if (choice === 'listen') grantManaBonus(ctx, 1, { source });
    healPlayer(ctx, choice === 'sleep' ? 14 : 5, { source });
    return result(choice === 'sleep' ? '清静了。你坐下来，听了会儿雨。' : '水沟里钻出一只小蜗牛，冲号角伸了伸触角。');
  },
});
