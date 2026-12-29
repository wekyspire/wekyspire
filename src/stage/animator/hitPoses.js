import { poseClip } from './PoseMixer.js';

// 正向为沿冲量向右，镜像在混合层完成。收势允许跨节拍，下一击从当前姿势起跳。
// 铁甲重心低，先耸肩再撤脚。nod 与 bend 错开一拍，保留盔甲的重量。
const knight = poseClip('骑士·卸力', [
  [0],
  [38, { step: 0.026, crouch: 0.084, bend: 0.15, nod: -0.16, twist: -0.26, arm: -0.061 }, 'out'],
  [95, { step: 0.089, crouch: 0.047, bend: 0.215, nod: 0.14, twist: -0.38, arm: -0.043, pitch: -0.09 }],
  [174, { step: 0.061, crouch: 0.095, bend: -0.04, nod: 0.085, twist: -0.19, arm: 0.015 }],
  [265, { step: 0.008, crouch: 0.017, bend: -0.048, nod: -0.065, twist: 0.037 }],
  [358],
]);
const shell = poseClip('硬壳·掀起', [
  [0],
  [41, { step: 0.066, roll: 0.083, lift: 0.033, yaw: -0.13, pitch: -0.07 }, 'out'],
  [82, { step: 0.114, roll: 0.136, lift: 0.076, yaw: -0.18, pitch: -0.16 }],
  [148, { step: 0.096, roll: -0.025, stretch: -0.058, width: 0.03, yaw: -0.05 }, 'in'],
  [200, { step: 0.048, roll: 0.018, lift: 0.01 }, 'out'],
  [318],
]);
const gel = poseClip('胶质·回弹', [
  [0],
  [48, { step: 0.056, stretch: -0.245, width: 0.20, bend: 0.24, nod: -0.18 }, 'out'],
  [110, { step: 0.125, stretch: 0.105, width: -0.088, lift: 0.041, bend: 0.15, nod: 0.11 }],
  [183, { step: 0.061, stretch: -0.116, width: 0.095, bend: -0.17, nod: 0.08 }, 'in'],
  [260, { stretch: 0.041, width: -0.034, bend: 0.035, nod: -0.05 }],
  [347],
]);
const root = poseClip('枝梢·折返', [
  [0],
  [54, { bend: 0.29, twist: -0.23, nod: -0.26, stretch: -0.078 }, 'out'],
  [106, { bend: 0.22, twist: -0.17, nod: 0.24, stretch: -0.044 }],
  [204, { bend: -0.146, twist: 0.085, nod: 0.14 }],
  [292, { bend: 0.049, twist: 0.03, nod: -0.08 }],
  [389],
]);
const flight = poseClip('浮游·失高', [
  [0],
  [65, { step: 0.15, lift: 0.086, roll: 0.31, yaw: -0.31, stretch: -0.09 }, 'out'],
  [174, { step: 0.22, lift: -0.022, roll: -0.11, yaw: -0.094, bend: 0.069 }, 'in'],
  [274, { step: 0.059, lift: 0.067, roll: -0.09, yaw: 0.11 }],
  [375],
]);
const beast = poseClip('走兽·踉跄', [
  [0],
  [40, { step: 0.046, crouch: 0.075, twist: -0.16, nod: -0.14, bend: 0.12 }, 'out'],
  [92, { step: 0.135, lift: 0.034, roll: 0.091, pitch: -0.11, nod: 0.15, bend: 0.08 }],
  [166, { step: 0.091, stretch: -0.072, width: 0.034, bend: -0.071, nod: 0.03 }, 'in'],
  [248, { step: 0.018, lift: 0.013, bend: -0.016, nod: -0.056 }],
  [331],
]);
const companion = poseClip('瑞米·退步', [
  [0],
  [77, { step: 0.15, roll: 0.17, stretch: -0.12, width: 0.09 }, 'out'],
  [144, { step: 0.235, lift: 0.132, roll: 0.113, stretch: 0.04 }, 'out'],
  [223, { step: 0.28, stretch: -0.096, width: 0.06, roll: 0.08 }, 'in'],
  [289, { step: 0.356, lift: 0.09, roll: 0.048 }, 'out'],
  [355, { step: 0.38, stretch: -0.16, width: 0.11, roll: -0.05 }, 'in'],
  [442, { step: 0.195, lift: 0.134, roll: -0.1 }, 'out'],
  [531],
]);
const brace = poseClip('抵住', [
  [0],
  [45, { step: 0.022, bend: -0.11, yaw: 0.078, arm: 0.064, crouch: 0.077 }, 'out'],
  [105, { step: 0.016, bend: -0.075, arm: 0.054, crouch: 0.065 }],
  [237],
]);
const dodge = poseClip('撤肩', [
  [0],
  [68, { step: 0.155, bend: 0.18, yaw: -0.47, nod: -0.095, crouch: 0.13 }, 'out'],
  [129, { step: 0.14, yaw: -0.42, bend: 0.09, crouch: 0.081 }],
  [248, { step: 0.01, yaw: 0.045, bend: -0.042 }],
  [306],
], { clear: 68 });
const stagger = poseClip('破防·失衡', [
  [0],
  [70, { step: 0.11, pitch: -0.29, roll: 0.13, bend: 0.12, twist: -0.23, nod: -0.15 }, 'out'],
  [138, { step: 0.15, pitch: -0.32, roll: 0.12, bend: 0.05, nod: 0.19 }],
  [246, { step: 0.08, crouch: 0.12, bend: -0.19, nod: -0.13, pitch: 0.08 }, 'in'],
  [319, { step: 0.063, crouch: 0.094, bend: -0.12, nod: -0.18 }],
  [439, { crouch: 0.043, bend: -0.031, nod: -0.13 }],
  [532],
]);
const tick = poseClip('灼痛', [
  [0], [33, { stretch: -0.041, width: 0.025, bend: 0.04, nod: -0.075 }, 'out'],
  [92, { stretch: 0.012, nod: 0.038 }], [170],
]);

