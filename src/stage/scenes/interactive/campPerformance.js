// 营地只有两处落点。机器、演员、特效共用配方锚点，避免特效落在可点击物的包围盒里。
import * as THREE from 'three';
import { uniform } from 'three/tsl';
import { WRAP_HEIGHT, WRAP_RADIUS } from '../props/trainingDummy.js';
import { FLOOR_Y } from '../rooms/walls.js';
import { halo, vapour } from '../../fx/air.js';
import { inkStrokes } from '../../fx/inkGeometry.js';
import { createBurstFacade } from '../../fx/gpu/burstFx.js';
import { GpuResourceScope } from '../../gpuResources.js';

function practicePost(group, post, particles, sounds) {
  const pivot = post.object.getObjectByName('dummy:pivot');
  const helm = post.object.getObjectByName('dummy:helmet');
  const tilt = helm.rotation.z;
  const x = post.x - post.scale * WRAP_RADIUS, y = FLOOR_Y + post.scale * WRAP_HEIGHT, z = post.z + 1.36;
  const ink = inkStrokes();
  ink.arc(1.9, 0.29, 0xffd192, -1.5, 3.38, 1);
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.17) * 2.4, dx = Math.cos(a), dy = Math.sin(a);
    ink.stroke([[0, 0], [2.3 * dx, 1.8 * dy], [(4 + i % 3) * dx, (3 + i % 3) * dy]], 0.21, 0xffd8a2, 1);
  }
  const hit = ink.mesh({ glow: true });
  hit.visible = false;
  hit.position.set(x, y, z + 0.6);
  const dust = vapour(9, 5.2, 0xdfb581, { curl: 0.24 });
  dust.mesh.position.set(x, y, z);
  dust.mesh.rotation.z = 0.5;
  group.add(hit, dust.mesh);
  let age = Infinity;
  return {
    strike() {
      age = 0;
      hit.visible = true;
      hit.material.opacity = 1;
      hit.scale.setScalar(0.44);
      sounds?.play('oak', { pan: 0.13 });
      particles.spawn(x, y, { z, color: 0xc28b58, count: 14, speed: 16, vx: 3, vy: 8, size: 0.33, gravity: -53, ttl: 0.54 });
      particles.spawn(x, y, { z, color: 0xffd993, count: 6, speed: 12, vy: 4, size: 0.19, gravity: -16, ttl: 0.23 });
    },
    update(dt) {
      if (age > 1.6) return;
      const prev = age;
      const t = age += dt;
      if (prev < 0.359 && t >= 0.359) sounds?.play('steel', { volume: 0.58, rate: 0.68, pan: 0.26 });
      // 鼓座固定，木梁回摆。盔沿晚半拍离开木桩，再碰一下才停。
      const swing = Math.sin(t * 27) * Math.exp(-t * 5.8);
      pivot.rotation.z = -0.174 * swing;
      pivot.rotation.y = 0.125 * swing;
      const k = Math.max(0, (t - 0.044) / 0.32);
      const b = k < 1 ? k : (k - 1) * 2.8;
      helm.position.y = 6.88 + Math.max(0, b * (1 - b)) * (k < 1 ? 1.9 : 0.31);
      helm.rotation.z = tilt - 0.18 * Math.min(1, k) + Math.sin(k * 5.8) * Math.exp(-k * 1.18) * 0.46;
      hit.visible = t < 0.19;
      hit.scale.setScalar(0.46 + 0.73 * Math.min(1, t / 0.13));
      hit.material.opacity = 1 - THREE.MathUtils.smoothstep(t, 0.043, 0.19);
      dust.mesh.scale.x = 0.2 + t;
      dust.sample(t, 0.49 * Math.exp(-t * 4.6));
    },
  };
}

export function createCampPerformance({ room, scene, manager, view, sounds }) {
  const hearth = room.interactives.get('camp'), fire = room.campfire;
  if (!hearth || !fire) return null;
  // 一束常驻火星 256 粒、打桩两组与余火各 128 粒。
  const pool = manager.createParticlePool({ space: 'world', name: 'camp', capacity: 768 });
  view.particles.push(pool);
  const particles = createBurstFacade(pool, () => manager.camera);
  const gpu = new GpuResourceScope('camp');
  const group = new THREE.Group();
  scene.add(pool.points, group);
  const post = room.interactives.get('training');
  const dummy = post && practicePost(group, post, particles, sounds);
  const { x, z, scale } = hearth, y = FLOOR_Y + 3.16 * scale;
  const light = room.lighting.torches.find(t => t.campfire === fire);
  const key = { x, z, power: 1 };
  const glow = uniform(0);
  const ball = halo(23, 0xff8b38, glow);
  const poolGlow = halo(38, 0xff8834, glow.mul(0.37));
  ball.position.set(x, y + 1.7, z + 1.64);
  poolGlow.position.set(x, FLOOR_Y + 0.19, z);
  poolGlow.rotation.x = -Math.PI / 2;
  const smoke = vapour(18, 11, 0xc2beae, { speed: 1.56, curl: 0.21, rise: -0.2 });
  smoke.mesh.position.set(x, y, z);
  smoke.mesh.rotation.z = Math.PI / 2;
  const wisp = vapour(11, 8, 0xffac79, { seed: 12, speed: 2, curl: 0.2 });
  wisp.mesh.position.set(x - 1.46, y, z + 0.62);
  wisp.mesh.rotation.z = 1.67;
  group.add(ball, poolGlow, smoke.mesh, wisp.mesh);
  gpu.adopt(group);
  let time = 0, spent = Infinity, sparks;
  return {
    key,
    strike: () => dummy?.strike(),
    rest() {
      spent = 0;
      sounds?.play('embers', { rate: 0.92 });
      particles.spawn(x, y + 1.2, { z, count: 13, color: 0xff9b38, size: 0.22, vy: 11, speed: 5, gravity: -7, ttl: 0.8 });
    },
    update(dt, camera) {
      time += dt;
      spent += dt;
      const heat = light?.intensity ?? fire.heat;
      key.power = 0.74 * heat;
      glow.value = 0.43 * heat;
      if (camera) ball.quaternion.copy(camera.quaternion);
      ball.visible = poolGlow.visible = heat > 0;
      const smokeUp = THREE.MathUtils.smoothstep(spent, 0.24, 1.1) * (1 - THREE.MathUtils.smoothstep(spent, 1.26, 3.41));
      smoke.sample(time, 0.105 * heat + 0.39 * smokeUp);
      wisp.sample(time, 0.205 * heat + 0.22 * smokeUp);
      if (heat && !sparks) {
        sparks = particles.spawnEmitter(x, y + 0.88, {
          z, color: 0xff9638, rate: 6, vby: 8, speed: 2.2, gravity: 0.3, ttl: 1.35,
          size: 0.84, radius: 1.47, alpha: 0.92,
        });
      }
      if (sparks) {
        sparks.rate = 6.4 * heat;
        if (!heat) { sparks.stop(); sparks = null; }
      }
      dummy?.update(dt);
      particles.update(dt);
    },
    dispose() {
      group.removeFromParent();
      const i = view.particles.indexOf(pool);
      if (i !== -1) view.particles.splice(i, 1);
      pool.points.removeFromParent();
      particles.dispose();
      pool.dispose();
      gpu.dispose();
    },
  };
}
