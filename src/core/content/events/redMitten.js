import { encounter, result } from './encounters.js';
import { gainCard, healPlayer, setFlag } from '../../run/runEffects.js';

encounter(1, {
  id: 'redMitten', name: '左手', weight: 1.5,
  pages: [{ speaker: '旁白', text: '雪地里有只红手套，在枝头冲你招手。风一停，它就不招了。' }],
  prompt: '手套里缝着一块铁牌，刻着“失物请送到有雨的地方”。',
  choices: () => [
    { id: 'keep', label: '折好揣进怀里', hint: '带去还给失主，恢复 4 生命' },
    { id: 'warm', label: '戴上它，暖暖手', hint: '恢复 12 生命' },
    { id: 'wait', label: '站着等它再招一次', hint: '获得「按兵」' },
  ],
  resolve(run, choice, ctx) {
    if (choice === 'wait') {
      gainCard(ctx, 'gatherForceC', { source: '左手' });
      return result('你耐着性子等了半天。终于，风来了。你也招了招手。');
    }
    if (choice === 'keep') setFlag(ctx, 'keptMitten');
    healPlayer(ctx, choice === 'keep' ? 4 : 12, { source: '左手' });
    return result(choice === 'keep' ? '铁牌还有一点暖意。' : '你把两只手轮流往里伸。最后，给树枝戴了回去。');
  },
});
