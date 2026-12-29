import { poseClip } from './PoseMixer.js';

// 右手甲撤回，腰先拧向持剑侧，压脚前送。拳锋在 contact，回身时手甲比肩晚收。
export const PUNCH = poseClip('直拳', [
  [0],
  [94, { step: -0.034, bend: -0.086, twist: 0.34, nod: 0.087, crouch: 0.076, arm: -0.064, elbow: 0.71 }, 'out'],
  [146, { step: 0.061, bend: 0.093, twist: -0.08, crouch: 0.047, arm: 0.016, elbow: 1.47 }, 'in'],
  [182, { step: 0.137, bend: 0.237, twist: -0.33, nod: -0.124, arm: 0.136, elbow: 1.75, pitch: -0.061 }, 'out'],
  [218, { step: 0.12, bend: 0.156, twist: -0.27, nod: 0.014, crouch: 0.041, arm: 0.11, elbow: 1.65 }],
  [318, { step: 0.016, bend: -0.016, twist: 0.038, crouch: 0.02, arm: 0.022, elbow: 0.53 }],
  [371],
], { ready: 94, contact: 182 });

// 架臂。左脚抵地，右手举到面前，让交叉的冷光落在护腕上。
export const GUARD = poseClip('架臂', [
  [0],
  [77, { crouch: 0.102, bend: 0.075, nod: 0.157, twist: -0.18, arm: -0.016, elbow: 0.88 }, 'out'],
  [137, { step: 0.018, crouch: 0.067, bend: 0.139, twist: 0.31, nod: -0.118, arm: 0.113, elbow: 2.27 }, 'out'],
  [209, { step: 0.012, crouch: 0.076, bend: 0.124, twist: 0.26, nod: -0.035, arm: 0.092, elbow: 2.16 }],
  [385],
], { lock: 137 });

// 蓄势时露出左肩，转正的同时挥下。出手与命中分开，弧刃飞行期间肩膀已经开始回收。
export const DRAW = poseClip('出刃', [
  [0],
  [108, { step: -0.032, bend: -0.138, twist: 0.48, nod: 0.117, arm: 0.038, elbow: 1.27, crouch: 0.055 }, 'out'],
  [161, { step: 0.038, bend: 0.065, twist: -0.18, arm: 0.126, elbow: 1.83, lift: 0.031 }, 'in'],
  [211, { step: 0.106, roll: 0.055, bend: 0.197, twist: -0.46, arm: 0.07, elbow: 1.3, crouch: 0.096, nod: -0.096 }, 'out'],
  [296, { step: 0.081, bend: 0.151, twist: -0.27, arm: -0.019, elbow: 0.37, crouch: 0.071, nod: 0.048 }],
  [429],
], { draw: 108, cut: 161 });

export const THROW = poseClip('掷火', [
  [0],
  [89, { crouch: 0.06, bend: -0.115, twist: 0.37, arm: 0.068, elbow: 1.28, nod: 0.135 }, 'out'],
  [154, { step: 0.054, bend: 0.114, twist: -0.28, arm: 0.145, elbow: 1.77, nod: -0.12, pitch: -0.13 }, 'in'],
  [197, { step: 0.06, bend: 0.052, twist: -0.37, arm: 0.107, elbow: 1.62, nod: 0.09, pitch: -0.04 }, 'out'],
  [277, { step: -0.008, crouch: 0.041, bend: -0.034, twist: -0.08, arm: 0.012, elbow: 0.59 }],
  [357],
], { release: 154 });
