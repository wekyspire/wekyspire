// 刀法施术模板（blade 体系默认）：冷白刀光语言，与体修暖象牙拳风、
// 火系橙红爆燃三分色相。命中斩痕在伤害节拍（damageFx slash 按卡名分方向），
// 本模板只管「出刀」读感——刀光飞行体与命中斩痕一前一后（火球链同款结构）。
// 五模式（params.mode，缺省按目标口径自动路由）：
//   slash    单发刀光（默认，enemy 目标）：细长拉伸、低弧、极快——读「出鞘即至」
//   cleave   场景级横劈（横劈/强力劈/裂空劈群伤）：一记横贯敌阵的巨刀光扫过
//            （场景里只劈一次），逐敌的命中交代在伤害拍依次落下
//   daggers  飞刀链（飞刀/重匕/灭匕/回旋匕/精匕/绝匕）：3 把小刀错峰连投
//   cascade  碎铁雨（ironRain 链）：碎铁自目标天顶泼落
//   self     无打击对象自动退化（刀舞/养刀/吐纳/磨刀/拔刀）：刀光绕身一记 +
//            可选磨刀火星（params.grindSparks）
import { getSkillDefinition } from '../../../core/skills/registry.js';
import { cardFlare, arcProjectile, slashSweep } from './blocks.js';
import { DRAW } from '../../animator/castPoses.js';
import { playPose, startPose } from '../../animator/PoseMixer.js';
import { drawCut } from './drawCut.js';
import { moonArcSweep } from './moonArc.js';

