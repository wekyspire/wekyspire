// 要塞地面。直接取铺地器产出的整砖顶面，保留错缝、缺砖和台阶。
// 风把雪粉推向上风口的砖沿。四个可覆盖的落点共用一个绘制批次，不为每次命中造材质。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  uniform, uv, positionLocal, float, vec2, vec3, max, min, abs, length, mix,
  smoothstep, mx_noise_float, oneMinus, exp,
} from 'three/tsl';

const fade = (a, b, t) => oneMinus(smoothstep(a, b, t));

export function frostFloor(plan) {
  const xyz = [], edge = [], indices = [];
  function tile(x, z, w, d, height) {
    if (height < -2 || x < -88 || x > 64 || z > 34) return;
    const i = xyz.length / 3;
    const l = x - w / 2, r = x + w / 2, a = z - d / 2, b = z + d / 2, y = height + 0.064;
    xyz.push(l, y, a, l, y, b, r, y, b, r, y, a);
    edge.push(0, 0, 0, d, w, d, w, 0);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  const gusts = Array.from({ length: 4 }, () => uniform(new THREE.Vector4(0, 0, 10, 1)));
  const time = uniform(0);
  const wind = plan.wind;
  function mount(parent, gate) {
    if (!indices.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(edge, 2));
    geo.setIndex(indices);
    xyz.length = edge.length = indices.length = 0;

    const p = positionLocal.xz;
    const phase = plan.towerFloor * 1.23;
    const lee = min(uv().x, uv().y.mul(1.83));
    const bank = mx_noise_float(vec3(p.mul(vec2(0.047, 0.102)), phase));
    const grain = mx_noise_float(vec3(p.mul(vec2(0.42, 0.94)), phase));
    const dust = bank.mul(0.69).add(grain.mul(0.37));
    const ridge = fade(0.01, 1.13, lee.add(dust)).mul(smoothstep(-0.12, 0.42, grain.sub(bank.mul(0.49))));
    const room = fade(0, 35, p.y).mul(fade(38, 65, p.x));
    const light = fade(-62, 20, p.x).mul(0.65).add(0.24);
    const coat = smoothstep(0.08, 0.51, dust).mul(0.135).add(ridge.mul(0.195));
    const wisp = mx_noise_float(vec3(p.x.mul(0.071).sub(time.mul(0.47 * wind)), p.y.mul(0.31), time.mul(0.15)));
    const eddy = smoothstep(0.27, 0.78, wisp.add(grain.mul(0.24))).mul(0.083 * wind);

    // z 记触发时刻距今的秒数，w 正负区分推开与消融。波前只扫过一次，残留薄印随后回填。
    let wipe = float(0), front = float(0), wet = float(0);
    for (const g of gusts) {
      const dist = length(p.sub(g.xy).mul(vec2(1, 1.31))).div(abs(g.w)).add(dust.mul(0.23));
      const hot = fade(-1, 0, g.w);
      const t = min(1, g.z.mul(1.56));
      const radius = t.mul(float(2).sub(t));
      const d = dist.sub(radius);
      const cleared = fade(-0.41, 0.13, d).mul(fade(0.4, 4.5, g.z));
      wipe = max(wipe, cleared);
      wet = max(wet, cleared.mul(hot));
      const band = exp(abs(d).mul(-9.8)).mul(fade(0.16, 0.69, g.z)).mul(oneMinus(hot));
      front = max(front, band);
    }
    const powder = coat.add(eddy).mul(light).mul(oneMinus(wipe));
    const swirl = front.mul(smoothstep(-0.27, 0.48, dust.add(wisp.mul(0.35)))).mul(0.49);
    const mat = new MeshBasicNodeMaterial({ transparent: true, fog: false, depthWrite: false });
    const base = mix(vec3(0.32, 0.399, 0.49), vec3(0.008, 0.013, 0.019), wet);
    const amount = powder.add(swirl).add(wet.mul(0.38)).mul(room);
    const lightPool = gate?.project(p);
    if (lightPool) {
      const { color, strength } = lightPool;
      mat.opacityNode = amount.add(strength);
      mat.colorNode = base.mul(amount).add(color.mul(strength)).div(max(0.001, mat.opacityNode));
    } else {
      mat.colorNode = base;
      mat.opacityNode = amount;
    }
    const surface = new THREE.Mesh(geo, mat);
    surface.name = 'fortress:frost';
    surface.renderOrder = -2;
    surface.raycast = () => {};
    parent.add(surface);
  }

  function sweep(at, radius, hot = false) {
    if (!Number.isFinite(at?.x) || !Number.isFinite(at?.z) || !Number.isFinite(radius)) return;
    let oldest = gusts[0].value;
    for (const { value } of gusts) {
      if (value.z < 0.15 && Math.hypot(value.x - at.x, value.y - at.z) < 3) {
        if (Math.abs(value.w) >= radius || value.w < 0) return;
        oldest = value;
        break;
      }
      if (value.z > oldest.z) oldest = value;
    }
    oldest.set(at.x, at.z, 0, (hot ? -1 : 1) * Math.max(2, Math.min(33, radius)));
  }

  function update(dt) {
    time.value += dt;
    for (const { value } of gusts) if (value.z < 5) value.z += dt;
  }
  return { tile, mount, sweep, update };
}
