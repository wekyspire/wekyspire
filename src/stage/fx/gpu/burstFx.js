// 一次性爆发 burst 门面：以 `particles.spawn(x, y, opts)` 签名承接一次性点粒子爆发，
// 落点 = 粒子池 v2 的 uber 类型 burst。
//   · 参数签名（color/speed/ttl/gravity/size）→ 懒登记 uber 类型 + Map 缓存去重
//     （同参数效果复用同段；类型行表 64/池上限内，cap 128 够峰值爆发三连发）；
//   · 出生点 (x, y, z) 走 per-burst `at`（多爆发并发指向不同点位互不惊扰）；
//   · 渲染口径：radial ≈ speed×0.9（逐粒子 0.5~1.3 随机的均值带），
//     ttlJit 0.3 ≈ ±30%，alpha×(1-age) 线性淡出，ageHeat 补逐粒子亮度抖动的层次。
// CPU/GPU 分工（细则见 AGENTS）：spawn/spawnEmitter = GPU（默认路径，
// 后者经 ambientMotes 桥承载）；floatFx 只承接 spawnText/spawnSprite（per-粒子纹理/文本
// 且总量十几个以内——CPU 双条件职责）。

import * as THREE from 'three';
import { defineParticleType, releaseParticleType } from './particleTypes.js';
import { createFloatFx } from '../floatFx.js';
import { createAmbientEmitterBridge } from './ambientMotes.js';

const TTL_JITTER = 0.3;

/**
 * 组合门面：spawn 走 GPU 池 burst；spawnEmitter 走 ambientMotes 桥（每发射器一个
 * GPU uber 类型）；spawnText/spawnSprite 与 sprites/spritesUI 容器转接 floatFx。
 * @param {object} worldPool 粒子池 v2 世界实例
 * @param {() => THREE.Camera} getCamera 世界相机取用口（发射器点径换算读投影矩阵）
 */
export function createBurstFacade(worldPool, getCamera) {
  const floatFx = createFloatFx();
  const ambience = createAmbientEmitterBridge(worldPool, getCamera);
  // 不同舞台可以同时在飞，同一个参数组合各自拥有登记和寿命。若把占行当成
  // “仍在发射”，打过的每一招都会保活到拆台，连续换敌时很容易占满全部 64 行。
  const bursts = new Map();

  function spawn(x, y, o = {}) {
    const speed = o.speed ?? 20;
    const ttl = o.ttl ?? 0.55;
    const gravity = o.gravity ?? -30;
    const size = o.size ?? 1.2;
    const colorHex = o.color ?? 0xff5533;
    // vx/vy：可选方向偏移初速（世界单位/秒；缺省 0 = 纯径向爆散）。
    // 量化到 0.25，同方向的近似初速共用一行。
    const vx = Math.round((o.vx ?? 0) * 4) / 4;
    const vy = Math.round((o.vy ?? 0) * 4) / 4;
    const bias = (vx || vy) ? `|${vx},${vy}` : '';
    const key = `${colorHex}|${speed}|${ttl}|${gravity}|${size}${bias}`;
    let entry = bursts.get(key);
    if (!entry) {
      const c = new THREE.Color(colorHex);
      const typeId = defineParticleType({
        name: `burst${key}`,
        space: 'world',
        cap: 128,
        spawn: { rate: 0, ttl, ttlJit: TTL_JITTER, vel: [vx, vy, 0], radial: speed * 0.9, gravity },
        render: { size, sizeEndK: 0.4, color: [c.r, c.g, c.b], ageHeat: 0.35 },
      });
      // 与粒子内核的寿命公式同口径，另留半秒给连续打击复用。
      entry = { typeId, keep: Math.max(0.05, ttl * (1 + TTL_JITTER)) + 0.5, age: null };
      bursts.set(key, entry);
    }
    entry.age = null;
    worldPool.burst(entry.typeId, o.count ?? 14, { at: [x, y, o.z ?? 70] });
  }

  function ageBursts(dt) {
    // 门面先于池更新。出生帧不计时，之后与 GPU 同步消耗模拟时间。
    // 此处最后一粒已经寿终，释放登记即可。池在分配新行前扫掉失效 id 并复用旧段。
    for (const [key, e] of bursts) {
      e.age = e.age == null ? 0 : e.age + dt;
      if (e.age < e.keep) continue;
      releaseParticleType(e.typeId);
      bursts.delete(key);
    }
  }

  return {
    spawn,
    spawnText: floatFx.spawnText,
    spawnSprite: floatFx.spawnSprite,
    spawnEmitter: (x, y, o) => ambience.spawnEmitter(x, y, o),
    update: (dt) => { floatFx.update(dt); ambience.update(dt); ageBursts(dt); },
    dispose() {
      for (const e of bursts.values()) releaseParticleType(e.typeId);
      bursts.clear();
      ambience.dispose();
      floatFx.dispose();
    },
    get sprites() { return floatFx.sprites; },
    get spritesUI() { return floatFx.spritesUI; },
  };
}
