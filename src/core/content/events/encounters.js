// 各章的偶遇。按本局已经做过的选择去重，别把下一次重绘当成又来过一次。
import { registerEvent } from '../../events/registry.js';
import { hasFlag, setFlag } from '../../run/runEffects.js';
import { getSkillDefinition } from '../../skills/registry.js';
import { chapterOf, deriveBattleSeed } from '../../run/towerLayout.js';
import { createRng } from '../../state/rng.js';

export function encounter(chapter, def) {
  const key = 'visited:' + def.id;
  registerEvent({
    art: def.id, mode: 'endless', weight: 4, ...def,
    requires: run => chapterOf(run.floor) + 1 === chapter && !hasFlag(run, key) && (def.requires?.(run) ?? true),
    resolve(run, id, ctx) {
      const result = def.resolve(run, id, ctx);
      setFlag(ctx, key);
      return result;
    },
  });
}

// 预览和执行共用卡池。选项 id 用牌组下标生成，独立种子不受随机实例号或 UI 重绘影响。
export function samples(run, accept, count = 2) {
  const rng = createRng(deriveBattleSeed(run.seed, run.floor) ^ 0xBED5);
  const seen = new Set();
  return rng.shuffle(run.player.deck.map((card, index) => {
    const def = getSkillDefinition(card.defId);
    return { card, def, id: 'slot-' + index, label: '「' + def.name + '」' + def.tier };
  })).filter(({ card, def }) => {
    if (seen.has(def.id) || !['A', 'B', 'C'].includes(def.tier) || !accept(card, def)) return false;
    seen.add(def.id);
    return true;
  }).slice(0, count);
}

export const result = (text, speaker = '旁白') => ({ pages: [{ speaker, text }] });
