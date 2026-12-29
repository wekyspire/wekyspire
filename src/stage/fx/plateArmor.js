// 穿山甲王的背甲。沿手绘明暗交界取鳞缘，不再用重复的几何纹样覆盖原画。
import { Fn, uniform, uv, vec2, vec3, vec4, sin, mix, clamp, smoothstep, oneMinus, dot } from 'three/tsl';
import { makeShellPiece } from './bossStateFx.js';

function buildPlateColor(t, u) {
  return Fn(() => {
    const p = uv();
    const ink = t.sample(p).toVar();
    const behind = t.sample(p.add(u.uTexel.mul(vec2(4, -3)))).toVar();
    const luma = vec3(0.25, 0.63, 0.12);
    const edge = dot(ink.rgb.sub(behind.rgb), luma).toVar();
    const scale = smoothstep(0.012, 0.085, edge);
    const seam = smoothstep(0.015, 0.075, edge.negate());
    // 上背吃冷光，面部、足部与尾尖留出原色。相邻采样也要落在剪影内。
    const mask = smoothstep(0.22, 0.5, p.y)
      .mul(smoothstep(0.12, 0.25, p.x)).mul(oneMinus(smoothstep(0.76, 0.93, p.x)))
      .mul(ink.a).mul(behind.a).mul(u.uHasBody).mul(u.uLevel).toVar();
    const cool = oneMinus(smoothstep(0.04, 0.68, u.uShatter));
    const glint = clamp(u.uPulse.mul(0.44).add(0.22), 0, 1);
    const armor = scale.mul(glint).mul(cool).toVar();
    // 破壳的碎片由转段剧本发射，此处只让暗缝透出余热。
    const breath = sin(u.uTime.mul(2.2).add(p.y.mul(7))).mul(0.14).add(0.86);
    const heat = seam.mul(u.uHeat).mul(breath).mul(0.58).toVar();
    const color = mix(vec3(0.38, 0.41, 0.44), vec3(0.91, 0.27, 0.065), smoothstep(0.01, 0.18, heat));
    return vec4(color, mask.mul(armor.add(heat)));
  })();
}

export function makePlateArmor(layer) {
  let shattering = false;
  const h = makeShellPiece(layer, {
    name: 'plateArmor',
    z: 0.82,
    makeUniforms: (u) => {
      u.uHeat = uniform(0);
      u.uPulse = uniform(0);
      u.uShatter = uniform(0);
    },
    buildColor: buildPlateColor,
    onTick: (dt, hh) => {
      if (hh.u.uPulse.value > 0) hh.u.uPulse.value = Math.max(0, hh.u.uPulse.value - dt * 4.0);
      if (!shattering) return;
      hh.u.uShatter.value += dt / 0.85;
      // 崩落后停在终态：板形已消失（plateFade→0），热缝仍由 uHeat 常驻驱动。
      // 这里不能 setLevel(0)——group 会被隐掉，直到下一次 sync 才被导演救回，
      // 热缝会在整个玩家回合里凭空消失（只留一团灰鳞）。
      if (hh.u.uShatter.value > 1.25) hh.u.uShatter.value = 1.25;
    },
  });
  /** 蓄势热缝强度（momentum 层数归一后由 director 直推）。 */
  h.setHeat = (k) => { h.u.uHeat.value = Math.max(0, Math.min(1, k)); };
  /** 受击震颤（打铁一拍）。 */
  h.clank = () => { h.u.uPulse.value = 1; };
  /** 恼怒净化：板甲崩落（一次性）。 */
  h.shatter = () => { shattering = true; };
  return h;
}