export const bladeCast = {
  defaults: {
    mode: 'auto',
    color: [0.88, 0.93, 1.18],     // 刀光晕色（冷白蓝——钢铁寒光；提亮过晕阈）
    hot: [1.30, 1.35, 1.50],       // 热核色（更亮——小尺寸件的亮度要补尺寸）
    core: 0xcfd8ea,                // 卡面起手脉冲
    arcH: 0.5,
    grindSparks: false,            // 磨刀链：冷白里掺金橙火星（「打磨」读感）
  },
  build(p) {
    const prm = { ...this.defaults, ...p };
    const def = (() => { try { return getSkillDefinition(p?._defId); } catch { return null; } })();
    return async (ctx, deps, notify) => {
      const origin = deps.playerAnchor?.() ?? deps.cardTipWorld();
      const targeted = def?.targetMode === 'enemy';
      const targets = targeted ? deps.targets() : [];
      const mode = prm.mode !== 'auto' ? prm.mode : (targets.length && origin ? 'slash' : 'self');

      const blade = (c, from, to, { size, ms, stretch, arcH, lamp = 0, yOff = 0 }) =>
        arcProjectile(c, deps, {
          from: { x: from.x, y: from.y + yOff, z: from.z }, to,
          color: prm.color, hot: prm.hot, size, ms, arcH,
          stretch, lampIntensity: lamp,
          trail: { color: 0xaec4e8, count: 1, ttl: 0.4, speed: 3, size: 0.6 },   // 拖尾拉长——刀光拖出「经过的痕迹」
        });

      const actor = deps.playerUnit?.();
      if (mode !== 'slash' && mode !== 'cleaveC') {
        ctx.spawn(c => playPose(c, actor, DRAW, { power: mode === 'self' ? 0.52 : 0.73, durationMs: 340 }));
      }

      if (mode === 'daggers') {
        const flareJob = cardFlare(ctx, deps, { color: prm.core, ms: 200, scale: 1.3 });
        const offs = [-0.8, 0.6, -0.3];
        const jobs = [];
        for (const u of targets) {
          for (let s = 0; s < 3; s++) {
            jobs.push((async () => {
              await ctx.wait(s * 90);
              await blade(ctx, origin, deps.unitAnchor(u), {
                // 体量/拖尾双抬：小刀也要读出破空
                size: 2.6, ms: 170, stretch: 3.6, arcH: 1.2, yOff: offs[s % offs.length],
                lamp: 120,
              });
            })());
          }
        }
        await Promise.all([flareJob, ...jobs]);
        notify();
        return;
      }

      if (mode === 'cascade') {
        const flareJob = cardFlare(ctx, deps, { color: prm.core, ms: 220, scale: 1.35 });
        const jobs = [];
        for (const u of targets) {
          const feet = deps.unitFeet(u);
          for (let s = 0; s < 5; s++) {
            jobs.push((async () => {
              await ctx.wait(s * 60);
              const xJit = ((s * 37) % 5 - 2) * 1.6;   // 确定性散布（-3.2..3.2）
              await blade(ctx, { x: feet.x + xJit, y: feet.y + 24, z: feet.z }, feet, {
                size: 1.7, ms: 260, stretch: 3.0, arcH: 0.3,
              });
            })());
          }
        }
        await Promise.all([flareJob, ...jobs]);
        notify();
        return;
      }

      if (mode === 'cleaveC') {
        // 场景级横劈（群伤刀 = 场景里劈一次 + 敌人依次受伤——
        // 依次受伤由 core aoe 逐敌伤害拍白送，施术拍只演那一记横贯巨刀光）
        const foes = deps.allEnemies?.() ?? targets;
        const flareJob = cardFlare(ctx, deps, { color: prm.core, ms: 240, scale: 1.5 });
        if (!foes.length) { await flareJob; notify(); return; }
        let xMin = Infinity, xMax = -Infinity, ay = 0, az = 0;
        for (const u of foes) {
          const a = deps.unitAnchor(u);
          xMin = Math.min(xMin, a.x); xMax = Math.max(xMax, a.x);
          ay += a.y; az += a.z;
        }
        ay /= foes.length; az /= foes.length;
        // 弦全宽（moonArc 的 x 两端 = 弧心 ± spanW/2）：敌阵两端各探 spanExtra——
        // 够长优先；高阶劈探出更大（链路差异维度之一）
        const spanW = Math.max(46, (xMax - xMin) + (prm.spanExtra ?? 20));
        const cleaveMs = prm.cleaveMs ?? 225;
        const windup = startPose(ctx, actor, DRAW);
        await Promise.all([flareJob, windup?.to(ctx, 'cut')]);
        ctx.spawn(c => windup?.to(c));
        // 劈落瞬间一记微震（高阶才有：强力劈 0.8 / 裂空劈 1.3——链路差异维度之二）
        if (prm.cleaveShake) {
          ctx.spawn(async (c) => {
            await c.wait(cleaveMs * 0.55);
            deps.shake?.impulse?.(prm.cleaveShake);
          });
        }
        // 全局大刀光 = 场景内 3D 弯月（一面实刃一面虚影，左→右出现-消失）；
        // 伤害拍的命中斩痕（damageFx slash）不在本层，两层不重复
        await moonArcSweep(ctx, deps, {
          at: { x: (xMin + xMax) / 2, y: ay, z: az },
          spanW, ms: cleaveMs,
          color: prm.sweepColor ?? [0.55, 0.68, 0.95],
          hot: prm.moonHot ?? [3.6, 3.9, 4.8],
        });
        notify();
        return;
      }

      if (mode === 'slash') {
        const flareJob = cardFlare(ctx, deps, { color: prm.core, ms: 190, scale: 1.3 });
        // 斩链先在展示位进阶，再结算伤害。这里让观众看清新卡，出刃由伤害拍接手。
        if (def?.battlePromotesTo) {
          await flareJob;
          notify();
          return;
        }
        const motion = startPose(ctx, actor, DRAW);
        await Promise.all([flareJob, motion?.to(ctx, 'cut')]);
        const from = deps.playerAnchor?.() ?? origin;
        const recover = ctx.spawn(c => motion?.to(c));
        await Promise.all(targets.map(u => drawCut(ctx, deps, from, deps.unitAnchor(u))));
        notify();
        await recover.promise;
        return;
      }

      // self：刀光绕身一记（随机斜率——舞刀读感）+ 可选磨刀火星
      await cardFlare(ctx, deps, { color: prm.core, ms: 230, scale: 1.4 });
      const player = deps.playerUnit?.();
      if (player) {
        await slashSweep(ctx, deps, {
          at: deps.unitAnchor(player),
          angle: (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.7),
          ms: 320, scale: 0.85,
          color: [0.95, 0.99, 1.1], fringe: [0.5, 0.7, 1.5],
          yOff: 0.9,
        });
        if (prm.grindSparks) {
          const feet = deps.unitFeet(player);
          deps.particles?.spawn?.(feet.x, feet.y + 3, {
            color: 0xffc27a, count: 12, speed: 9, size: 0.5, ttl: 0.6, gravity: -16, z: feet.z,
          });
        }
      }
      notify();
    };
  },
};
