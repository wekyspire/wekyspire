// 战斗几何定义（STAGE_DESIGN §2）：战线轴 + 槽位表 + 战区留白带。配方层全部房间共用
// 这一份（PCG 只换皮相，站位/战线不动）；消费方 = rooms/index.js（随场景定义下发）
// 与 rooms/composeRoom.js（摆放红线）。
// battleLine：战线轴——槽位参数 t∈[0,1] 沿线 lerp 位置/z（单位缩放恒为 1）。
// **前-后占位为主**：轴沿纵深（z）走，友军前排近镜头偏左、
// 敌人后排远镜头偏右；x 向只保留少量斜漂（战场不死板、双方不成正对的平行线）。
// 小 FOV 透视下 z 差产生真实纵深，不做近大远小的风格化夸张。
// 单位脚底锚定水平地板（y=FLOOR_Y），lane 为地面内横排偏移（轴法向≈屏幕横向，单位=格）。

import { FLOOR_Y } from './rooms/walls.js';

export const DUNGEON = {
  battleLine: {
    near: { x: -32, y: FLOOR_Y, z: 15 },  // 友军排锚点：近镜头、偏左（z 不宜更近——下半身会被手牌扇遮）
    far: { x: 24, y: FLOOR_Y, z: -60 },   // 敌军排锚点：远镜头、偏右
    laneGap: 30, // 横排轴格宽（世界单位）：轴沿 z 后 lane≈屏幕横向（斜向微升），排内间隔
  },
  slots: {
    player: { t: 0.0, lane: 0 },
    allies: [
      { t: 0.0, lane: 0.75 }, // 瑞米：主角朝敌一侧（屏幕右）同排，并列而非身后（lane+ 会被主角挡住）
      { t: 0.0, lane: 0.8 },
    ],
    // 敌排固定槽位表（5 槽 = DEFAULT_MAX_ENEMIES，条数须与之一致；召唤上限由 core 守卫）：
    // 每槽位置定死（lane 间隔 0.5），数量增减不重排，
    // 战斗中每个敌人的站位从入场到阵亡不变。t 错落保留纵深抖动。
    // 保留最右槽的安全边距，往战场中线展开，让满编时相邻守势条也留出一段间隙。
    enemies: [
      { t: 0.93, lane: -1.4 },
      { t: 0.95, lane: -0.9 },
      { t: 0.93, lane: -0.4 },
      { t: 0.95, lane: 0.1 },
      { t: 0.96, lane: 0.6 },
    ],
  },
  // 战区留白带（PCG keepout 专用，**与站位解耦**）：比站位带宽——单位只占带内一段，
  // 但战斗区（血泊/粒子/卡牌飞行路径）要整条空出来。站位变了这里不动：耦合时改站位
  // 会连带重排 PCG 道具，boss 房间两件落地道具被挤到相叠。
  keepoutSlots: {
    player: { t: 0.0, lane: 0 },
    allies: [
      { t: 0.0, lane: 0.75 },
      { t: 0.0, lane: 0.8 },
    ],
    enemies: [
      { t: 0.92, lane: -1.4 },
      { t: 0.94, lane: -0.1 },
      { t: 0.92, lane: 1.2 },
      { t: 0.96, lane: 2.2 },
    ],
  },
};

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
