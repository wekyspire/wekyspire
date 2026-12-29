// 重拳延长蓄势，连击快速发力。拳面气劲和挤风跟着手甲走，唯一的受击印记在伤害拍。
import { getSkillDefinition } from '../../../core/skills/registry.js';
import { cardFlare, lampPulse, spellQuad, linearColor, SPELL_DEBUG } from './blocks.js';
import { startPose } from '../../animator/PoseMixer.js';
import { PUNCH } from '../../animator/castPoses.js';
import { fistWake } from './gauntlet.js';
import { qiGatherShade } from './shaders.js';
import { uniform, uv } from 'three/tsl';

export const fistCast = {
  defaults: {
    mode: 'strike',
    color: [1.0, 0.93, 0.78],     // 气劲晕色（暖象牙——体修气劲）
    hot: [1.35, 1.28, 1.10],      // 热核色（推过 bloom 阈）
    core: 0xf2e7d2,               // 卡面起手脉冲
    gatherMs: 420,                // heavy 蓄力时长
    aoe: false,                   // 群伤拳（蓄满一击/全神一击）：全体敌人齐闪
  },
  build(p) {
    const prm = { ...this.defaults, ...p };
    const def = (() => { try { return getSkillDefinition(p?._defId); } catch { return null; } })();
    return async (ctx, deps, notify) => {
      const origin = deps.playerAnchor?.() ?? deps.cardTipWorld();
      // 目标口径：单攻卡 = 玩家指定目标；群伤卡（aoe）= 全体存活敌；其余 = 无打击对象
      const targeted = def?.targetMode === 'enemy' || prm.aoe;
      const targets = targeted ? deps.targets() : [];
      const mode = (targets.length && origin) ? prm.mode : 'utility';

      // 拳面气劲核（起手读感：聚气于拳）：原位膨胀 + 闪烁相位推进，收手自收
      const fistGlow = async (c, { size = 3.4, ms = 200, holdOk = false } = {}) => {
        const uPhase = uniform(0.0);
        const uGather = uniform(0.0);
        const { quad, release } = spellQuad({
          shade: qiGatherShade(uv(), uPhase, uGather, linearColor(prm.color), linearColor(prm.hot)),
          width: size, height: size, name: 'spellFx:fistGather',
        });
        const follow = () => {
          const at = deps.playerAnchor?.() ?? origin;
          quad.position.copy(at);
          if (deps.renderCamera) quad.quaternion.copy(deps.renderCamera.quaternion);
        };
        follow();
        deps.scene.add(quad);
        c.onKill(release);
        if (holdOk && SPELL_DEBUG === 'hold') {
          uPhase.value = 6; uGather.value = 0.8; quad.scale.set(0.9, 0.9, 1);
          await c.wait(3000);
        } else {
          const st = { t: 0 };
          await c.tweenRaw(st, { t: 1 }, {
            durationMs: ms, ease: 'power2.in',
            onUpdate: () => {
              follow();
              uPhase.value = st.t * 14; uGather.value = st.t;
              const s = 0.4 + 0.6 * st.t; quad.scale.set(s, s, 1);
            },
          });
        }
        release();
      };

      const player = deps.playerUnit?.();
      if (mode !== 'utility' && player) {
        const heavy = mode === 'heavy', rapid = mode === 'rapid';
        const gather = heavy ? prm.gatherMs : rapid ? 68 : 94;
        const punchMs = heavy ? 114 : rapid ? 64 : 88;
        const track = startPose(ctx, player, PUNCH, { power: heavy ? 1.11 : rapid ? 0.84 : 1 });
        if (heavy) {
          deps.shake?.sustain?.(0.3);
          ctx.onKill(() => deps.shake?.sustain?.(0));
        }
        await Promise.all([
          cardFlare(ctx, deps, { color: prm.core, ms: heavy ? 260 : 190, scale: heavy ? 1.5 : 1.3 }),
          fistGlow(ctx, { size: heavy ? 7.2 : rapid ? 3.2 : 4.5, ms: gather, holdOk: heavy }),
          track?.to(ctx, 'ready', gather),
        ]);
        if (heavy) {
          deps.shake?.sustain?.(0);
          ctx.spawn(c => lampPulse(c, deps, {
            name: 'light:fx2', at: deps.playerAnchor?.() ?? origin,
            color: [1, 0.72, 0.39], peak: 480, attackMs: 60, decayMs: 150,
          }));
        }
        const aim = (prm.aoe && deps.enemyFormation?.()?.center) || deps.unitAnchor(targets[0]);
        deps.sound?.('air', { volume: heavy ? 1 : 0.66, rate: heavy ? 0.88 : 1.32, pan: -0.27 });
        const wake = ctx.spawn(c => fistWake(c, deps, heavy ? 23 : rapid ? 13 : 17, punchMs, aim));
        await track?.to(ctx, 'contact', punchMs);
        notify();
        await Promise.all([wake.promise, track?.to(ctx, PUNCH.duration, rapid ? 133 : 189)]);
        return;
      }

      // 无目标时只收气，不打向敌阵。
      await cardFlare(ctx, deps, { color: prm.core, ms: 220, scale: 1.3 });
      if (origin) {
        deps.particles?.spawn?.(origin.x, origin.y - 1, {
          color: 0xf2e7d2, count: 10, speed: 6, size: 0.7, ttl: 0.5, gravity: 4, z: origin.z,
        });
      }
      notify();
    };
  },
};
