import { poseClip } from './PoseMixer.js';

// 首领入场。在一个读牌节拍内举剑、点烛或举杖，impact 同时驱动正厅里的陈设。
export const SALUTE = poseClip('骑士长·请决斗', [
  [0], [168, { nod: -0.172, crouch: 0.045, arm: -0.061, twist: -0.096 }, 'out'],
  [333, { nod: -0.144, arm: -0.042, twist: 0.107, bend: -0.042 }],
  [482, { arm: 0.095, twist: 0.236, bend: -0.112, step: -0.046, nod: 0.09 }, 'in'],
  [568, { arm: 0.072, twist: 0.166, bend: -0.059, step: -0.041, crouch: 0.039 }],
  [781, { arm: 0.055, nod: 0.039, twist: 0.13 }], [1100],
], { impact: 482 });

export const LIGHT_WICKS = poseClip('卡珊·借火', [
  [0], [183, { nod: -0.166, arm: -0.041, crouch: 0.032, flare: -0.3 }],
  [420, { arm: 0.066, twist: -0.14, flare: 0.33, bend: -0.082 }],
  [636, { arm: 0.098, twist: 0.05, flare: 0.51, nod: 0.154, bend: 0.087 }, 'out'],
  [842, { arm: 0.055, twist: 0.078, flare: 0.28, nod: 0.051 }],
  [1210],
], { impact: 636 });

export const CONSECRATE = poseClip('马尔尚·祝酒', [
  [0], [240, { nod: -0.15, crouch: 0.037, arm: -0.034, twist: -0.21, flare: -0.18 }],
  [468, { arm: 0.086, twist: 0.178, nod: 0.065, bend: 0.048, flare: 0.52 }, 'out'],
  [600, { arm: 0.091, twist: 0.11, bend: 0.028, nod: 0.113, flare: 0.68 }],
  [733, { arm: -0.022, twist: -0.063, bend: -0.101, nod: -0.128, flare: -0.13 }, 'in'],
  [861, { bend: -0.08, nod: -0.105, flare: -0.31 }], [1130],
], { impact: 733 });

// 略错拍，一方先问，另一方才举牌回应。两份动作共用进度，不各自排队。
export const AYE = poseClip('确认使·是', [
  [0], [121, { crouch: 0.076, arm: -0.043, flare: -0.34 }],
  [272, { lift: 0.123, arm: 0.086, flare: 0.52, nod: 0.112, roll: -0.086 }, 'out'],
  [401, { arm: 0.043, nod: -0.122, crouch: 0.074, flare: 0.68 }, 'in'],
  [624, { twist: 0.16, bend: 0.12, arm: 0.025, nod: 0.113 }],
  [815, { bend: 0.069, arm: 0.012, nod: -0.06 }], [1050],
], { impact: 624 });
export const NAY = poseClip('确认使·否', [
  [0], [251, { nod: -0.078, bend: -0.05 }],
  [368, { crouch: 0.074, arm: -0.049, flare: -0.23 }],
  [518, { lift: 0.094, roll: 0.068, nod: -0.074, arm: 0.072, flare: 0.59 }, 'out'],
  [624, { crouch: 0.084, bend: -0.071, flare: 0.83, nod: -0.124, arm: -0.04 }, 'in'],
  [748, { bend: -0.062, flare: 0.36, twist: -0.137, arm: 0.064 }],
  [1050],
], { impact: 624 });

// 回应沿两根杖之间的线传递。玩家只管出牌，不等它们点头。
export const PASS = poseClip('让答', [
  [0], [113, { arm: 0.08, twist: 0.14, bend: -0.065, nod: 0.09, flare: 0.46 }],
  [244, { arm: -0.034, crouch: 0.083, roll: 0.062, nod: -0.112, flare: -0.46 }, 'in'], [540],
]);
export const ANSWER = poseClip('接答', [
  [0], [164, { crouch: 0.043, arm: -0.04, nod: -0.16, twist: -0.11 }],
  [356, { lift: 0.108, arm: 0.095, roll: -0.13, flare: 0.56, nod: 0.086 }, 'out'],
  [442, { crouch: 0.064, arm: 0.063, flare: -0.27, bend: 0.076 }, 'in'], [682],
]);
export const ALONE = poseClip('杖端落空', [
  [0], [146, { bend: 0.17, roll: 0.13, arm: 0.086, flare: 0.47, twist: 0.28 }, 'out'],
  [389, { crouch: 0.104, arm: -0.083, bend: -0.161, nod: -0.193, flare: -0.33 }],
  [667, { crouch: 0.108, arm: -0.081, bend: -0.146, nod: -0.161, flare: -0.19 }], [1040],
]);

export const PALACE_ARRIVALS = {
  knightCommander: SALUTE, candleWarden: LIGHT_WICKS, bishopMarchand: CONSECRATE,
  oracleYes: AYE, oracleNo: NAY,
};

