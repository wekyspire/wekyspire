// 房间动作和战斗共用身体通道。长停姿由末帧托住，换动作时沿用上一次重心。
import { poseClip } from './PoseMixer.js';

const warm = { crouch: 0.052, bend: 0.115, nod: 0.08, arm: 0.046, elbow: 2.15, twist: -0.08 };
const ready = { crouch: 0.045, twist: -0.14, bend: 0.033, arm: 0.036, elbow: 0.96 };
const down = { crouch: 0.12, stretch: -0.045, nod: -0.11, flare: 0.26 };

export const ROOM_POSES = {
  idle: poseClip('归位', [[0], [300]]),
  listen: poseClip('偏头', [[0], [260, { twist: 0.14, nod: -0.12, bend: 0.035 }], [710, { twist: 0.09, nod: -0.046 }], [1240]]),
  rain: poseClip('檐下听雷', [[0], [165, { crouch: 0.043, arm: 0.037, twist: -0.09 }],
    [493, { bend: -0.071, nod: -0.147, twist: 0.198, arm: 0.026, elbow: 0.66 }],
    [1130, { bend: -0.044, nod: -0.122, twist: 0.142 }], [1710]]),
  warm: poseClip('伸手向火', [[0], [255, { bend: 0.048, twist: -0.08, arm: 0.03, elbow: 0.73 }],
    [560, { ...warm, nod: 0.15, arm: 0.06, elbow: 2.21 }], [920, warm]]),
  rest: poseClip('烤暖护腕', [[0, warm],
    [240, { bend: 0.19, crouch: 0.113, arm: 0.06, elbow: 2.28, nod: 0.16 }],
    [455, { crouch: 0.126, bend: 0.22, arm: 0.067, elbow: 2.43, nod: 0.21, twist: -0.1 }],
    [790, { crouch: 0.078, bend: 0.094, arm: 0.027, elbow: 1.55, nod: 0.085, twist: 0.04 }], [1240]], { exhale: 410 }),
  ready: poseClip('试距', [[0], [270, { ...ready, nod: 0.1, arm: 0.061, elbow: 1.15 }], [510, ready]]),
  strike: poseClip('靠步打桩', [[0, ready],
    [157, { step: -0.06, bend: -0.084, twist: 0.4, crouch: 0.103, arm: -0.045, elbow: 0.82 }],
    [242, { step: 0.093, bend: 0.232, twist: -0.33, crouch: 0.042, arm: 0.105, elbow: 1.93 }, 'in'],
    [294, { step: 0.096, bend: 0.226, twist: -0.35, crouch: 0.05, arm: 0.106, elbow: 1.929 }],
    [418, { step: 0.018, bend: 0.092, twist: -0.14, crouch: 0.064, arm: 0.032, elbow: 1.03 }, 'out'],
    [710]], { impact: 242 }),
  // 瑞米用正面画，原画向左。尾巴的摆动与抬头错半拍。
  ears: poseClip('惊醒', [[0], [125, { crouch: 0.12, bend: -0.09, flare: 0.32 }, 'out'],
    [278, { nod: 0.32, stretch: 0.062, flare: -0.65, twist: 0.13 }],
    [550, { nod: 0.14, twist: -0.26, flare: 0.12 }], [1020, { nod: 0.19, twist: -0.31, flare: -0.2 }], [1570]]),
  sit: poseClip('伏下', [[0], [445, down], [740, { ...down, nod: 0.058, flare: -0.16 }]]),
  curious: poseClip('歪耳细听', [[0], [195, { nod: 0.24, bend: -0.055, twist: 0.16, flare: 0.28 }],
    [450, { nod: 0.19, bend: -0.077, twist: 0.13, flare: -0.41 }], [1190]]),
  sleepy: poseClip('打盹', [[0], [510, down], [1270, { ...down, bend: -0.06, nod: -0.21, flare: 0.39 }],
    [1590, { ...down, nod: 0.05, flare: -0.18 }], [2230, down]]),
  alert: poseClip('竖耳', [[0], [142, { nod: 0.24, stretch: 0.025, flare: -0.55 }, 'out'],
    [345, { nod: 0.13, flare: 0.25 }], [800]]),
  lookback: poseClip('回望', [[0], [260, { twist: -0.35, nod: 0.13, flare: -0.25 }],
    [670, { twist: -0.3, nod: 0.1, flare: 0.12 }], [1270]]),
  happy: poseClip('抖落灰烬', [[0], [113, { crouch: 0.105, bend: -0.08, flare: 0.51 }],
    [254, { nod: 0.27, lift: 0.11, twist: 0.12, flare: -0.41 }],
    [397, { crouch: 0.075, nod: -0.08, flare: -0.57 }], [740]]),
};
