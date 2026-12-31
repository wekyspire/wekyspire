// 石地上只借光，不做镜面。沿相机到灯脚的方向取一截倒影，用雨纹和石纹把光打碎。
// 使用铺地器提供的砖面，水迹、落脚和受击共用一批。地毯与火盆留干，台阶缺口不架水面。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  uniform, positionLocal, cameraPosition, float, vec2, vec3, abs, length, min, max,
  dot, normalize, smoothstep, mx_noise_float, oneMinus, mix,
} from 'three/tsl';
import { tileSheet } from './tileSheet.js';
import { palaceAisle } from './palaceTraces.js';

const fade = (lo, hi, x) => oneMinus(smoothstep(lo, hi, x));

// 同一次扫过的近邻脚印合并，连打时只覆盖最早的一圈。w 为波及半径，z 为已过秒数。
export function waterRings() {
  const rings = Array.from({ length: 5 }, () => uniform(new THREE.Vector4(0, 0, 2, 1)));
  function sweep(at, reach) {
    if (!Number.isFinite(at?.x) || !Number.isFinite(at?.z) || !Number.isFinite(reach) || !(reach > 0)) return;
    let oldest = rings[0].value;
    for (const { value } of rings) {
      if (value.z < 0.09 && Math.hypot(value.x - at.x, value.y - at.z) < 2.4) {
        value.w = Math.max(value.w, reach);
        return;
      }
      if (value.z > oldest.z) oldest = value;
    }
    oldest.set(at.x, at.z, 0, reach);
  }
  function update(dt) {
    for (const { value } of rings) if (value.z < 2) value.z += dt;
  }
  return { rings, sweep, update };
}

// 光柱随视点转，倒影近光源窄而密，越近镜头越宽、越零碎。
function reflection(p, source, grain, width, span) {
  const origin = vec2(source.x, source.z);
  const d = p.sub(origin);
  const along = normalize(cameraPosition.xz.sub(origin));
  const u = dot(d, along);
  const v = dot(d, vec2(along.y, along.x.negate()));
  const depth = smoothstep(-2, 6, u).mul(fade(span * 0.35, span, u));
  const widthAt = depth.mul(0.67).add(0.51).mul(width);
  const side = abs(v.add(grain.mul(width * 0.43))).div(widthAt);
  return fade(0.02, 1.34, side).mul(depth);
}

export function palaceWater(recipe) {
  const { tile, geometry } = tileSheet();
  const { rings, sweep, update } = waterRings();
  const { palace, layout, lodge } = recipe;
  const lamp = (layout?.shell ?? lodge).lamp;
  const foot = layout?.deck ?? lodge.reflect;
  const cool = palace?.wing === 1 || palace?.structure === 'verdict' || lodge?.shop;
  const aisle = palace?.wing === 2 && palaceAisle(palace, layout);
  function wet(at) {
    if (!Number.isFinite(at?.x) || !Number.isFinite(at?.z)) return false;
    if (aisle) {
      const { cx, cz, sin, cos, width, end } = aisle;
      const x = at.x - cx, z = at.z - cz;
      return Math.abs(x * cos + z * sin) > width || z * cos - x * sin > end;
    }
    return !lodge || lodge.shop || Math.hypot(at.x - foot.x, at.z - foot.z) > 8;
  }
  const levels = uniform(new THREE.Vector4());
  const time = uniform(0);

  function mount(parent) {
    const geo = geometry();
    if (!geo) return;
    const p = positionLocal.xz;
    const seed = recipe.towerFloor * 1.184;
    const damp = mx_noise_float(vec3(p.mul(vec2(0.069, 0.095)), seed));
    const grain = mx_noise_float(vec3(p.mul(vec2(0.31, 0.61)), seed));
    // 浅水面的小横浪。战斗镜头沿对角，值房镜头正对后墙。
    const across = lodge ? p.x : p.x.sub(p.y);
    const into = lodge ? p.y : p.y.add(p.x.mul(0.54));
    const wave = mx_noise_float(vec3(across.mul(lodge ? 0.36 : 0.18), into.mul(lodge ? 1.32 : 1.73).sub(time.mul(0.65)), time.mul(0.37)));
    const water = smoothstep(-0.27, 0.23, damp.add(grain.mul(0.37)));
    const glint = smoothstep(-0.14, 0.66, wave.add(grain.mul(0.29))).mul(0.9).add(0.1);
    const spec = water.mul(0.84).add(0.16).mul(glint);
    const amber = reflection(p, lamp, wave, 5.6, 57).mul(levels.x);
    const pool = reflection(p, foot, wave, lodge ? 6 : 10, lodge ? 39 : 60).mul(levels.y);
    const tint = cool ? vec3(0.38, 0.61, 0.82) : vec3(1, 0.5, 0.18);
    let pools = vec3(1, 0.58, 0.29).mul(amber).add(tint.mul(pool));
    if (lodge?.shop) {
      // 售货机的冷柜光、转轮的红铜光与银行的浅银色各落在自己的机脚下。
      const red = reflection(p, recipe.anchors.slot, wave, 4, 29);
      const bank = reflection(p, recipe.anchors.bank, wave, 3.6, 27);
      pools = pools.add(vec3(0.23, 0.069, 0.023).mul(red)).add(vec3(0.113, 0.135, 0.155).mul(bank));
    }
    const reflected = pools.mul(spec);
    const sky = vec3(0.42, 0.62, 0.87);
    const wash = water.mul(glint.mul(0.72).add(0.28)).mul(levels.z.mul(0.26).add(0.043));
    let mask = fade(14, 35, p.y).mul(fade(44, 65, p.x));
    if (aisle) {
      const { cx, cz, cos, sin, width, end } = aisle;
      const q = p.sub(vec2(cx, cz));
      const carpet = fade(width - 0.25, width, abs(dot(q, vec2(cos, sin))))
        .mul(fade(end - 0.45, end, dot(q, vec2(-sin, cos))));
      mask = mask.mul(oneMinus(carpet));
    } else if (lodge && !lodge.shop) {
      mask = mask.mul(smoothstep(6, 12, length(p.sub(vec2(foot.x, foot.z)))));
    }
    let wake = float(0);
    for (const r of rings) {
      const age = min(1, r.z.mul(1.24));
      const radius = r.w.mul(age.mul(float(2).sub(age)));
      const gap = length(p.sub(r.xy)).sub(radius).add(grain.mul(0.35));
      const rim = fade(0.035, 0.29, abs(gap));
      const echo = fade(0.015, 0.23, abs(gap.add(r.w.mul(0.17)))).mul(0.41);
      wake = max(wake, rim.add(echo).mul(fade(0.02, 0.82, r.z)));
    }
    const edge = wake.mul(water.mul(0.25).add(0.11)).mul(glint.mul(0.52).add(0.48));
    const mat = new MeshBasicNodeMaterial({ transparent: true, fog: false, depthWrite: false,
      blending: THREE.AdditiveBlending });
    mat.colorNode = sky.mul(wash).add(reflected).add(mix(sky, vec3(0.97, 0.84, 0.56), levels.w).mul(edge)).mul(mask);
    const surface = new THREE.Mesh(geo, mat);
    surface.name = 'palace:rain';
    surface.renderOrder = -2;
    surface.raycast = () => {};
    parent.add(surface);
  }
  function advance(dt, flash, glow) {
    time.value += dt;
    levels.value.set(0.17 + 0.018 * Math.sin(time.value * 3.2), 0.18 * glow, flash, cool ? 0.06 : 0.31);
    update(dt);
  }
  return { tile, mount, sweep, wet, update: advance };
}
