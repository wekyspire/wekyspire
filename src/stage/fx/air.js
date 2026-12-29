// 风中一缕烟。原点在源头，沿本地 +X 扩散。只要一面，火盆、鼻息和热铁用同一段流场。
// 由宿主的舞台时间驱动，停帧、跳过、倍速与姿势一致。几何和材质跟随宿主的资源域。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { abs, float, mx_noise_float, sin, smoothstep, uniform, uv, vec3 } from 'three/tsl';

export function vapour(length, width, color, { curl = 0.16, rise = 0.09, speed = 1, seed = 0 } = {}) {
  const time = uniform(seed), opacity = uniform(0);
  const x = uv().x, y = uv().y.sub(0.5);
  const angle = x.mul(8).sub(time.mul(2.1));
  const wave = sin(angle).mul(0.72).add(sin(angle.mul(1.81).add(time)).mul(0.28));
  const center = x.mul(x).mul(rise).add(wave.mul(x).mul(curl));
  const v = y.sub(center).div(x.mul(0.29).add(0.082));
  const cloud = mx_noise_float(vec3(x.mul(5).sub(time), v.mul(1.24), time.mul(0.57)));
  const haze = float(1).sub(smoothstep(0.02, 1, abs(v).add(cloud.mul(0.46))));
  const alpha = haze.mul(cloud.mul(0.57).add(0.63))
    .mul(smoothstep(0.01, 0.18, x)).mul(float(1).sub(smoothstep(0.32, 0.97, x)));
  const mat = new MeshBasicNodeMaterial({
    transparent: true, fog: false, depthWrite: false, color, side: THREE.DoubleSide,
  });
  mat.forceSinglePass = true;
  mat.opacityNode = alpha.mul(opacity);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(length, width).translate(length / 2, 0, 0), mat);
  mesh.raycast = () => {};
  mesh.visible = false;
  mesh.renderOrder = 4;
  return {
    mesh,
    sample(t, alpha) {
      time.value = seed + t * speed;
      opacity.value = Math.min(1, Math.max(0, alpha));
      mesh.visible = opacity.value > 0.002;
    },
  };
}

export function halo(diameter, color, strength) {
  const mat = new MeshBasicNodeMaterial({
    fog: false, transparent: true, depthWrite: false, color, blending: THREE.AdditiveBlending,
  });
  const r = uv().sub(0.5).length().mul(2);
  mat.opacityNode = float(1).sub(smoothstep(0, 1, r)).pow(3).mul(strength);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(diameter, diameter), mat);
  mesh.renderOrder = 3;
  mesh.raycast = () => {};
  return mesh;
}
