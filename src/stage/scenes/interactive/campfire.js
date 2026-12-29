// 休息处近景。炭床上交叠两截劈柴，火舌有独立的折面和脉动，光源沿用火盆的点光。
import * as THREE from 'three';
import { K } from '../kit/index.js';

// 火根压在柴上，热流从下往上逐环传递。窄火舌更快、更早收尽。
// 七束共用一个动态网格，颜色和横截面只在建模时分配。
function flameBed(bowl) {
  const geo = new THREE.BufferGeometry();
  const tongues = [
    [-0.75, -0.1, 0.33, 1.27], [0.63, 0.04, 0.38, 1.51], [-0.06, -0.19, 0.54, 2.09],
    [0.11, 0.27, 0.29, 1.15], [-0.41, 0.42, 0.32, 0.85],
    [0.49, 0.61, 0.21, 0.71], [-0.84, 0.24, 0.18, 0.58],
  ];
  const rings = [
    [0, 0.88, 0xa9381c], [0.14, 1, 0xfff4b8], [0.36, 0.89, 0xffc05a],
    [0.56, 0.56, 0xec7432], [0.72, 0.36, 0xe75e24], [0.89, 0.15, 0xc94726], [1, 0, 0x9e3221],
  ];
  const shape = [], rgb = [], faces = [];
  for (let k = 0; k < tongues.length; k++) {
    const width = tongues[k][2];
    for (const [j, [, radius, hex]] of rings.entries()) {
      const base = shape.length;
      const color = new THREE.Color(hex);
      for (let i = 0; i < 5; i++) {
        const a = (i * 0.4 + j * 0.047 + k * 0.11) * Math.PI;
        shape.push([width * radius * Math.cos(a), width * radius * Math.sin(a)]);
        const gain = (i % 2 === 0 ? 0.82 : 1.21) * (k < 3 ? 1 : 1.43);
        rgb.push(color.r * gain, color.g * gain, color.b * gain);
        if (!j) continue;
        const u = base - 5 + i, v = base - 5 + (i + 1) % 5;
        faces.push(u, u + 5, v);
        if (j !== rings.length - 1) faces.push(v, u + 5, v + 5);
      }
    }
  }
  const pos = new THREE.BufferAttribute(new Float32Array(rgb.length), 3);
  geo.setAttribute('position', pos.setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  geo.setIndex(faces);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.4, 0), 2.5);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'campfire:tongues';
  mesh.position.y = 2.98;
  bowl.add(mesh);
  function sample(time, k, puff) {
    mesh.visible = k > 0;
    if (!mesh.visible) return;
    const wind = Math.sin(time * 3.17) * 0.121 + puff * 0.18;
    let n = 0;
    for (let i = 0; i < tongues.length; i++) {
      const [x, z, , h] = tongues[i];
      const phase = i * 4.14 + time * (9.5 - h * 1.34);
      const life = Math.max(0, 1 - (1 - k) * (1.32 - 0.153 * h));
      const height = h * life * (1 + puff * 0.33 + 0.13 * Math.sin(phase) + 0.074 * Math.sin(time * 15.4 - i));
      for (const [v] of rings) {
        const wave = phase - 5.1 * v;
        const scale = Math.sqrt(life) * (1 + 0.17 * Math.cos(wave));
        const u = x + v * height * (wind + 0.166 * Math.sin(wave) + 0.063 * Math.sin(wave * 2.18));
        const w = z + v * height * 0.1 * Math.sin(wave * 0.71);
        for (let j = 0; j < 5; j++, n++) {
          pos.setXYZ(n, u + shape[n][0] * scale, v * height, w + shape[n][1] * scale);
        }
      }
    }
    pos.needsUpdate = true;
    mat.color.setRGB(0.39 + 0.61 * k, k, k * k);
  }
  sample(0, 1, 0);
  return sample;
}

export function lightCampfire(bowl) {
  const logs = new THREE.Group();
  for (const sign of [-1, 1]) {
    const log = new THREE.Group();
    log.add(K.cyl({ color: 0x412822, r: 0.22, h: 2.42, seg: 6, family: 'wood' }));
    for (const end of [-1, 1]) {
      const coal = K.cyl({ color: 0x4f3229, r: 0.185, h: 0.055, seg: 6, family: 'unlit' });
      log.add(K.put(coal, 0, 1.2 * end, 0));
    }
    log.add(K.put(K.box({ color: 0x794331, size: [0.055, 1.4, 0.025], family: 'unlit' }), 0, 0.15, 0.2));
    logs.add(K.put(K.tilt(log, 0.16, sign * 0.72, 1.49), 0, 3.01 + sign * 0.16, 0.18));
  }
  bowl.add(K.mergeStatic(logs));

  const sample = flameBed(bowl);
  let time = 0, resolve;
  const fire = {
    spent: false, level: 1, heat: 1,
    done: new Promise(r => { resolve = r; }),
    extinguish(instant = false) {
      fire.spent = true;
      if (instant) fire.update(2);
    },
    update(dt) {
      if (!fire.level) return;
      time += dt;
      // 先拨动炭火，火舌短暂窜高，然后从边缘向中心塌下去。
      if (fire.spent) fire.level = Math.max(0, fire.level - dt / 1.18);
      const k = fire.level;
      const p = (1 - k) * 2.4;
      const puff = p < 1 ? Math.sin(Math.PI * p) : 0; // 精确收零，余火灯和发射器才能彻底关掉。
      fire.heat = k * k * (3 - 2 * k) + 0.48 * puff;
      sample(time, k, puff);
      if (!k) resolve();
    },
  };
  return fire;
}