// 敌方出招。cast 是手或道具抵达发射位置的时刻，命中仍归原有弹道和伤害拍。
const aim = poseClip('端枪', [
  [0], [111, { twist: -0.096, crouch: 0.027, arm: 0.046, nod: -0.084 }],
  [162, { twist: 0.19, arm: 0.051, bend: 0.125, nod: 0.156 }, 'out'],
  [232, { twist: 0.125, arm: 0.039, bend: 0.06, crouch: 0.038 }],
  [411],
], { cast: 111 });
const brace = poseClip('横盾', [
  [0], [91, { arm: -0.036, nod: -0.116, crouch: 0.045, twist: -0.16 }],
  [159, { arm: 0.068, twist: 0.139, bend: -0.108, nod: -0.073, crouch: 0.03 }, 'out'],
  [264, { arm: 0.049, twist: 0.092, bend: -0.041, nod: 0.046 }], [469],
], { cast: 159 });
const discharge = poseClip('引雷铁卫·四针放电', [
  [0], [76, { arm: -0.046, crouch: 0.043, twist: -0.13 }],
  [159, { arm: 0.058, bend: -0.114, twist: 0.17, nod: -0.064 }, 'out'],
  [237, { arm: 0.049, bend: 0.046, twist: 0.083, crouch: 0.053 }],
  [408, { arm: 0.051, bend: -0.043, twist: 0.127, crouch: 0.026 }],
  [546, { arm: 0.052, bend: 0.049, twist: 0.12, crouch: 0.063 }],
  [743],
], { cast: 159 });
const order = poseClip('举手发令', [
  [0], [85, { arm: -0.036, bend: 0.064, twist: -0.11, nod: -0.138, flare: -0.33 }],
  [158, { arm: 0.081, twist: 0.11, bend: -0.085, nod: 0.12, flare: 0.52 }, 'in'],
  [224, { arm: 0.074, twist: 0.14, bend: -0.053, nod: 0.04, flare: 0.57 }],
  [343, { arm: 0.036, nod: -0.1, flare: 0.21 }], [497],
], { cast: 158 });
const furnace = poseClip('炉膛回震', [
  [0], [142, { crouch: 0.051, bend: -0.08, twist: -0.09, pitch: 0.07 }],
  [189, { bend: 0.1, roll: -0.051, step: 0.056, lift: 0.021, twist: 0.12 }, 'out'],
  [258, { bend: 0.04, crouch: 0.048, roll: 0.04, step: 0.042 }],
  [334, { bend: -0.048, roll: 0.012 }], [487],
], { cast: 142 });
const draw = poseClip('收刃', [
  [0], [92, { arm: -0.059, nod: -0.093, twist: -0.21, crouch: 0.047, bend: 0.072 }, 'out'],
  [165],
], { cast: 92 });
export const POWDER = poseClip('振翅落粉', [
  [0], [83, { flare: -0.87, bend: 0.046, crouch: 0.029 }],
  [156, { flare: 0.69, lift: 0.048, nod: -0.082 }],
  [226, { flare: -0.92, crouch: 0.041, twist: 0.058 }],
  [282, { flare: 0.34, bend: -0.096, lift: 0.048 }, 'out'],
  [354, { flare: 0.72, bend: -0.061, lift: 0.036 }],
  [443, { flare: -0.31, nod: 0.046 }], [583],
], { cast: 264 });

// 出手的施力点与招式共享 cast。退势留给原轨道，既不改结算也不阻塞下一名演员。
export const DECREE = poseClip('骑士长·点将', [
  [0], [113, { bend: 0.09, arm: -0.083, twist: -0.17, crouch: 0.035 }],
  [215, { bend: -0.104, arm: 0.109, twist: 0.16, nod: 0.069 }, 'in'],
  [282, { bend: -0.092, arm: 0.095, twist: 0.12, nod: 0.065 }],
  [484, { arm: 0.048, bend: -0.041, nod: -0.12, crouch: 0.048 }], [675],
], { cast: 215 });

export const OATH = poseClip('侍从·领命', [
  [0], [98, { twist: -0.13, nod: 0.085, arm: -0.046 }],
  [211, { bend: -0.163, crouch: 0.128, arm: 0.065, nod: -0.195, twist: 0.12 }, 'in'],
  [376, { bend: -0.12, crouch: 0.116, arm: 0.06, nod: -0.15 }], [592],
], { cast: 211 });

export const CHIME = poseClip('卡珊·鸣钟', [
  [0], [184, { arm: 0.061, bend: -0.081, nod: 0.166, twist: -0.145, flare: 0.64 }],
  [296, { arm: -0.058, bend: 0.131, nod: -0.114, crouch: 0.098, flare: -0.77 }, 'in'],
  [368, { arm: -0.054, bend: 0.083, crouch: 0.087, flare: -0.34 }],
  [593, { arm: 0.054, bend: -0.09, nod: 0.041, twist: 0.107, flare: 0.5 }], [818],
], { cast: 296 });

export const STILL = poseClip('卡珊·止钟', [
  [0], [129, { arm: 0.056, twist: -0.108, nod: 0.158, flare: 0.26 }],
  [224, { crouch: 0.065, arm: 0.044, twist: 0.17, bend: -0.086, nod: -0.123, flare: -0.36 }],
  [385, { crouch: 0.067, arm: 0.035, twist: 0.128, bend: -0.091, nod: -0.114, flare: -0.22 }], [629],
], { cast: 224 });

