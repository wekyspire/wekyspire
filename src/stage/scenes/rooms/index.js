// 房型配方层入口：配方 + 种子 → 场景定义（与 dungeon.js 的 DUNGEON 同构，
// BattleStage 经 scenes/index.js 的 getScene 直接消费）。战斗几何（battleLine/slots）
// 复用 dungeon.js 数据源——PCG 只换皮相，站位/战线不动。

import { DUNGEON } from '../dungeon.js';
import { composeRoom } from './composeRoom.js';
import { RECIPES } from './presets.js';
import { chapterOf } from '../../../core/run/towerLayout.js';
import { isBossFloor } from '../../../core/run/runFlow.js';

/**
 * @param recipeId 配方 id（presets.js：ch1 / ch3 / boss）
 * @param seed 房间种子（run 种子 + 层号派生；同种子恒定同布局）
 * @param roomOverride Boss 房间覆写（敌人 def roomOverride，深合并进配方；见 presets.js）
 * @returns 场景定义 { id, build3D, battleLine, slots }
 */
export function getRoomScene(recipeId, seed = 'dev', roomOverride = null) {
  const recipe = RECIPES[recipeId];
  return {
    id: `pcg:${recipeId}`,
    build3D: () => composeRoom(recipeId, seed, roomOverride),
    battleLine: DUNGEON.battleLine,
    slots: DUNGEON.slots,
    // 休息房等配方可声明交互锚点（设施位置/朝向 + UI 安全区）：随场景定义下发，
    // 前端据此把面板元素与场景物件对应起来（战斗房为 undefined，行为不变）
    anchors: recipe?.anchors,
  };
}

/**
 * 楼层 → 场景 id（P4 接线口）：Boss 层（17/35/53/65）→ pcg:boss；
 * 阶段流按**章**取（towerLayout.chapterOf）：章 1 杂乱要塞 → pcg:fortress，
 * 章 2 宫殿 → pcg:palace，章 3 过往遗迹 → pcg:ruins，章 4 大图书馆 → pcg:library。
 * 隔层（boss4 与研究层之间，不计层数）不进本映射——SDK 直接 getRoomScene('mezzanine', seed)。
 * @param floor 1..totalFloors
 */
export function sceneIdForFloor(floor) {
  if (isBossFloor(floor)) return 'pcg:boss';
  return ['pcg:fortress', 'pcg:palace', 'pcg:ruins', 'pcg:library'][chapterOf(floor)];
}

export { RECIPES };
