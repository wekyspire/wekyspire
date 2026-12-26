// 场景注册表（STAGE_DESIGN §2）：舞台 → 场景定义的映射入口。
// 场景 id 一律形如 'pcg:<配方 id>'，由房型配方层 PCG 房间解析（配方按章节/Boss 选，
// 见 rooms/index.js 的 sceneIdForFloor）；未知 id 抛错。

import { getRoomScene } from './rooms/index.js';

/**
 * @param id 场景 id：'pcg:<配方 id>'（配方表见 rooms/presets.js，如 'pcg:fortress' | 'pcg:boss' | 'pcg:mezzanine'）
 * @param seed PCG 房间种子（run 种子 + 层号派生；同种子恒定同布局）
 * @param roomOverride Boss 房间覆写（敌人 def roomOverride，深合并进配方）——只有 Boss 战斗房传
 */
export function getScene(id, seed, roomOverride = null) {
  if (id.startsWith('pcg:')) return getRoomScene(id.slice(4), seed, roomOverride);
  throw new Error(`scenes: 未知场景 id "${id}"（须为 pcg:<配方 id>）`);
}

/**
 * 槽位 → 世界变换：position = lerp(near, far, t) + lane·laneGap。
 * 敌排 = **固定槽位表**：index 是槽位号（core 分配、投影随行），位置由表定死，
   *   count 不参与——召唤/阵亡不重排既存单位（越界槽号钳到表两端）。
 * 友军/玩家 = 按数量均分（友军现内容只有瑞米一只，均分即单取带中点）。
 * scene 的槽位表字段齐全（t/lane，定义见 dungeon.js 的 DUNGEON.slots）。
 */
export function slotTransform(scene, side, index, count = 1) {
  const { battleLine: bl, slots } = scene;
  const list = side === 'player' ? null : (side === 'ally' ? slots.allies : slots.enemies);
  let t;
  let lane;
  if (!list || !list.length) {
    t = slots.player.t;
    lane = slots.player.lane;
  } else if (side === 'enemy') {
    const s = list[Math.max(0, Math.min(index, list.length - 1))];
    t = s.t;
    lane = s.lane;
  } else {
    const ts = list.map(s => s.t);
    const ls = list.map(s => s.lane);
    const t0 = Math.min(...ts); const t1 = Math.max(...ts);
    const l0 = Math.min(...ls); const l1 = Math.max(...ls);
    const k = count <= 1 ? 0.5 : index / (count - 1);
    t = t0 + (t1 - t0) * k;
    lane = l0 + (l1 - l0) * k;
  }
  const x = bl.near.x + (bl.far.x - bl.near.x) * t;
  const y = bl.near.y + (bl.far.y - bl.near.y) * t; // near.y=far.y=地板高度（脚底锚定）
  const z = bl.near.z + (bl.far.z - bl.near.z) * t;
  // lane 沿横排轴偏移（地面法向 ≈ 屏幕横向；lane+ = 屏幕左）
  return {
    x: x + lane * bl.laneGap,
    y,
    z,
    scale: 1,
  };
}
