import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { length, oneMinus, smoothstep, uniform, uv } from 'three/tsl';
import { GpuResourceScope } from '../gpuResources.js';
import { inkStrokes } from './inkGeometry.js';

export const ramp = (ms, a, b) => THREE.MathUtils.smoothstep(ms, a, b);
export const beat = (ms, start, peak, end) => ramp(ms, start, peak) * (1 - ramp(ms, peak, end));

// 局部笔触用身高为单位。socket 在皮肤求值后更新，根节点只管深度和缩放。
export function brushes(ctx, unit) {
  const scope = new GpuResourceScope('unitInk');
  const h = unit._standeeHeight;
  const releases = [];
  function socket(u, v, depth = 0.035) {
    const root = new THREE.Group();
    root.scale.setScalar(h);
    releases.push(unit.bindSocket(root, u, v, h * depth));
    return root;
  }
  function ink(parent, draw, glow = true) {
    const brush = inkStrokes();
    draw(brush);
    const mesh = brush.mesh({ glow, opacity: 0, order: 7 });
    scope.adopt(mesh);
    parent.add(mesh);
    return mesh;
  }
  function shine(parent, color, w, h = w) {
    const alpha = uniform(0);
    const mat = new MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, fog: false, color, blending: THREE.AdditiveBlending,
    });
    mat.opacityNode = oneMinus(smoothstep(0, 0.5, length(uv().sub(0.5)))).pow(2.5).mul(alpha);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.renderOrder = 6;
    scope.adopt(mesh);
    parent.add(mesh);
    return (power, size = 1) => {
      alpha.value = power;
      mesh.scale.setScalar(size);
    };
  }
  ctx.onKill(() => {
    for (const off of releases) off();
    scope.dispose();
  });
  function ground(x, z) {
    const root = new THREE.Group();
    unit._rig.add(root);
    root.position.set(x * h, 0.3, z * h);
    root.rotation.x = -Math.PI / 2;
    root.scale.setScalar(h);
    releases.push(() => root.removeFromParent());
    return root;
  }
  return { socket, ink, shine, ground };
}
