import { encounter, result } from './encounters.js';
import { relicPool } from '../../relics/draft.js';
import { gainRelic, spendMoney, gainMoney, healPlayer } from '../../run/runEffects.js';

encounter(3, {
  id: 'backwardClock', name: '还差一秒',
  pages: [{ speaker: '旁白', text: '大钟走到午夜，往后退一秒，又走到午夜。每过一次十二点，楼上传来一阵稀稀拉拉的新年好。' }],
  prompt: '钟摆掉在地上。有人在背面刻了一笔，后来又刻了好多笔。',
  choices: run => [
    { id: 'buy', label: '买走它怀里的小表', hint: '花 28 金币，获慢半拍的表。恰好出两张牌，下回合魏启 +1',
      disabled: run.player.money < 28 || !relicPool(run, { sources: ['event'] }).some(r => r.id === 'slowWatch') },
    { id: 'repair', label: '把钟摆装回去', hint: '获得 24 金币' },
    { id: 'wish', label: '大喊新年好', hint: '恢复 16 生命' },
  ],
  resolve(run, choice, ctx) {
    const source = '还差一秒';
    if (choice === 'buy') {
      spendMoney(ctx, 28, { source });
      gainRelic(ctx, 'slowWatch', { source });
      return result('小表停了一下，大概是在等你。');
    }
    if (choice === 'repair') {
      gainMoney(ctx, 24, { source });
      return result('秒针终于走了过去。楼上一片欢呼，有人撒了一把零钱下来。');
    }
    healPlayer(ctx, 16, { source });
    return result('“新年好！”\n这回他们喊得特别齐。');
  },
});
