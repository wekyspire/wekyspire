import { encounter, result, samples } from './encounters.js';
import { gatedPromotionTargets } from '../../run/promotion.js';
import { getSkillDefinition } from '../../skills/registry.js';
import { damagePlayer, grantManaBonus, upgradeCard } from '../../run/runEffects.js';

function draw(run) {
  const [pick] = samples(run, (_, def) => gatedPromotionTargets(run, def).length > 0, 1);
  if (!pick) return null;
  const [next] = gatedPromotionTargets(run, pick.def);
  return { ...pick, next: getSkillDefinition(next) };
}

encounter(3, {
  id: 'cloudWell', name: '井底有风',
  pages: [{ speaker: '旁白', text: '你朝井里丢了颗石头。石头过了一会儿又飞上来，棱角给磨圆了。' }],
  prompt: '往下看时，井底的你正仰着头。',
  choices(run) {
    const pick = draw(run);
    return [
      ...(pick ? [{ id: 'polish', label: '把' + pick.label + '递下去', disabled: run.player.hp <= 5,
        hint: '失去 5 生命，晋升为「' + pick.next.name + '」' + pick.next.tier }] : []),
      { id: 'shout', label: '喊一声“开船啦”', hint: '迎战末班摆渡人和井下鸣钟，获得精英奖励' },
      { id: 'breathe', label: '趴在井沿吹吹风', hint: '下场战斗初始魏启 +2' },
    ];
  },
  resolve(run, choice, ctx) {
    const source = '井底有风';
    if (choice === 'shout') {
      return { ...result('一声钟响。井口慢慢浮起一只船头。'), outcome: { battle: ['ferryKeeper', 'wellBell'] } };
    }
    if (choice === 'polish') {
      const pick = draw(run);
      damagePlayer(ctx, 5, { source });
      upgradeCard(ctx, pick.card.uniqueID, pick.next.id, { source });
      return result('接牌时，两副铁手套重重地磕了一下。井底的你也在甩手。');
    }
    grantManaBonus(ctx, 2, { source });
    return result('井里没有水，倒有一股薄荷味。');
  },
});
