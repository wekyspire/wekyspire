// 宫廷近身步法。travel 只移动战线槽位下面的骨架，落剑后原路退回，换手不会改快照坐标。
// 甲胄步重，脚跟先刹。短刃藏在下侧，抬臂的一瞬才松开蓄势。
import { poseClip } from './PoseMixer.js';

export const THRUST = poseClip('骑士长·亲征', [
  [0], [89, { travel: -0.027, arm: 0.078, twist: -0.24, crouch: 0.061, stride: -0.55, nod: -0.09 }],
  [198, { travel: 0.53, bend: 0.106, arm: 0.049, lift: 0.048, stride: 0.72, twist: 0.172 }, 'in'],
  [279, { travel: 1, step: 0.027, roll: 0.062, arm: -0.042, bend: 0.186, crouch: 0.104, twist: 0.128, stride: -0.69 }, 'out'],
  [332, { travel: 1.008, roll: 0.058, arm: -0.049, bend: 0.178, crouch: 0.112, stride: -0.65, nod: 0.037 }],
  [414, { travel: 0.91, twist: -0.178, crouch: 0.095, arm: -0.025, stride: 0.38 }],
  [551, { travel: 0.24, bend: -0.037, twist: -0.17, lift: 0.062, arm: 0.068, stride: 0.41 }],
  [632, { travel: 0.01, arm: 0.054, crouch: 0.086, stride: -0.52 }, 'out'], [741],
], { push: 89, plant: 238, contact: 279, land: 632 });

export const SHOULDER = poseClip('压阵', [
  [0], [77, { travel: 0.042, twist: -0.223, crouch: 0.094, arm: 0.048, stride: -0.68 }],
  [147, { travel: 0.57, bend: 0.191, arm: 0.065, stride: 0.41, lift: 0.055 }, 'in'],
  [209, { travel: 1, arm: 0.084, bend: 0.216, twist: 0.286, crouch: 0.076, stride: -0.53 }, 'out'],
  [284, { travel: 0.91, twist: -0.11, arm: -0.052, crouch: 0.109, stride: 0.54 }],
  [382, { travel: 0.36, roll: -0.069, bend: -0.06, lift: 0.073, arm: -0.036, stride: 0.34 }],
  [471, { travel: 0.01, crouch: 0.075, stride: -0.27 }, 'out'], [557],
], { push: 77, contact: 209, land: 471 });

export const KNIFE = poseClip('檐下短刃', [
  [0], [67, { travel: 0.12, crouch: 0.137, bend: 0.3, yaw: -0.32, stride: -0.63, flare: 0.73 }],
  [149, { travel: 0.83, bend: 0.238, twist: 0.08, lift: 0.041, stride: 0.76, flare: 0.98 }, 'in'],
  [183, { travel: 1, roll: 0.094, bend: 0.109, twist: 0.38, stride: 0.44, flare: 0.66 }],
  [226, { travel: 0.99, arm: 0.076, bend: 0.148, lift: 0.048, twist: 0.21, flare: 0.32 }],
  [317, { travel: 0.58, yaw: -0.34, twist: -0.232, crouch: 0.115, stride: -0.66, flare: -0.53 }],
  [406, { travel: 0.036, crouch: 0.07, bend: 0.06, stride: 0.39, flare: 0.38 }, 'out'], [513],
], { push: 67, contact: 183, land: 406 });

export const MARCH = poseClip('侍从·入列', [
  [0, { travel: 1, lift: 0.03, stride: 0.62, bend: -0.107, arm: 0.046 }],
  [98, { travel: 0.55, crouch: 0.051, bend: -0.102, arm: 0.052, stride: -0.52 }],
  [185, { travel: 0.2, bend: -0.07, lift: 0.046, twist: 0.132, stride: 0.59 }],
  [258, { crouch: 0.066, arm: 0.071, twist: 0.11, stride: -0.33 }],
  [383, { crouch: 0.115, arm: 0.054, bend: -0.133, nod: -0.151 }],
  [478, { crouch: 0.108, bend: -0.112, nod: -0.111 }], [664],
], { march: 98, plant: 258, salute: 383 });
