// 固定神话层。按种子、楼层和持有物重建供品，重绘和读档都不推进主随机流。
import { registerEvent } from '../../events/registry.js';
import { relicPool } from '../../relics/draft.js';
import { getSkillDefinition } from '../../skills/registry.js';
import { createRng } from '../../state/rng.js';
import { deriveBattleSeed } from '../../run/towerLayout.js';
import { gainRelic, healPlayer, upgradeCard } from '../../run/runEffects.js';
import { mythTargets } from '../../run/promotion.js';

function offerings(run) {
  if (run.storyMode) return [];
  const rng = createRng(deriveBattleSeed(run.seed, run.floor) ^ 0x44728);
  const relics = rng.shuffle(relicPool(run, { sources: ['myth'] }));
  const upgrades = run.player.deck.flatMap((rt, index) => {
    const def = getSkillDefinition(rt.defId);
    return mythTargets(def).map(id => ({
      id: `forge-${index}-${id}`, label: `重铸「${def.name}」`,
      hint: `由 A 阶晋升为 S 阶「${getSkillDefinition(id).name}」`,
      uniqueID: rt.uniqueID, target: id,
    }));
  });
  // 同名牌只展示一项，避免三张相同的拳挤掉其它晋升方向。
  const options = [];
  for (const item of rng.shuffle(upgrades)) {
    if (!options.some(x => x.target === item.target)) options.push(item);
    if (options.length === 2) break;
  }
  for (const relic of relics.slice(0, 3 - options.length)) {
    options.push({ id: relic.id, label: relic.name, hint: relic.description.replaceAll('/named{破防}', '破防') });
  }
  return options;
}

export function shrineChoices(run) {
  return [
    ...offerings(run).map(({ id, label, hint }) => ({ id, label, hint })),
    { id: 'leave', label: '放下断剑', hint: run.storyMode ? '' : '恢复20点生命' },
  ];
}

export function takeOffering(run, choiceId, ctx) {
  const source = '断剑神龛';
  if (choiceId === 'leave') {
    if (!run.storyMode) healPlayer(ctx, 20, { source });
    return { pages: [{ speaker: '旁白', text: '你合拢石掌。剑上的凉意一直流到手腕。' }] };
  }
  const pick = offerings(run).find(x => x.id === choiceId);
  if (!pick) throw new Error('神龛中没有这件供品');
  if (pick.target) upgradeCard(ctx, pick.uniqueID, pick.target, { source, myth: true });
  else gainRelic(ctx, pick.id, { source });
  return { pages: [{ speaker: '旁白', text: pick.target
    ? `剑身合拢了一瞬。你领悟了「${getSkillDefinition(pick.target).name}」。`
    : `石掌轻轻一振。「${pick.label}」落入手中，无需装备便能生效。` }] };
}

registerEvent({
  id: 'myth',
  name: '断剑神龛',
  art: 'myth',
  fixed: true,
  pages: run => [{ speaker: '旁白', text: run.storyMode ? '石掌托着一截断剑。剑身早已冰凉。'
    : '断剑浮在石掌之间。你弯腰拾起一块碎片，掌心随之浮现几条细小的刻痕。只能沿着其中一条刻下去。' }],
  choices: shrineChoices,
  resolve: takeOffering,
});
