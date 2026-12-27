// 所有房间共用的战线红线。首领前爪的净空和普通槽位在规划、地形与落件间共享。
import { DUNGEON } from '../dungeon.js';

// ---- 战场 keepout：由 battleLine + **战区留白带**（keepoutSlots）派生 ----
// 通用场景沿用原有留白带。第一章额外压平实际敌排，防止两个留白块之间的地砖顶出脚面。

function slotPos(slot) {
  const bl = DUNGEON.battleLine;
  const x = bl.near.x + (bl.far.x - bl.near.x) * slot.t;
  const z = bl.near.z + (bl.far.z - bl.near.z) * slot.t;
  return { x: x + slot.lane * bl.laneGap, z };
}

export function buildKeepout(hall = null) {
  const band = DUNGEON.keepoutSlots;
  const hard = [];
  const soft = [];
  const push = (slot, half, list) => {
    const p = slotPos(slot);
    list.push({ x0: p.x - half, x1: p.x + half, z0: p.z - half, z1: p.z + half });
  };
  push(band.player, 11, hard);
  push(band.player, 8, soft);
  for (const s of band.allies) { push(s, 9, hard); push(s, 7, soft); }
  for (const s of band.enemies) { push(s, 10, hard); push(s, 8, soft); }
  // 战线走廊：near→far 三段 AABB（半宽 14，盖卡牌飞行路径）
  const bl = DUNGEON.battleLine;
  for (const t of [0.15, 0.5, 0.85]) {
    const cx = bl.near.x + (bl.far.x - bl.near.x) * t;
    const cz = bl.near.z + (bl.far.z - bl.near.z) * t;
    hard.push({ x0: cx - 14, x1: cx + 14, z0: cz - 14, z1: cz + 14 });
  }
  if (hall) {
    const row = DUNGEON.slots.enemies.map(slotPos);
    const xs = row.map(s => s.x), zs = row.map(s => s.z);
    hard.push({ x0: Math.min(...xs) - 8, x1: Math.max(...xs) + 8,
      z0: Math.min(...zs) - 9, z1: Math.max(...zs) + 12 });
  }
  const apron = hall?.apron;
  if (apron) {
    const { x0, x1, z0, z1 } = apron;
    hard.push(apron);
    soft.push({ x0: x0 - 7, x1: x1 + 7, z0: z0 - 7, z1: z1 + 7 });
  }
  return { hard, soft };
}

export const rectsIntersect = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
