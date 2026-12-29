// 火星由 UI 池保存，牌的生命周期只控制发射。五六帧内会扫过整条燃线。
// 战斗沿用资源汇聚池，局外按需分配一小段，跟随所属舞台一起退场。
import { defineParticleType } from './particleTypes.js';

const CINDERS = defineParticleType({
  name: 'cardCinders', space: 'ui', cap: 128,
  spawn: {
    ttl: 0.53, ttlJit: 0.35, vel: [1.5, 15, 0], spread: 1.72, velJit: 5.8,
    radial: 4.4, drag: 0.57, gravity: -12,
  },
  render: {
    size: 0.47, sizeEndK: 0.13, color: [2.47, 1.24, 0.27], colorEnd: [1.13, 0.14, 0.035],
    alpha: 0.92, ageHeat: 0.5,
  },
});

export function shedCinders(pool, card, burn, line, dt) {
  if (!pool || line < -0.035 || line > 1.09) return;
  burn.emberAcc += dt * 93;
  const count = Math.floor(burn.emberAcc);
  if (!count) return;
  burn.emberAcc -= count;
  // 同一批次只写一次发射位置。按时间扫过牌宽，避免高刷新率下火星密度随帧率翻倍。
  const x = Math.sin(burn.t * 73 + card.fx.body.uSeed.value) * 0.39;
  const p = burn.origin.set(card.cardWidth * x, card.cardHeight * (line - 0.5), 1.9);
  card.paper.leaf.localToWorld(p);
  pool.burst(CINDERS, count, { at: [p.x, p.y, p.z] });
}

export function cardFirePool(scene, context) {
  let local, list, closed = false;
  function get() {
    if (closed) return null;
    if (local) return local;
    const { pool, manager, view } = context?.() ?? {};
    if (pool) return pool;
    if (!manager || !view?.particles) return null;
    local = manager.createParticlePool({ space: 'ui', name: 'cardCinders', capacity: 128 });
    scene().add(local.points);
    list = view.particles;
    list.push(local);
    return local;
  }
  function dispose() {
    closed = true;
    if (!local) return;
    const i = list.indexOf(local);
    if (i !== -1) list.splice(i, 1);
    local.dispose();
    local = list = null;
  }
  return { get, dispose };
}
