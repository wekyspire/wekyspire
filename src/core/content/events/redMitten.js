import { encounter, result } from './encounters.js';
import { gainCard, healPlayer, setFlag } from '../../run/runEffects.js';

encounter(1, {
  id: 'redMitten', name: '左手', weight: 1.5,
  pages: [{ speaker: '旁白', text: '雪坡上有人朝你招手。你也抬了抬手。\n走近才看清，枯枝上套着一只红手套。' }],
  prompt: '翻开袖口，里头用白线绣着“宫门夜班”。拇指上补了块蓝布。',
  choices: () => [
    { id: 'keep', label: '折好揣进怀里', hint: '恢复 4 生命。上楼时留意失主' },
    { id: 'warm', label: '戴上它，暖暖手', hint: '恢复 12 生命' },
    { id: 'wait', label: '等它再招一回手', hint: '获得「按兵」C。打出时加 4 护盾，下回合行动力 +1' },
  ],
  resolve(run, choice, ctx) {
    if (choice === 'wait') {
      gainCard(ctx, 'gatherForceC', { source: '左手' });
      return result('你站了很久。手套又动的时候，靴面上已经积了一层雪。');
    }
    if (choice === 'keep') setFlag(ctx, 'keptMitten');
    healPlayer(ctx, choice === 'keep' ? 4 : 12, { source: '左手' });
    return result(choice === 'keep' ? '手套贴在胸甲里。先前那道往里灌风的缝总算堵住了。' : '右手伸进去，拇指很别扭。等手暖和了，你把它套回原来的树枝上。');
  },
});
