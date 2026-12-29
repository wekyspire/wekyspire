// 第一章的静场。先有动作才呼出雾。这里的呼气、落肩与抬耳不会占用演出轨或延长回合。
// 一个间歇对应一口气，留足空白；主动的出手、受击和脚本随时可以将其打断。
import { poseClip } from './PoseMixer.js';

const brace = poseClip('收肩呵气', [
  [0],
  [540, { twist: 0.047, nod: -0.068, arm: 0.024, stretch: 0.014 }],
  [875, { twist: 0.055, nod: -0.055, arm: 0.029, stretch: 0.011 }],
  [1340, { bend: 0.041, crouch: 0.016, nod: 0.083, arm: 0.012 }, 'out'],
  [1730, { bend: 0.028, crouch: 0.018, nod: 0.068, arm: -0.005 }],
  [2330],
], { breath: 885 });

const scent = poseClip('抬鼻辨风', [
  [0],
  [330, { bend: -0.036, twist: -0.066, crouch: 0.031, nod: -0.12, flare: -0.37 }],
  [715, { twist: 0.092, nod: 0.143, flare: 0.49, jaw: 0.18 }],
  [896, { nod: 0.097, flare: 0.18, jaw: 0.21 }],
  [1130, { nod: 0.12, flare: 0.67, jaw: 0.1 }],
  [1590, { nod: -0.052, bend: -0.026, crouch: 0.015, flare: -0.28, jaw: 0.32 }],
  [2180],
], { breath: 1125 });

const look = poseClip('听见动静', [
  [0],
  [335, { twist: -0.092, nod: -0.19, flare: -0.47 }, 'out'],
  [631, { nod: -0.131, flare: 0.24 }],
  [862, { nod: -0.179, crouch: 0.02, flare: 0.34 }],
  [1190, { nod: 0.068, crouch: 0.05, flare: -0.18 }],
  [1780],
], { breath: 891 });

const bubble = poseClip('凝胶翻涌', [
  [0],
  [438, { width: 0.058, stretch: -0.072, twist: 0.115 }],
  [570, { width: -0.065, stretch: 0.098, twist: -0.014, bend: -0.052 }, 'out'],
  [780, { width: 0.043, stretch: -0.033, bend: 0.027 }],
  [1050, { width: -0.016, stretch: 0.019 }],
  [1400],
]);

// 嘴与盔缝取自原画，坐标与 UnitObject.bodyAnchor 一致。右列是常态下的雾长（身高比）。
export const WOLF_MUZZLE = [0.243, 0.42];
export function winterPose(unit) {
  if (unit.side === 'player') return { clip: brace, mouth: [0.624, 0.87], length: 0.48 };
  switch (unit._defId) {
    case 'remi': return { clip: look, mouth: [0.955, 0.535], length: 0.44 };
    case 'snowwolf': return { clip: scent, mouth: WOLF_MUZZLE, length: -0.68 };
    case 'kardas': return { clip: scent, mouth: [0.062, 0.692], length: -0.56 };
    case 'hedgehog': return { clip: scent, mouth: [0.066, 0.466], length: -0.31 };
    case 'youngRakshasa': return { clip: scent, mouth: [0.056, 0.656], length: -0.33 };
    case 'slime': case 'bigSlime': case 'slimelet': case 'mossBall': return { clip: bubble };
    default: return null;
  }
}
