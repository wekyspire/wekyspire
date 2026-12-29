// 角色间近身动作。先求口鼻与受击点在画面里相遇的位置，再沿地面的战线走，保留近大远小。
import { Vector4, MathUtils } from 'three';

export function contactPath(camera, src, unit, nose, target, fallback) {
  const dx = unit.position.x - src.position.x;
  const dz = unit.position.z - src.position.z;
  let ratio = fallback;
  if (camera && src.hasArt && unit.hasArt) {
    const from = src.bodyAnchor(...nose);
    const aim = unit.bodyAnchor(...target).project(camera).x;
    // 齐次空间的 x 和 w 都线性变化。直接插值屏幕坐标会让斜向长扑落在目标背后。
    const clip = v => v.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    const p = clip(new Vector4(from.x, from.y, from.z, 1));
    const d = clip(new Vector4(dx, 0, dz, 0));
    const slope = d.x - aim * d.w;
    if (Math.abs(slope) > 1e-5) ratio = (aim * p.w - p.x) / slope;
  }
  ratio = MathUtils.clamp(ratio, 0.46, 0.95);
  return { x: dx * ratio, z: dz * ratio };
}

// 一帧跨过两个落脚标记，仍分别在各自的落点推开浮雪。
export function pawPrint(deps, src, path, travel, force) {
  const at = src.position.clone();
  at.x += path.x * travel;
  at.z += path.z * travel;
  deps.notify?.('footfall', { at, force });
  deps.particles?.spawn?.(at.x, at.y + 0.37, {
    z: at.z, color: 0xb3c4d4, speed: 9 + force * 3, gravity: -17,
    size: 0.69 + force * 0.21, count: Math.round(force * 13), ttl: 0.39,
  });
}
