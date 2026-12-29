import { poseClip } from './PoseMixer.js';

// 与首领的落点相差一小拍。头盔先抬起，护臂迎风，再在闸门落定后踏回原位。
export const FACE_GATE = poseClip('迎风架臂', [
  [0],
  [145, { twist: 0.071, arm: 0.047, nod: -0.135, step: 0.016 }],
  [246, { crouch: 0.105, bend: 0.127, twist: -0.293, arm: 0.138, step: -0.045, nod: 0.088 }, 'out'],
  [407, { crouch: 0.065, bend: 0.084, twist: -0.221, arm: 0.119, nod: -0.025 }],
  [505, { crouch: 0.089, twist: -0.17, arm: 0.092, step: -0.023, nod: 0.014 }],
  [731],
]);

// 亮相的 impact 只是光、声势及环境反馈的落点，不发伤害指令。
export const KARDAS = poseClip('卡达斯·引雷', [
  [0],
  [270, { step: -0.023, crouch: 0.09, nod: -0.215, bend: -0.06, jaw: -0.54, twist: -0.11 }],
  [409, { step: -0.052, stretch: 0.02, bend: 0.03, nod: 0.31, jaw: 1, twist: 0.1 }, 'out'],
  [548, { step: -0.049, nod: 0.22, jaw: 0.86, twist: 0.07 }],
  [646, { step: -0.05, nod: 0.29, jaw: 0.93, twist: 0.12 }],
  [868, { step: -0.03, crouch: 0.04, nod: -0.08, jaw: 0.17 }],
  [1160],
], { impact: 356, echo: 613 });

export const PYRO = poseClip('燃焰术士·卷焰', [
  [0],
  [282, { nod: -0.11, bend: -0.09, twist: 0.23, crouch: 0.056, flare: -0.5 }],
  [454, { lift: 0.089, stretch: 0.042, bend: 0.048, twist: -0.25, flare: 1 }, 'out'],
  [716, { lift: 0.054, yaw: -0.042, nod: 0.057, flare: 0.67 }],
  [953, { crouch: 0.032, flare: -0.26 }, 'in'],
  [1194],
], { impact: 423, embers: 722 });

export const MEFM = poseClip('MEFM-1·校准', [
  [0],
  [147, { crouch: 0.118, pitch: -0.09, step: -0.013 }, 'in'],
  [221, { crouch: 0.067, pitch: 0.01, step: -0.014 }, 'out'],
  [290, { crouch: 0.092, twist: 0.05 }],
  [478, { crouch: -0.026, pitch: 0.025, twist: 0.092, yaw: 0.062 }, 'out'],
  [773, { crouch: -0.021, twist: -0.03, yaw: -0.06 }],
  [929, { crouch: 0.021, pitch: -0.032 }, 'out'],
  [1146],
], { boot: 147, impact: 460, lock: 772 });

export const PANGOLIN = poseClip('穿山甲王·扣甲', [
  [0],
  [224, { crouch: 0.073, yaw: -0.091, flare: 0.57 }],
  [445, { step: 0.036, flare: 1, yaw: 0.05, pitch: -0.115, nod: 0.057 }],
  [572, { step: -0.086, flare: -0.28, stretch: -0.088, width: 0.035, pitch: 0.08 }, 'in'],
  [694, { step: -0.064, crouch: 0.053, flare: 0.28, yaw: -0.064 }, 'out'],
  [809, { step: -0.04, crouch: 0.017, flare: -0.12 }],
  [1148],
], { scales: 164, impact: 564 });

export const SOURCE = poseClip('腐败之源·渗流', [
  [0],
  [301, { stretch: -0.086, width: -0.014, flare: -0.83, bend: 0.04 }],
  [532, { stretch: 0.032, width: 0.05, flare: 0.75, bend: -0.083 }, 'out'],
  [823, { stretch: -0.019, width: 0.021, flare: 1, bend: -0.04 }],
  [1220],
], { sap: 246, impact: 524 });
