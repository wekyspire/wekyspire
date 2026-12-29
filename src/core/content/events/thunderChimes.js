import { encounter, result } from './encounters.js';
import { relicPool } from '../../relics/draft.js';
import { gainRelic, grantManaBonus, damagePlayer, gainCard } from '../../run/runEffects.js';

encounter(2, {
  id: 'thunderChimes', name: '不响的风铃',
  pages: [{ speaker: '旁白', text: '檐下的铃铛少了铃舌。闪电照亮屋瓦，你听见一声很轻的“叮”。' }],
  prompt: '拴铃的铜线一直拖到脚边。',
  choices: run => [
    { id: 'take', label: '伸手去摘', hint: '失去 8 生命，获引雷铃。每回合首次攻击被护盾吸收时追加 6 穿透伤害',
      disabled: run.player.hp <= 8 || !relicPool(run, { sources: ['event'] }).some(r => r.id === 'lightningBell') },
    { id: 'rain', label: '听听屋瓦上的雨', hint: '获得「骤雨」B。3 伤害 × 4，目标已破防时返还 1 行动力' },
    { id: 'ring', label: '拿剑尖碰一下', hint: '下场战斗初始魏启 +2' },
  ],
  resolve(run, choice, ctx) {
    const source = '不响的风铃';
    if (choice === 'take') {
      damagePlayer(ctx, 8, { source });
      gainRelic(ctx, 'lightningBell', { source });
      return result('你刚把铃摘下来，指头就麻了。过了一会儿才觉出疼。');
    }
    if (choice === 'rain') {
      gainCard(ctx, 'downpourB', { source });
      return result('四片瓦，四个漏水的地方。你拿剑鞘挨个敲了敲。');
    }
    grantManaBonus(ctx, 2, { source });
    return result('剑尖和铜线之间窜出一道蓝火。你手一抖，铃又响了。');
  },
});
