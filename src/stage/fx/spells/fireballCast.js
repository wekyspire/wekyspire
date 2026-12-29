// 火球施术模板（火球链/蓄热火球链/先发火弹系）：卡面起手（橙脉冲）→ 火弹从
// 主角手上弧线掷向目标（错峰 shots 发）。**末发离手即 notify**——落点爆炸在伤害
// 节拍驱动（damageFx 的 fireburst），投射物逐发 track 登记，伤害拍 await 真实抵达，
// 读感即「弹到 → 炸」。命中侧不在此类。
import { uniform, uv } from 'three/tsl';
import { THROW } from '../../animator/castPoses.js';
import { startPose } from '../../animator/PoseMixer.js';
import { makeFireWake } from './fireWake.js';
import { fireOrbShade } from './shaders.js';
import { cardFlare, arcProjectile, linearColor, spellQuad } from './blocks.js';

// 掌心先有火。和离手后共用一套材质图，预热时只需一种管线。
async function kindle(ctx, deps, prm) {
  const phase = uniform(0);
  const { quad, release } = spellQuad({
    shade: fireOrbShade(uv(), phase, linearColor(prm.color), linearColor(prm.hot), uniform(1.7)),
    width: prm.size, height: prm.size, name: 'spellFx:kindle',
  });
  ctx.onKill(release);
  quad.visible = false;
  deps.scene.add(quad);
  await ctx.tweenRaw({ t: 0 }, { t: 1 }, {
    durationMs: THROW.marks.release, ease: 'none',
    onUpdate: t => {
      const at = deps.playerAnchor?.();
      if (!at) return;
      quad.visible = true;
      quad.position.copy(at);
      quad.scale.setScalar(0.1 + 0.89 * Math.sin(1.57 * t));
      phase.value = 6 * t;
    },
  });
  release();
}

export const fireballCast = {
  defaults: {
    color: [1.0, 0.42, 0.14],   // 火弹晕环色（线性）
    hot: [1.0, 0.86, 0.62],     // 热核色（暖白）
    core: 0xffb066,             // 卡面起手脉冲（hex）
    size: 6.5, projMs: 300, arcH: 7.2,
    shots: 1, staggerMs: 120,   // 连发：同目标错峰多发（伤害节拍逐发爆炸白送）
  },
  build(p) {
    const prm = { ...this.defaults, ...p };
    return async (ctx, deps, notify) => {
      const targets = deps.targets();
      if (!targets.length) { notify(); return; }
      const cast = startPose(ctx, deps.playerUnit?.(), THROW);
      await Promise.all([
        cardFlare(ctx, deps, { color: prm.core, ms: 240 }),
        cast?.to(ctx, 'release'),
        cast && kindle(ctx, deps, prm),
      ]);
      const recover = ctx.spawn(c => cast?.to(c));
      deps.sound?.('embers', { volume: 0.88, rate: 1.36, pan: -0.23 });
      const launches = [];
      for (let s = 0; s < prm.shots; s++) {
        if (s) await ctx.tweenRaw({ beat: 0 }, { beat: 1 }, { durationMs: prm.staggerMs, ease: 'none' });
        for (const unit of targets) {
          const launch = ctx.spawn(async (c) => {
            const from = deps.playerAnchor?.() ?? deps.cardTipWorld();
            const to = deps.unitAnchor(unit);
            const onFlight = from && to && prm.size >= 3.4
              ? makeFireWake(c, deps, from, to, prm.arcH, prm.size) : null;
            await arcProjectile(c, deps, {
              from, to, onFlight,
              track: unit,   // 抵达登记：伤害拍（fireburst tracked）await 真实落定
              color: prm.color, hot: prm.hot, size: prm.size,
              ms: prm.projMs, arcH: prm.arcH,
              fire: true,
              trail: { color: 0xff7a2d, size: 1.0, ttl: 0.45 },
            });
          });
          launches.push(launch);
        }
      }
      // spawn 同步起跑并登记飞行后即可放行。后续伤害拍认真实抵达。
      notify();
      // 飞行子协程活在本协程内（spawn 随父本收尾连杀）——notify 后仍要等落地方可收尾
      await Promise.all([recover.promise, ...launches.map(l => l.promise)]);
    };
  },
};
