// 房型配方层入口：配方 + 种子 → 场景定义（BattleStage / RoomStage 经 scenes/index.js 的
// getScene 消费）。战斗几何（battleLine/slots）取 dungeon.js 的 DUNGEON——PCG 只换皮相，
// 站位/战线不动。

import { DUNGEON } from '../dungeon.js';
import { composeRoom } from './composeRoom.js';
import { getRecipe } from './presets.js';
import { chapterOf } from '../../../core/run/towerLayout.js';
import { isBossFloor } from '../../../core/run/runFlow.js';

/**
 * @param recipeId 配方 id（presets.js 的 RECIPES 键，未知 id 抛错）
 * @param seed 房间种子（run 种子 + 层号派生；同种子恒定同布局）
 * @param roomOverride Boss 房间覆写（敌人 def roomOverride，深合并进配方；见 presets.js）
 * @returns 场景定义 { id, build3D, battleLine, slots, anchors }
 */
export function getRoomScene(recipeId, seed, roomOverride = null) {
  const recipe = getRecipe(recipeId);
  return {
    id: `pcg:${recipeId}`,
    build3D: () => composeRoom(recipeId, seed, roomOverride),
    battleLine: DUNGEON.battleLine,
    slots: DUNGEON.slots,
    // 休息房等配方可声明交互锚点（设施位置/朝向 + UI 安全区）：随场景定义下发，
    // 前端据此把面板元素与场景物件对应起来（战斗房为 undefined）
    anchors: recipe.anchors,
  };
}

/**
 * 楼层 → 场景 id：首章首领保留专属场地与焚化机制。其余首领在本章建筑中迎战，
 * 房间里的演出跟实际层号走，同样适用于营地与商店。
 * 阶段流按**章**取（towerLayout.chapterOf）：章 1 杂乱要塞 → pcg:fortress，
 * 章 2 宫殿 → pcg:palace，章 3 过往遗迹 → pcg:ruins，章 4 大图书馆 → pcg:library。
 * 隔层配方 mezzanine 不在楼层表里，不进本映射——SDK 直接 getRoomScene('mezzanine', seed)。
 * @param floor 1..totalFloors
 */
export function sceneIdForFloor(floor) {
  if (chapterOf(floor) === 0 && isBossFloor(floor)) return 'pcg:boss';
  return ['pcg:fortress', 'pcg:palace', 'pcg:ruins', 'pcg:library'][chapterOf(floor)];
}
