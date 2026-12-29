// 瑞米在 370ms 撞上目标，回程有两次落爪。离地用 lift，影子和读数仍留在脚下。
// travel 只负责沿两人连线的距离，用槽位实距决定步长。
import { poseClip } from './PoseMixer.js';

export const foxRush = poseClip('伏身扑击', [
  [0],
  [75, { travel: -0.016, nod: -0.064, flare: -0.31, crouch: 0.052 }],
  [170, { travel: -0.026, nod: 0.118, crouch: 0.127, width: 0.069, stretch: -0.084, flare: 0.57 }],
  [229, { travel: 0.153, lift: 0.14, roll: -0.085, width: 0.094, bend: 0.072, stride: 0.78, flare: 0.84 }, 'in'],
  [293, { travel: 0.53, lift: 0.26, roll: 0.068, bend: 0.104, width: 0.081, stride: 1, flare: 0.53 }, 'linear'],
  [352, { travel: 0.954, lift: 0.19, roll: 0.111, bend: 0.089, nod: 0.12, stride: 0.63, flare: 0.04 }, 'linear'],
  [370, { travel: 1, lift: 0.145, roll: 0.105, width: -0.053, bend: 0.027, nod: 0.106, flare: -0.45 }],
  [404, { travel: 0.96, lift: 0.14, crouch: 0.048, nod: -0.093, flare: -0.59 }],
  [479, { travel: 0.697, lift: 0.31, roll: -0.22, bend: -0.095, nod: -0.14, stride: -0.8, flare: 0.04 }],
  [565, { travel: 0.412, lift: 0.03, roll: -0.052, nod: -0.089, stride: -0.53, flare: 0.52 }, 'in'],
  [592, { travel: 0.343, crouch: 0.107, stretch: -0.064, width: 0.048, flare: 0.29 }],
  [660, { travel: 0.165, lift: 0.114, nod: -0.092, roll: -0.11, stride: -0.55, flare: -0.24 }],
  [736, { travel: 0, crouch: 0.062, nod: 0.082, flare: -0.42 }],
  [810],
], { spring: 170, contact: 370, paw: 581, land: 736 });

export const watchFox = poseClip('侧身让道', [
  [0], [153, { twist: -0.14, nod: 0.07, step: -0.018, arm: 0.025 }],
  [335, { twist: 0.14, nod: -0.035, arm: 0.018 }],
  [607, { twist: 0.065, nod: 0.07 }], [803],
]);

export const startle = poseClip('受惊竖耳', [
  [0], [104, { crouch: 0.092, twist: -0.13, nod: -0.11, flare: -0.58 }, 'out'],
  [225, { nod: -0.23, flare: 0.28, stretch: 0.042 }],
  [510, { nod: -0.11, flare: -0.097 }], [790],
]);
