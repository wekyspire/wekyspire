import { encounter, result } from './encounters.js';
import { relicPool } from '../../relics/draft.js';
import { gainRelic, grantManaBonus, damagePlayer, gainCard } from '../../run/runEffects.js';

encounter(2, {
  id: 'thunderChimes', name: '不响的风铃',
  pages: [{ speaker: '旁白', text: '风把铃铛吹得东倒西歪，一点声音也没有。闪电劈下来，叮。' }],
  prompt: '下次雷响以前，你有一小会儿工夫。',
  choices: run => [
    { id: 'take', label: '伸手去摘', hint: '失去 8 生命，获引雷铃。每回合首次攻击被护盾吸收时追加 6 穿透伤害',
      disabled: run.player.hp <= 8 || !relicPool(run, { sources: ['event'] }).some(r => r.id === 'lightningBell') },
    { id: 'rain', label: '听听屋瓦上的雨', hint: '获得「骤雨」' },
    { id: 'ring', label: '拿剑尖碰一下', hint: '下场战斗初始魏启 +2' },
  ],
  resolve(run, choice, ctx) {
    const source = '不响的风铃';
    if (choice === 'take') {
      damagePlayer(ctx, 8, { source });
      gainRelic(ctx, 'lightningBell', { source });
      return result('叮。你的头盔跟着响了一声。');
    }
    if (choice === 'rain') {
      gainCard(ctx, 'downpourB', { source });
      return result('四滴一组，落下去又弹起来。');
    }
    grantManaBonus(ctx, 2, { source });
    return result('剑尖上开了一朵细小的蓝花。');
  },
});