export const POUR = poseClip('马尔尚·倾杯', [
  [0], [165, { arm: -0.07, crouch: 0.071, bend: 0.096, nod: -0.21, twist: -0.156, flare: -0.42 }],
  [249, { step: -0.053, bend: -0.174, arm: 0.092, twist: 0.19, nod: 0.117, flare: 0.72 }, 'in'],
  [399, { bend: -0.141, arm: 0.068, twist: 0.132, nod: 0.06, flare: 0.41 }], [678],
], { cast: 249 });

export const PRAYER = poseClip('马尔尚·回流', [
  [0], [186, { crouch: 0.104, bend: -0.07, nod: -0.131, arm: -0.045, flare: -0.33 }],
  [315, { crouch: 0.084, bend: -0.056, nod: -0.114, arm: 0.021, flare: 0.16 }],
  [525, { arm: 0.096, bend: 0.097, twist: -0.103, nod: 0.18, flare: 0.82 }, 'out'],
  [593, { arm: 0.08, bend: 0.07, nod: 0.15, flare: 0.61 }], [806],
], { cast: 186, receive: 525 });

export const VERDICT = poseClip('双使·落杖', [
  [0], [118, { crouch: 0.091, arm: -0.057, twist: -0.23, bend: 0.034, flare: -0.34 }],
  [216, { lift: 0.118, arm: 0.076, twist: 0.17, roll: -0.072, flare: 0.66, nod: 0.16 }, 'out'],
  [322, { crouch: 0.136, arm: 0.09, bend: -0.13, nod: -0.17, flare: 0.77 }, 'in'],
  [479, { crouch: 0.03, arm: 0.053, twist: 0.091, flare: -0.31 }], [645],
], { cast: 156, strike: 322 });

export const WARD = poseClip('双使·相护', [
  [0], [112, { crouch: 0.051, bend: -0.079, nod: -0.137, flare: -0.4 }],
  [225, { arm: 0.087, lift: 0.038, bend: 0.106, twist: -0.22, nod: 0.13, flare: 0.57 }, 'out'],
  [420, { arm: 0.069, bend: 0.079, twist: -0.162, flare: 0.26 }], [662],
], { cast: 225 });

export const BEADS = poseClip('灯税吏·拨珠', [
  [0], [75, { twist: -0.14, crouch: 0.051, nod: -0.191, arm: -0.053 }],
  [143, { twist: 0.2, arm: 0.076, nod: 0.071, flare: 0.47 }, 'in'],
  [219, { twist: -0.132, arm: -0.045, nod: -0.119, crouch: 0.043 }],
  [279, { twist: 0.164, arm: 0.068, flare: 0.43, nod: 0.062 }, 'in'], [487],
], { cast: 143 });

export const GROUND = poseClip('铁卫·卸电', [
  [0], [105, { twist: 0.162, arm: 0.083, bend: -0.086 }],
  [163, { crouch: 0.146, bend: -0.157, nod: -0.086, arm: -0.046, twist: -0.089 }, 'in'],
  [295, { crouch: 0.115, bend: -0.123, arm: -0.037, twist: -0.073 }], [561],
], { cast: 163 });

export const BUGLE = poseClip('号手·点名', [
  [0], [108, { arm: -0.036, bend: 0.081, nod: 0.139, flare: -0.51 }],
  [198, { arm: 0.107, bend: -0.092, nod: 0.113, twist: 0.097, flare: 0.66 }, 'out'],
  [345, { arm: 0.088, crouch: 0.041, bend: -0.061, flare: -0.34 }],
  [473, { arm: 0.076, bend: -0.055, nod: 0.075, flare: 0.38 }], [651],
], { cast: 198 });

// 号声过后，队列逐个顿首。只占回应轨，不接管行动和受击。
export const PRESENT = poseClip('应点', [
  [0], [81, { nod: -0.126, bend: -0.061, crouch: 0.059, arm: 0.051 }, 'out'],
  [168, { bend: 0.048, twist: -0.117, arm: -0.028, flare: 0.26 }], [357],
]);

export function palaceAction(id, kind, melee = false, fx = null, kinds = []) {
  if (melee) return draw;
  if (id === 'knightCommander') return kinds.includes('defend') ? brace : DECREE;
  if (id === 'courtSquire') return OATH;
  if (id === 'candleWarden') return fx === 'toll' ? CHIME : fx === 'muted' ? STILL : order;
  if (id === 'bishopMarchand') return kinds.includes('buff') ? PRAYER : POUR;
  if (id === 'oracleYes' || id === 'oracleNo') return fx === 'twinWard' ? WARD : VERDICT;
  if (id === 'lateBugler' || id === 'bugler') return BUGLE;
  if (id === 'lampClerk') return fx === 'receipt' ? order : BEADS;
  if (fx === 'grounded') return GROUND;
  if (fx === 'forkedBolt') return discharge;
  if (kind === 'engine') return furnace;
  if (kind === 'moth') return POWDER;
  if (kind === 'guard') return /^(recruitGunner|sniper)/.test(id) ? aim : brace;
  return order;
}
