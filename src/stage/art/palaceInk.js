// 南孚宫的手绘立牌。在线性空间保留笔触，暗布借一点蓝灰天光，高亮往纸色收。
// 单次取样，不改原画、不改透明度。战斗中先调底色，再叠毒、燃烧和受击反光。
import { vec3, float, dot, mix, smoothstep, oneMinus } from 'three/tsl';

export function palaceInk(rgb) {
  const tone = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  const pigment = mix(rgb, vec3(tone), 0.21);
  const gain = float(0.68).add(float(1.24).div(tone.mul(28).add(1)));
  const sky = vec3(0.015, 0.021, 0.031).mul(oneMinus(smoothstep(0.015, 0.22, tone)));
  return pigment.mul(gain).add(sky);
}
