// 不动槽位。三种步法都在真实触碰的一拍交给受击剧本，前后脚跟着同一条路径踏水。
import { startPose } from '../../../animator/PoseMixer.js';
import { THRUST, SHOULDER, KNIFE, MARCH } from '../../../animator/palaceSteps.js';
import { SWORD } from '../../../animator/palaceSockets.js';
import { contactPath, pawPrint } from '../../approach.js';
import { beat, brushes, ramp } from '../../unitInk.js';
import { playEdgeSurge } from './fxPieces.js';

export function stepFor(src) {
  return src._defId === 'knightCommander' ? THRUST : src.bodyType === 'rogue' ? KNIFE
    : src.bodyType === 'guard' ? SHOULDER : null;
}

function point(clip) {
  return clip === THRUST ? SWORD : clip === KNIFE ? [0.18, 0.38] : [0.18, 0.57];
}

export function palaceEdge(ctx, src, clip) {
  const { socket, ink, shine } = brushes(ctx, src);
  const thrust = clip === THRUST, slash = clip === KNIFE;
  const color = thrust ? 0xffcf84 : slash ? 0xcea3db : 0xa1ceea;
  const mount = socket(...point(clip), 0.044);
  const hot = shine(mount, color, thrust ? 0.41 : 0.26);
  const blade = ink(mount, p => {
    p.star(0, 0, thrust ? 0.063 : 0.046, 0xfff6da);
    if (thrust) {
      for (const d of [-1, 1]) {
        p.stroke([[-0.068, 0], [0.038, d * 0.004], [0.271, d * 0.005 - 0.042]], 0.011, 0xffefd9, 1);
        p.stroke([[0.024, d * 0.043], [0.373, d * 0.037], [0.742, d * 0.056]], 0.008, color, 1);
      }
    } else if (slash) {
      p.stroke([[-0.19, 0.26], [-0.18, 0.14], [-0.14, 0.07], [-0.022, -0.01], [0.17, -0.054]],
        0.024, color, 1);
    } else {
      p.arc(0.15, 0.017, color, 1.4, 3.4, 0.88);
    }
  });
  const at = clip.marks.contact;
  return ms => {
    const k = beat(ms, at - 127, at - 7, at + 118);
    blade.material.opacity = k;
    blade.scale.setScalar(0.5 + 0.5 * ramp(ms, at - 117, at));
    if (slash) blade.rotation.z = 1.38 - 2.39 * ramp(ms, at - 67, at + 59);
    hot(k * 0.88);
  };
}

export const palaceMelee = {
  async approach(ctx, deps, { src, unit, ux, tier }) {
    const clip = stepFor(src);
    const duration = tier === 'rapid' ? 0.78 : 1;
    const path = contactPath(deps.renderCamera, src, unit, point(clip), [0.75, 0.51], 0.78);
    const action = startPose(ctx, src, clip, {
      direction: ux, lane: 'approach', path, onFrame: palaceEdge(ctx, src, clip),
      onCue(name, ms) {
        if (name === 'contact') return;
        const stride = name === 'push';
        if (stride) deps.sound?.('air', { rate: clip === KNIFE ? 1.38 : 0.88, volume: 0.81, pan: 0.26 });
        if (name === 'plant') deps.sound?.('steel', { rate: 0.76, volume: 0.72, pan: -0.21 });
        pawPrint(deps, src, path, clip.sample(ms).travel, clip === KNIFE ? 0.43 : stride ? 0.83 : 0.69);
      },
    });
    await action?.to(ctx, 'contact', clip.marks.contact * duration);
    return { action, duration, rapid: tier === 'rapid' };
  },
  recover(ctx, deps, { lunge }) {
    const { action, duration } = lunge;
    if (action) return action.to(ctx, action.clip.duration, (action.clip.duration - action.ms) * duration);
  },
};

// 召集时沿后廊入列。直接接入的观战快照由 settleSpawns 摆正，不重放列队。
export async function enterCourt(ctx, deps, unit) {
  const path = { x: 5.4, z: -11.7 };
  const action = startPose(ctx, unit, MARCH, {
    lane: 'approach', path,
    onCue(name, ms) {
      if (name === 'salute') {
        playEdgeSurge(unit, 0xe3b677, { durMs: 260 });
        deps.sound?.('catch', { pan: unit.position.x / 97, rate: 0.97, volume: 0.6 });
        return;
      }
      deps.sound?.(name === 'march' ? 'boot' : 'heel', { rate: 0.74, pan: unit.position.x / 101 });
      pawPrint(deps, unit, path, MARCH.sample(ms).travel, 0.55);
    },
  });
  await action?.to(ctx);
}
