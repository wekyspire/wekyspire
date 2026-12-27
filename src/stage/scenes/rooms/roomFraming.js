// 在空场的 16:9 标准机位评估构图。只投影包围盒，不建模、不取屏幕像素。
// 房间生成时的窗口尺寸、摇镜、卡牌选中状态都不会改变同一局的布景。
import { Matrix4 } from 'three';
import { createBaseCamera } from '../../baseCamera.js';
import { DUNGEON, slotTransform } from '../dungeon.js';
import { FLOOR_Y } from './walls.js';

function projection() {
  const camera = createBaseCamera(undefined, 16 / 9);
  camera.updateMatrixWorld();
  return new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
}
const m = projection();

// y、height 均以室内地平为基准。返回左上原点的屏幕比例，允许越出画幅。
export function screenBox({ x, z, y = 0, hx, hz, height }) {
  let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
  for (let i = 0; i < 8; i++) {
    const X = x + (i & 1 ? hx : -hx);
    const Y = FLOOR_Y + y + (i & 2 ? height : 0);
    const Z = z + (i & 4 ? hz : -hz);
    const w = m[3] * X + m[7] * Y + m[11] * Z + m[15];
    const u = 0.5 + 0.5 * (m[0] * X + m[4] * Y + m[8] * Z + m[12]) / w;
    const v = 0.5 - 0.5 * (m[1] * X + m[5] * Y + m[9] * Z + m[13]) / w;
    l = Math.min(l, u); r = Math.max(r, u);
    t = Math.min(t, v); b = Math.max(b, v);
  }
  return { l, r, t, b };
}

export function coveredBy(a, b) {
  const w = Math.min(a.r, b.r) - Math.max(a.l, b.l);
  const h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
  return w > 0 && h > 0 ? w * h / ((a.r - a.l) * (a.b - a.t)) : 0;
}

const bounds = { l: 0.018, r: 0.982, t: 0.012, b: 0.725 };
const controls = [
  { l: 0, t: 0.60, r: 0.205, b: 1 },      // 血环与资源
  { l: 0.86, t: 0.55, r: 1, b: 1 },      // 回合按钮
  { l: 0.44, t: 0, r: 0.56, b: 0.07 },   // 钱袋
  { l: 0.50, t: 0.67, r: 0.61, b: 0.73 }, // 手牌容量
];

export function roomFraming(encounter = [], boss = false, allyCount = 0) {
  // 预留脚下血条、头顶意图以及宽体首领的前爪。物理净空另保留全部召唤位。
  const units = [screenBox({ ...slotTransform(DUNGEON, 'player', 0),
    y: -3, hx: 11.5, hz: 2, height: 33 })];
  for (let i = 0; i < allyCount; ++i) {
    // 同行的立牌和头上的意图分开计算，两侧还可以透出后排陈列。
    const pos = slotTransform(DUNGEON, 'ally', i, allyCount);
    units.push(screenBox({ ...pos, y: -2, hx: 8.2, hz: 1.1, height: 18.4 }),
      screenBox({ ...pos, y: 16.4, hx: 4.8, hz: 0.7, height: 8.2 }));
  }
  for (const enemy of encounter.length ? encounter : [{ slot: 2 }]) {
    units.push(screenBox({ ...slotTransform(DUNGEON, 'enemy', enemy.slot ?? 2),
      y: -4, hx: boss ? 32 : 10.7, hz: 2, height: boss ? 45 : 30 }));
  }
  function visibility(box) {
    let v = coveredBy(box, bounds);
    for (const hud of controls) v -= coveredBy(box, hud);
    for (const unit of units) v -= coveredBy(box, unit);
    return Math.max(0, v);
  }
  return { units, bounds, controls, visibility };
}
