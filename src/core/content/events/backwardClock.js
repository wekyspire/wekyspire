import { encounter, result } from './encounters.js';
import { relicPool } from '../../relics/draft.js';
import { gainRelic, spendMoney, gainMoney, healPlayer } from '../../run/runEffects.js';

encounter(3, {
  id: 'backwardClock', name: '还差一秒',
  pages: [{ speaker: '旁白', text: '钟敲了十二下。楼上有人喊了声“新年好”。\n秒针往回一跳，钟又敲了起来。' }],
  prompt: '钟摆斜靠在墙边。底座上搁着一块怀表，旁边摆了个收钱的小碟。',
  choices: run => [
    { id: 'buy', label: '买下怀表', hint: '花 28 金币，获慢半拍的表。恰好出两张牌，下回合魏启 +1',
      disabled: run.player.money < 28 || !relicPool(run, { sources: ['event'] }).some(r => r.id === 'slowWatch') },
    { id: 'repair', label: '把钟摆装回去', hint: '获得 24 金币' },
    { id: 'wish', label: '大喊新年好', hint: '恢复 16 生命' },
  ],
  resolve(run, choice, ctx) {
    const source = '还差一秒';
    if (choice === 'buy') {
      spendMoney(ctx, 28, { source });
      gainRelic(ctx, 'slowWatch', { source });
      return result('你把怀表贴在耳边。楼上刚喊到“新”，它已经走到下一秒了。');
    }
    if (choice === 'repair') {
      gainMoney(ctx, 24, { source });
      return result('秒针走过十二。楼上有人探出头，往你的头盔里倒了一碟零钱。');
    }
    healPlayer(ctx, 16, { source });
    return result('楼上有人笑了。\n“底下那位，您也还没走啊？”');
  },
});
