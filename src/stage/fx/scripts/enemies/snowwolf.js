import { startPose } from '../../../animator/PoseMixer.js';
import { wolfSpring, wolfSnap, wolfFinish, wolfRetreat } from '../../../animator/houndPoses.js';
import { WOLF_MUZZLE } from '../../../animator/winterPoses.js';
import { contactPath, pawPrint } from '../../approach.js';

const remaining = new WeakMap();
export function beginHunt(src, count = 1) { remaining.set(src, count); }

export const snowwolfRush = {
  async approach(ctx, deps, { src, unit, ux }) {
    const left = Math.max(0, (remaining.get(src) ?? 1) - 1);
    remaining.set(src, left);
    const prev = src.motion.track('approach');
    const close = prev?.clip === wolfRetreat && prev.value.travel > 0.52;
    const clip = close ? (left ? wolfSnap : wolfFinish) : wolfSpring;
    const path = prev?.path ?? contactPath(deps.renderCamera, src, unit, WOLF_MUZZLE, [0.75, 0.53], 0.8);
    const action = startPose(ctx, src, clip, {
      lane: 'approach', direction: ux, blendMs: prev ? 47 : 0, path,
      onCue(name, ms) {
        if (name === 'contact') return;
        const spring = name === 'spring';
        if (spring) deps.sound?.('air', { pan: close ? -0.27 : 0.23, rate: close ? 1.29 : 0.81, volume: close ? 0.51 : 0.81 });
        pawPrint(deps, src, path, clip.sample(ms).travel, spring ? (close ? 0.36 : 1.1) : 0.72);
      },
    });
    await action?.to(ctx, 'contact');
    return { action, last: left === 0, rapid: left > 0 };
  },
  async recover(ctx, deps, { src, ux, lunge }) {
    const { action, last } = lunge;
    if (!action) return;
    await action.to(ctx);
    if (ctx.killed || src.motion.track('approach') !== action) return;
    const options = {
      lane: 'approach', direction: ux, path: action.path,
      onCue() { pawPrint(deps, src, action.path, 0, 0.89); },
    };
    // 连击间的退步由舞台时钟接管，下一口从当下姿态衔接。若后续伤害被取消也能自行退回。
    if (!last) src.motion.play(wolfRetreat, options);
    else await startPose(ctx, src, wolfRetreat, options)?.to(ctx);
  },
};
