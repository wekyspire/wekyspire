import { encounter, result, samples } from './encounters.js';
import { gainCard, spendMoney, gainMoney } from '../../run/runEffects.js';

const echoes = run => samples(run, (card, def) => !def.unique && !def.keywords?.includes('exhaust'));
encounter(3, {
  id: 'echoRecord', name: '留声机',
  requires: run => echoes(run).length > 0,
  pages: [{ speaker: '旁白', text: '你咳了一声。喇叭也咳了一声。你拔剑出鞘，它把剑出鞘的声音吐在一张纸上。' }],
  prompt: '投 25 金币，照着原样再录一张牌。检票孔不会印过去。',
  choices: run => [
    ...echoes(run).map(({ id, label }) => ({ id, label, hint: '获得同阶副本', disabled: run.player.money < 25 })),
    { id: 'sing', label: '把你的歌声留下', hint: '获得 20 金币' },
  ],
  resolve(run, choice, ctx) {
    const source = '留声机';
    if (choice === 'sing') {
      gainMoney(ctx, 20, { source });
      return result('你才唱了两句，机器就急着把报酬付清了。');
    }
    const { card, label } = echoes(run).find(c => c.id === choice);
    spendMoney(ctx, 25, { source });
    gainCard(ctx, card.defId, { source });
    return result('“' + label + '。”机器顿了顿。“' + label + '。”');
  },
});
