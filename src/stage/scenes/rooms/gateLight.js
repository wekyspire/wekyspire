// 闸后的一点逆光。门缝映在房间原有石板上，交点由光源、实际栅距和闸门当前高度反推。
// 光斑跟着门齿反弹，长尾落在首领前方。无需额外阴影图和动态点光。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { vec3, max, abs, uniform, fract, smoothstep, oneMinus, uv } from 'three/tsl';
import { grateCount } from './fortressGate.js';

const glow = {
  kardas: 0x86baff, mefm1: 0xffb56b, pyro: 0xff6321,
  pangolinKing: 0xf7c382, corruptSource: 0x9aae60,
};
const pulse = (t, at, span) => t < at ? 0 : Math.exp((at - t) / span);
const dim = (a, b, x) => oneMinus(smoothstep(a, b, x));

export function gateLight(parent, shell, id) {
  const { west, east, height, z } = shell;
  const half = (east - west) * 0.5, center = west + half, pitch = (half * 2) / grateCount(half * 2);
  const level = uniform(0.04), drop = uniform(0);
  const rgb = new THREE.Color(glow[id] ?? 0xd8dcff);
  const color = vec3(rgb.r, rgb.g, rgb.b);
  const mat = new MeshBasicNodeMaterial({ transparent: true, fog: false, depthWrite: false });
  const d = uv().sub(0.5).mul(2);
  mat.colorNode = color;
  mat.opacityNode = dim(0.03, 1, d.length()).pow(1.5).mul(level);
  const source = new THREE.Mesh(new THREE.PlaneGeometry(half * 2.57, 27), mat);
  source.name = 'fortress:behindGate';
  source.position.set(center - 3, 8, z - 2.76);
  source.renderOrder = -3;
  source.raycast = () => {};
  parent.add(source);

  function project(p) {
    // 灯在门后，略偏西。沿地面到灯的射线，在闸平面求交。
    const depth = max(0, p.y.sub(z));
    const k = depth.div(depth.add(18));
    const x = p.x.sub(center).mul(oneMinus(k)).sub(k.mul(15));
    const y = k.mul(21).add(drop);
    const dx = abs(fract(x.add(half).div(pitch)).sub(0.5)).mul(pitch);
    const broken = id === 'kardas' ? dim(3.95, 5.4, abs(x)).mul(6.6) : 0;
    const tooth = abs(x).mul(2.1 / half).add(height - 19).add(broken);
    const reach = smoothstep(-3.7, 0, y.sub(tooth).add(dx.mul(2.9)));
    const blur = k.mul(0.64).add(0.065);
    const bars = dim(0.5, blur.add(0.84), dx).mul(reach);
    const beam = dim(0.56, blur.add(1.13), abs(y.sub(height - 14.4)));
    const gaps = oneMinus(max(bars, beam)).mul(dim(half - 4.5, half - 1.25, abs(x)));
    const strength = gaps.mul(dim(2, 53, depth)).mul(smoothstep(0.4, 5.5, depth))
      .mul(level).mul(0.33);
    return { color, strength };
  }

  function update(age, distance) {
    drop.value = distance;
    // 雷光有第二跳，机件二次咬合。火光和孢雾要慢得多。
    if (!Number.isFinite(age)) return;
    const flash = id === 'kardas' ? 1.46 * pulse(age, 0, 0.087) + 0.94 * pulse(age, 0.247, 0.18)
      : id === 'mefm1' ? 0.61 * pulse(age, 0, 0.13) + 0.95 * pulse(age, 0.295, 0.23)
        : id === 'pyro' ? pulse(age, 0, 0.87) * (1.17 + 0.14 * Math.sin(age * 28))
          : id === 'corruptSource' ? THREE.MathUtils.smoothstep(age, 0, 0.41) * pulse(age, 0, 1.29)
            : 0.46 * pulse(age, 0, 0.12) + 0.88 * pulse(age, 0.23, 0.37);
    level.value = 0.043 + flash;
  }
  return { project, update };
}
