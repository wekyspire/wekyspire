// 出战和观战共用。只取已经生成的编队，不读下一层、不重掷遭遇，也不把战斗对象交给布景。
import { getEnemyDefinition, hasEnemy } from '../core/enemies/registry.js';
import { ENEMY_INITIAL_SLOTS } from '../core/state/battleState.js';
import { mergeRecipeOverride } from '../stage/scenes/rooms/presets.js';

export function battleRoomOverride(towerFloor, towerSeed, enemies = [], allies = []) {
  const slots = ENEMY_INITIAL_SLOTS[enemies.length - 1];
  let override = null;
  const encounter = enemies.map(({ defId, slot }, i) => {
    if (hasEnemy(defId)) override = mergeRecipeOverride(override, getEnemyDefinition(defId).roomOverride);
    return { defId, slot: slot ?? slots?.[i] ?? i };
  });
  return { ...override, towerFloor, towerSeed, encounter, allyCount: allies.length };
}
