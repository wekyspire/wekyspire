import { encounter, result } from './encounters.js';
import { healPlayer, grantManaBonus } from '../../run/runEffects.js';

encounter(2, {
  id: 'rollCall', name: '缺席的那一声',
  pages: [{ speaker: '旁白', text: '墙后在点名。号角响一声，有人答一声到。第三声响过，没人答。' }],
  prompt: '号角从墙洞里探出来，正对着你的耳朵。',
  choices: () => [
    { id: 'answer', label: '喊一声“到”', hint: '开战前魏启 +2。对阵点名号手与引雷铁卫，获战斗奖励' },
    { id: 'sleep', label: '把头盔扣在号角上', hint: '恢复 14 生命' },
    { id: 'listen', label: '听听墙后的动静', hint: '下场战斗初始魏启 +1，恢复 5 生命' },
  ],
  resolve(run, choice, ctx) {
    const source = '点名';
    if (choice === 'answer') {
      grantManaBonus(ctx, 2, { source });
      return { ...result('归队。……等会儿，你穿的谁的盔甲？', '点名号手'),
        outcome: { battle: ['lateBugler', 'wireGuard'] } };
    }
    if (choice === 'listen') grantManaBonus(ctx, 1, { source });
    healPlayer(ctx, choice === 'sleep' ? 14 : 5, { source });
    return result(choice === 'sleep' ? '头盔里嗡嗡响了两下。你靠着墙，睡过了整轮点名。' : '“他调走几年了？”\n“表上还得点。”');
  },
});
