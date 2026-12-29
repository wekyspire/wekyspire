import { startPose } from '../animator/PoseMixer.js';
import { foxRush, watchFox } from '../animator/companionPoses.js';
import { contactPath, pawPrint } from './approach.js';

export const companionRush = {
  async approach(ctx, deps, { src, ux, unit }) {
    const path = contactPath(deps.renderCamera, src, unit, [0.955, 0.535], [0.3, 0.5], 0.77);
    const knight = deps.playerUnit?.();
    if (knight && !knight._dead && !knight.motion.active) knight.motion.play(watchFox, { lane: 'react' });
    const action = startPose(ctx, src, foxRush, {
      direction: ux, lane: 'approach', path,
      onCue(name, ms) {
        if (name === 'contact') return;
        if (name === 'spring') deps.sound?.('air', { pan: -0.29, rate: 1.5, volume: 0.57 });
        if (name === 'land') src.rest?.cue(0.77);
        pawPrint(deps, src, path, foxRush.sample(ms).travel, name === 'spring' ? 0.68 : 0.48);
      },
    });
    await action?.to(ctx, 'contact');
    return action;
  },
  recover(ctx, deps, { lunge }) { return lunge?.to(ctx); },
};
