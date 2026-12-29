import { registerEvent } from '../../events/registry.js';
import { hasFlag } from '../../run/runEffects.js';

registerEvent({
  id: 'cloudGate', name: '云上的门', art: 'cloudGate', fixed: true,
  pages: [{ speaker: '门楣上的字', text: '恭喜通关。' },
    { speaker: '旁白', text: '这四个字刻得很深。“另有十三层”是后来拿小刀划在底下的。' }],
  prompt: '前三章已经通关。门后还有四场首领战，战败会失去本次胜利。',
  choices: () => [
    { id: 'climb', label: '推开门', hint: '先领神龛奖励，再挑战第四章' },
    { id: 'finish', label: '在这里收剑', hint: '以胜利结算，结束本局', endsRun: true },
  ],
  resolve(run, choice) {
    if (choice === 'climb') return { pages: [], outcome: { event: 'myth' } };
    return {
      pages: [{ speaker: '旁白', text: hasFlag(run, 'cloudLetter')
        ? '临走前，你在信背上写了“我这儿放晴了”，折了架纸飞机。它一头扎进云里。'
        : '你在门槛上坐下，解开护膝的绑带。腿上勒出了两道深印。' }],
      outcome: { victory: true },
    };
  },
});
