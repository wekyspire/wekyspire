import { poseClip } from './PoseMixer.js';

// 压低前肩，先探爪后合颚。收势与下一口共用落脚姿势，三击只越过战线一次。
const brace = { travel: 0.853, crouch: 0.099, nod: 0.113, width: 0.034, twist: -0.086, flare: 0.41 };
export const wolfSpring = poseClip('踏雪扑咬', [
  [0],
  [76, { travel: -0.012, nod: -0.053, flare: 0.39, twist: -0.146 }],
  [134, { travel: -0.025, crouch: 0.116, bend: 0.077, width: 0.062, stretch: -0.07, flare: -0.36 }],
  [187, { travel: 0.108, lift: 0.086, roll: -0.098, stride: 0.74, width: 0.077, jaw: 0.4, flare: -0.69 }, 'in'],
  [277, { travel: 0.49, lift: 0.218, roll: -0.04, stride: 0.97, width: 0.102, jaw: 1, flare: -0.38 }, 'linear'],
  [348, { travel: 0.909, lift: 0.133, roll: 0.076, nod: -0.13, stride: 0.91, jaw: 0.95, flare: 0.34 }, 'linear'],
  [376, { travel: 1, lift: 0.064, roll: 0.081, bend: 0.054, nod: -0.072, jaw: 0.46, stride: 0.66, flare: 0.58 }],
  [414, { travel: 0.963, roll: 0.041, bend: 0.119, nod: 0.151, crouch: 0.061, twist: 0.088, flare: 0.74 }],
  [501, brace],
], { spring: 134, contact: 376, paw: 414 });

export const wolfSnap = poseClip('侧头追咬', [
  [0, brace],
  [64, { travel: 0.816, twist: -0.227, nod: 0.067, jaw: 0.52, flare: 0.036, crouch: 0.053 }],
  [98, { travel: 0.905, lift: 0.051, twist: -0.11, nod: -0.11, roll: -0.076, jaw: 0.93, stride: -0.75, flare: -0.26 }, 'in'],
  [137, { travel: 1, lift: 0.062, twist: 0.263, nod: -0.21, jaw: 0.32, width: 0.029, stride: -0.93, flare: -0.47 }],
  [198, { travel: 0.932, twist: 0.16, nod: 0.071, roll: 0.064, crouch: 0.06, flare: 0.088 }],
  [247, brace],
], { spring: 64, contact: 137, paw: 198 });

export const wolfFinish = poseClip('顿足撕扯', [
  [0, brace],
  [89, { travel: 0.773, nod: -0.241, twist: 0.164, jaw: 0.81, flare: -0.32 }],
  [131, { travel: 0.873, lift: 0.137, nod: -0.207, bend: 0.096, jaw: 1, stride: 0.69, flare: -0.56 }, 'in'],
  [178, { travel: 1.032, lift: 0.068, roll: 0.113, bend: 0.082, nod: 0.08, jaw: 0.23, stride: 1, flare: 0.29 }],
  [222, { travel: 1, crouch: 0.097, bend: 0.127, twist: -0.21, nod: 0.184, stride: 0.34, flare: 0.77 }],
  [291, brace],
], { spring: 89, contact: 178, paw: 222 });

export const wolfRetreat = poseClip('蹬地退回', [
  [0, brace],
  [48, { ...brace, crouch: 0.108, nod: -0.06 }],
  [122, { travel: 0.571, lift: 0.153, roll: 0.092, nod: -0.172, stride: -0.89, flare: -0.05 }, 'in'],
  [211, { travel: 0.196, lift: 0.11, roll: -0.089, width: 0.079, stride: -0.7, flare: -0.56 }, 'linear'],
  [276, { travel: 0, crouch: 0.103, width: 0.043, nod: 0.113, flare: -0.08 }],
  [335, { nod: -0.11, flare: 0.28 }], [408],
], { land: 276 });
