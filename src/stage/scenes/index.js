// 场景注册表（STAGE_DESIGN §2）：舞台 → 场景定义的映射入口。
// 场景 id 一律形如 'pcg:<配方 id>'，由房型配方层 PCG 房间解析（配方按章节/Boss 选，
// 见 rooms/index.js 的 sceneIdForFloor）；未知 id 抛错。

import { getRoomScene } from './rooms/index.js';

/**
 * @param id 场景 id：'pcg:<配方 id>'（配方表见 rooms/presets.js，如 'pcg:fortress' | 'pcg:boss' | 'pcg:mezzanine'）
 * @param seed PCG 房间种子（run 种子 + 层号派生；同种子恒定同布局）
 * @param roomOverride 战斗现场的塔种子、楼层、阵容及首领房专属配方覆写
 */
export function getScene(id, seed, roomOverride = null) {
  if (id.startsWith('pcg:')) return getRoomScene(id.slice(4), seed, roomOverride);
  throw new Error(`scenes: 未知场景 id "${id}"（须为 pcg:<配方 id>）`);
}

export { slotTransform } from './dungeon.js';
