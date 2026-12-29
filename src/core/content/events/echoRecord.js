import { encounter, result, samples } from './encounters.js';
import { gainCard, spendMoney, gainMoney } from '../../run/runEffects.js';

const echoes = run => samples(run, (card, def) => !def.unique && !def.keywords?.includes('exhaust'));
encounter(3, {
  id: 'echoRecord', name: '留声机',
  requires: run => echoes(run).length > 0,
  pages: [{ speaker: '旁白', text: '留声机吐出一张纸带。你把剑拔出一寸，纸带上多了道短杠。再拔一寸，又多一道。' }],
  prompt: '把一张牌送进纸槽，可以照样再印一张。检票孔不会印过去。',
  choices: run => [
    ...echoes(run).map(({ id, label }) => ({ id, label, hint: '花 25 金币，获得同阶副本', disabled: run.player.money < 25 })),
    { id: 'sing', label: '把你的歌声留下', hint: '获得 20 金币' },
  ],
  resolve(run, choice, ctx) {
    const source = '留声机';
    if (choice === 'sing') {
      gainMoney(ctx, 20, { source });
      return result('才唱到第二句，喇叭里便传来一阵投币声。纸槽合上了。');
    }
    const { card, label } = echoes(run).find(c => c.id === choice);
    spendMoney(ctx, 25, { source });
    gainCard(ctx, card.defId, { source });
    return result('两张' + label + '粘在一起。你捏住一角，小心地把它们揭开。');
  },
});
