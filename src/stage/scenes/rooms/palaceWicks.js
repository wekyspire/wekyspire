// 一桌烛火共用一笔。先压低迎风那一排，风过后再从左至右依次窜起。
// 全部坐标都在高台内，无需给每根蜡烛添灯、透明片或独立动画。
import { DynamicDrawUsage } from 'three';
import { inkStrokes } from '../../fx/inkGeometry.js';

export function candlelight(parent, points) {
  const pen = inkStrokes();
  for (let i = 0; i < points.length; i++) {
    pen.stroke([[0, -0.7], [0, 0.52], [0, 2.6]], 2.8, 0x704126, 1);
    pen.stroke([[0, -0.03], [0, 0.48], [0, 1.76]], 0.75, 0xff9335, 1);
    pen.stroke([[0, 0.19], [0, 0.54], [0, 1.19]], 0.42, 0xfff4c6, 1);
  }
  const mesh = pen.mesh({ glow: true });
  mesh.name = 'palace:wicks';
  mesh.frustumCulled = false;
  parent.add(mesh);
  const pos = mesh.geometry.attributes.position.setUsage(DynamicDrawUsage);
  const rest = pos.array.slice();
  const size = pos.count / points.length;
  function flicker(t, wind, shock, late = 0, gust = Infinity) {
    for (let i = 0; i < points.length; i++) {
      const { x, y, z } = points[i];
      const a = t * 9.1 + x * 0.68 + y;
      const dip = Math.min(1, Math.abs(wind) + shock);
      // 风从外向中心扫过。守钟人的外圈烛阶变暗，主教席上剩下的火向酒杯偏。
      const dt = gust - (13 - Math.abs(x)) * 0.046;
      const draft = dt > 0 && dt < 0.64 ? Math.sin(dt / 0.64 * Math.PI) : 0;
      const bend = wind * 0.67 + Math.sin(a) * (0.081 + dip * 0.18) - Math.sign(x) * (draft * 0.62 + late * 0.15);
      const wave = Math.max(0, Math.cos(0.86 * t - x * 0.125)) ** 13;
      const h = (1.08 - 0.66 * dip + 0.38 * wave) * (1 + Math.sin(a * 1.52) * 0.16 + Math.cos(a) * 0.09)
        * (1 - 0.71 * draft) * (1 - (Math.abs(x) > 11 ? 0.91 : 0.18) * late);
      for (let j = i * size; j < (i + 1) * size; j++) {
        const v = rest[j * 3 + 1];
        pos.setXYZ(j, x + rest[j * 3] * h + bend * v * v, y + v * h, z + 0.24);
      }
    }
    pos.needsUpdate = true;
  }
  flicker(0, 0, 0);
  return flicker;
}
