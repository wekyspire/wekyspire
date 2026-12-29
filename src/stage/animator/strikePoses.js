// 出手轨道。travel 按本次攻击的步幅和地面方向换算，step 是身体相对支撑脚的移动。
// 均按朝右的正方向写，爪击的转腰和臂弯有两种独立的出手姿态。
import { poseClip } from './PoseMixer.js';

const shell = poseClip('顶甲', [
  [0],
  [81, { travel: -0.14, nod: 0.18, bend: -0.075, crouch: 0.092, width: 0.08 }, 'out'],
  [154, { travel: 0.82, roll: 0.089, nod: 0.13, bend: 0.13, stretch: 0.045 }, 'in'],
  [171, { travel: 1, roll: 0.109, nod: 0.08, bend: 0.17, crouch: 0.037 }],
  [232, { travel: 0.71, roll: -0.054, nod: -0.13, bend: -0.07, lift: 0.04 }],
  [324, { travel: 0.05, crouch: 0.072, bend: 0.044 }],
  [388],
], { contact: 171 });
const beast = poseClip('蹬扑', [
  [0],
  [71, { travel: -0.16, twist: -0.17, crouch: 0.11, bend: -0.111, nod: 0.06 }, 'out'],
  [147, { travel: 0.8, lift: 0.06, twist: 0.18, bend: 0.13, roll: 0.066 }, 'in'],
  [168, { travel: 1, roll: 0.125, bend: 0.15, twist: 0.28, nod: 0.08, jaw: 0.48 }],
  [221, { travel: 0.8, bend: 0.16, crouch: 0.109, twist: 0.21 }],
  [317, { travel: 0.08, lift: 0.018, bend: -0.046, nod: -0.094 }, 'out'],
  [376],
], { contact: 168 });
const gel = poseClip('挤撞', [
  [0], [80, { travel: -0.14, stretch: -0.22, width: 0.17, roll: -0.087 }, 'out'],
  [128, { travel: 0.55, lift: 0.124, stretch: 0.17, width: -0.09, roll: 0.12 }, 'in'],
  [165, { travel: 1, stretch: -0.14, width: 0.13, bend: 0.088 }],
  [200, { travel: 0.85, stretch: -0.21, width: 0.175 }],
  [272, { travel: 0.21, lift: 0.083, roll: -0.11, stretch: 0.095 }],
  [327, { stretch: -0.065, width: 0.062 }],
  [387],
], { contact: 165 });
const flight = poseClip('俯冲', [
  [0], [87, { travel: -0.155, lift: 0.39, roll: -0.21, yaw: 0.2, width: 0.098 }, 'out'],
  [171, { travel: 1, lift: -0.065, roll: 0.32, stretch: 0.1, nod: 0.13 }, 'in'],
  [238, { travel: 0.57, lift: 0.135, yaw: -0.25, roll: -0.13 }, 'out'],
  [308, { travel: -0.05, lift: 0.067, roll: -0.096 }],
  [383],
], { contact: 171 });

// 宫廷武备。向前方向由动作轨传入，手臂按立绘自身的持械侧运动。
const guard = poseClip('宫卫·进步刺', [
  [0], [86, { travel: -0.085, crouch: 0.063, twist: -0.27, arm: -0.041, bend: -0.06 }, 'out'],
  [154, { travel: 0.74, twist: 0.11, bend: 0.107, arm: 0.043 }, 'in'],
  [182, { travel: 1, crouch: 0.061, twist: 0.21, bend: 0.141, arm: 0.061, nod: -0.071 }],
  [236, { travel: 0.88, bend: 0.112, arm: 0.049, crouch: 0.052 }],
  [312, { travel: 0.32, twist: -0.19, arm: -0.016, crouch: 0.02 }, 'out'],
  [401],
], { contact: 182 });
const rogue = poseClip('便衣·错身割', [
  [0], [52, { travel: -0.11, twist: -0.3, crouch: 0.115, roll: -0.095 }, 'out'],
  [128, { travel: 1, twist: 0.29, roll: 0.129, bend: 0.19, nod: -0.11, crouch: 0.071 }, 'in'],
  [185, { travel: 0.89, twist: 0.47, lift: 0.055, bend: 0.11, roll: 0.036 }],
  [246, { travel: 0.16, twist: -0.22, lift: 0.073, roll: -0.089 }, 'out'],
  [296, { travel: -0.03, crouch: 0.047 }], [358],
], { contact: 128 });
const moth = poseClip('鳞翅·掠地', [
  [0], [63, { flare: 0.91, lift: 0.17, travel: -0.08, roll: -0.15 }, 'out'],
  [114, { flare: -0.12, lift: 0.11, travel: 0.47, roll: 0.095 }],
  [165, { flare: -0.74, travel: 1, roll: 0.19, bend: 0.099 }, 'in'],
  [241, { flare: 0.85, lift: 0.113, travel: 0.61, yaw: -0.18 }],
  [326, { flare: -0.51, lift: 0.092, travel: -0.051, roll: -0.09 }], [418],
], { contact: 165 });
export const STRIKES = { shell, beast, gel, flight, guard, rogue, moth };

export const RAKE = poseClip('罗刹·劈爪', [
  [0], [61, { travel: -0.07, twist: -0.36, lift: 0.065, bend: -0.08, arm: -0.08 }, 'out'],
  [115, { travel: 1, twist: 0.43, bend: 0.195, roll: 0.079, nod: 0.056, arm: 0.069 }, 'in'],
  [154, { travel: 0.78, twist: 0.34, bend: 0.181, crouch: 0.089, arm: 0.038 }],
  [234],
], { contact: 115 });

export const RIP = poseClip('罗刹·挑爪', [
  [0], [43, { travel: -0.06, twist: 0.29, crouch: 0.091, bend: 0.072, arm: -0.046 }, 'out'],
  [97, { travel: 1, twist: -0.33, bend: 0.152, lift: 0.098, nod: -0.087, arm: 0.103 }, 'in'],
  [151, { travel: 0.65, lift: 0.145, twist: -0.39, arm: 0.075, bend: -0.084 }],
  [210, { crouch: 0.07, twist: -0.082 }],
  [244],
], { contact: 97 });
