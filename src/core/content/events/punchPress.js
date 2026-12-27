import { encounter, result, samples } from './encounters.js';
import { keywordsOf } from '../../skills/cardModifiers.js';
import { attachCardModifier, gainMoney, spendMoney } from '../../run/runEffects.js';

const candidates = run => samples(run, c => !keywordsOf(c).includes('innate'));
encounter(2, {
  id: 'punchPress', name: '没有车的检票口',
  pages: [{ speaker: '旁白', text: '轨道画在地上，一直穿过了墙。检票钳伸着嘴，等你往里塞点什么。' }],
  prompt: '花 18 金币给一张牌打孔。这张牌每场战斗都会额外进起手。',
  requires: run => candidates(run).length > 0,
  choices: run => [
    ...candidates(run).map(({ id, label }) => ({ id, label, hint: '获得固有', disabled: run.player.money < 18 })),
    { id: 'refund', label: '试着退票', hint: '获得 18 金币' },
  ],
  resolve(run, choice, ctx) {
    const source = '检票口';
    if (choice === 'refund') {
      gainMoney(ctx, 18, { source });
      return result('墙里传来一声叹气。硬币一枚一枚地滚了出来。');
    }
    const { card, label } = candidates(run).find(c => c.id === choice);
    spendMoney(ctx, 18, { source });
    attachCardModifier(ctx, card.uniqueID, 'punched', {}, { source });
    return result('咔哒。' + label + '的角上多了一个圆圆的小月亮。');
  },
});