// 卫兵左膝接住盾压，轻装者向后错开脚步。袖摆和蝶翼在重心收回后才落下。
const guard = poseClip('宫卫·受压', [
  [0], [43, { crouch: 0.09, arm: -0.068, twist: 0.25, nod: 0.115, bend: 0.12 }, 'out'],
  [112, { step: 0.072, crouch: 0.055, arm: 0.043, nod: 0.09, bend: 0.15, twist: 0.12 }],
  [205, { step: 0.028, bend: -0.084, arm: 0.057, crouch: 0.038, nod: -0.12 }],
  [333],
]);
const robe = poseClip('司职·掩袖', [
  [0], [46, { step: 0.05, bend: 0.155, arm: -0.045, nod: -0.17, twist: 0.22, flare: -0.57 }, 'out'],
  [117, { step: 0.083, bend: 0.185, arm: 0.06, nod: 0.145, twist: 0.09, flare: 0.64 }],
  [221, { crouch: 0.073, bend: -0.09, nod: -0.12, arm: 0.04, flare: 0.73 }],
  [317, { bend: -0.032, flare: -0.31 }], [398],
]);
const rogue = poseClip('便衣·错步', [
  [0], [48, { step: 0.093, twist: -0.33, bend: 0.104, nod: 0.13, lift: 0.059 }, 'out'],
  [88, { step: 0.172, pitch: -0.18, yaw: -0.32, bend: 0.19, twist: -0.34 }],
  [182, { step: 0.127, crouch: 0.12, nod: -0.185, bend: -0.12 }], [301],
]);
const moth = poseClip('妖蝶·失速', [
  [0], [49, { lift: 0.115, step: 0.091, flare: 0.93, roll: 0.16 }, 'out'],
  [121, { lift: 0.04, step: 0.132, flare: -0.37, pitch: 0.16, roll: -0.11 }],
  [197, { crouch: 0.095, flare: 0.74, roll: -0.14 }, 'in'],
  [256, { lift: 0.045, flare: -0.19, roll: 0.08 }, 'out'], [365],
]);
const engine = poseClip('炉车·顿轴', [
  [0], [55, { crouch: 0.073, step: 0.06, roll: 0.072, pitch: -0.08 }, 'out'],
  [104, { step: 0.076, lift: 0.024, roll: 0.038 }], [161, { crouch: 0.063, roll: -0.038 }, 'in'],
  [209, { crouch: 0.018, roll: 0.015 }], [268],
]);

export const HIT_POSES = { knight, gel, shell, root, flight, beast, companion, stagger, brace, dodge, tick,
  guard, robe, rogue, moth, engine };

export function impactPose(unit, hit, dir, forceMajor = false) {
  const { dealt = 0, heavy, killed, guardBreak, dodged, shieldAbsorbed = 0, defenseBlocked = 0 } = hit;
  const kind = unit.bodyType;
  const anchored = kind === 'root' || kind === 'engine' || kind === 'moth';
  const weight = /^(mefm1|pangolinKing|corruptSource|kardas|knightCommander|bishopMarchand|candleWarden)$/.test(unit._defId) ? 0.58 : 1;
  let clip = HIT_POSES[kind] || beast;
  let power = weight * (0.8 + Math.min(0.38, dealt * 0.025));
  let beatMs = kind === 'companion' ? companion.duration : 200;
  if (dodged) {
    clip = dodge;
    power = 1;
    beatMs = 100;
  } else if (dealt <= 0) {
    if (!shieldAbsorbed && !defenseBlocked) return null;
    clip = brace;
    power = weight * (shieldAbsorbed ? 1 : 0.67);
    beatMs = 80;
  } else if (hit.type === 'minor' && !forceMajor) {
    clip = tick;
    power = weight;
    beatMs = 90;
  } else if (!killed && (guardBreak || heavy)) {
    if (!anchored && !['gel', 'flight', 'companion'].includes(kind)) clip = stagger;
    else power *= 1.28;
    beatMs = 385;
  } else if (killed) {
    beatMs = heavy ? 88 : 151;
  }
  const durationMs = killed ? beatMs : (heavy && clip !== stagger && clip !== tick ? clip.duration * 1.18 : clip.duration);
  return { clip, beatMs, lane: 'reaction', direction: dir, power, durationMs };
}
