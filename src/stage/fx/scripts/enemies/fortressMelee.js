// 第一章近战：脚下按目标所在槽位推进，臂、颈、腰由同一条时间轴取样。
// 只有没有专属突进的近战敌人才走这里，跳扑、破土和首领自有的行进继续优先。
import { startPose } from '../../../animator/PoseMixer.js';
import { STRIKES, RAKE, RIP } from '../../../animator/strikePoses.js';
import { inkStrokes, showInk } from '../../inkGeometry.js';
import { unitH } from './fxPieces.js';

// 连爪次序只属于本次出手。跳过起手、单拍预览和旧观战数据都允许从第一爪开始。
const claws = new WeakMap();
export function beginRake(unit, hits) {
  claws.set(unit, { next: 0, count: hits || 3 });
}

export const fortressMelee = {
  async approach(ctx, deps, { src, sx, sz, ux, uz, reach, tier }) {
    const rake = src._defId === 'youngRakshasa';
    const combo = rake && claws.get(src);
    const index = combo ? combo.next++ % combo.count : 0;
    const last = !!combo && index + 1 === combo.count;
    const up = index % 2 === 1;
    const clip = rake ? (up ? RIP : RAKE) : STRIKES[src.bodyType] ?? STRIKES.beast;
    const scale = rake ? (last ? 1.18 : 1) : tier === 'heavy' ? 1.16 : tier === 'rapid' ? 0.78 : 1;
    const stride = rake ? reach * (last ? 1.57 : 1.25) : reach;
    ctx.onKill(() => { src.position.x = sx; src.position.z = sz; });
    const action = startPose(ctx, src, clip, {
      direction: ux, blendMs: 0,
      onFrame(_, { travel }) {
        src.position.x = sx + ux * stride * travel;
        src.position.z = sz + uz * stride * travel;
      },
    });
    await action?.to(ctx, 'contact', clip.marks.contact * scale);
    return { action, up, last, scale };
  },

  recover(ctx, deps, { lunge }) {
    const { action, scale } = lunge;
    if (action) {
      const end = action.clip.duration;
      return action.to(ctx, end, (end - action.ms) * scale);
    }
  },
};

// 三根爪尖的间距在离身时变宽，中趾最长。投影到受击者胸前，斜切和回挑各自成一笔。
// 挡住时爪痕仍落在盾上，闪身让过时擦过原先站位。
export function rakeHit(ctx, deps, { unit, lunge, fromX }) {
  const ink = inkStrokes();
  const d = fromX > unit.position.x ? -1 : 1;
  const v = lunge?.up ? 1 : -1;
  const h = unitH(unit) * (lunge?.last ? 0.98 : 0.79);
  for (const i of [-1, 0, 1]) {
    const points = [];
    for (let j = 0; j <= 10; j++) {
      const t = j / 10;
      const u = (t - 0.5) * (i === 0 ? 1 : 0.78);
      const offset = i * (0.056 + 0.045 * t) - 0.33 * u * u;
      points.push([d * (0.62 * u - offset), v * (0.54 * u + offset)]);
    }
    ink.stroke(points, 0.086, 0xbf251a, 1);
    ink.stroke(points, 0.036, 0xff9558, 1);
    ink.stroke(points, 0.012, 0xffead1, 1);
  }
  const mesh = ink.mesh({ glow: true, depthTest: false, order: 32 });
  const { x, y, z } = unit.position;
  const center = { x, y: y + 0.5 * unitH(unit), z };
  if (deps.renderCamera) mesh.quaternion.copy(deps.renderCamera.quaternion);
  return showInk(ctx, deps.scene, mesh, lunge?.last ? 215 : 162, p => {
    const progress = 1 - (1 - Math.min(p / 0.4, 1)) ** 2;
    const lead = (progress - 1) * 0.21 + p * 0.05;
    mesh.scale.setScalar(h * (0.53 + 0.47 * progress));
    mesh.position.set(center.x + h * d * lead, center.y + h * (0.07 + v * lead), center.z);
    mesh.material.opacity = Math.min(1, (1 - p) * 1.45);
  });
}
