import { encounter, result, samples } from './encounters.js';
import { keywordsOf } from '../../skills/cardModifiers.js';
import { attachCardModifier, gainMoney, spendMoney } from '../../run/runEffects.js';

const candidates = run => samples(run, c => !keywordsOf(c).includes('innate'));
encounter(2, {
  id: 'punchPress', name: '没有车的检票口',
  pages: [{ speaker: '旁白', text: '地砖上画着两条铁轨，到了墙根，拐了个直角往墙上去了。检票口还开着。' }],
  prompt: '“把票递进来。没票？那您手里拿的什么？”',
  requires: run => candidates(run).length > 0,
  choices: run => [
    ...candidates(run).map(({ id, label }) => ({ id, label, hint: '花 18 金币打孔，获得固有。每场战斗额外加入起手', disabled: run.player.money < 18 })),
    { id: 'refund', label: '试着退票', hint: '获得 18 金币' },
  ],
  resolve(run, choice, ctx) {
    const source = '检票口';
    if (choice === 'refund') {
      gainMoney(ctx, 18, { source });
      return result('“退票请去隔壁。”\n你往旁边挪了一步。同一只手递出 18 枚金币。');
    }
    const { card, label } = candidates(run).find(c => c.id === choice);
    spendMoney(ctx, 18, { source });
    attachCardModifier(ctx, card.uniqueID, 'punched', {}, { source });
    return result('钳子在' + label + '的左上角咬了个孔。纸屑落进你手心里。');
  },
});
