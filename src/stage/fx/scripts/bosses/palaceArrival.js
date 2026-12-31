// 宫殿：剑尖、烛台、圣杯和两块答牌均跟随原画的关节。招式复用同一组画笔。
import { PALACE_ARRIVALS } from '../../../animator/palacePoses.js';
import { STAFF, SWORD, HAND, CENSER, CLOCK, CANDLE } from '../../../animator/palaceSockets.js';
import { beat, ramp } from '../../unitInk.js';

const gold = 0xe6bc74, chalk = 0xfff6da, steel = 0xb7d5eb, wine = 0xba5051;
const TAU = Math.PI * 2;

// 剑锷到剑尖依次掠过一道光。剑尖下方的积水溅开两道向前的波纹。
function salute({ socket, ink, shine, ground }) {
  const tip = socket(...SWORD);
  const flash = shine(tip, 0xffcd83, 0.46);
  const edge = ink(tip, p => {
    p.stroke([[-0.024, 0.004], [0.084, -0.01], [0.24, -0.042]], 0.014, chalk, 0.87);
    p.stroke([[-0.057, 0.008], [0.056, -0.01], [0.24, -0.045]], 0.032, 0xa47e5e, 1);
  });
  const glint = ink(tip, p => {
    p.star(0, 0, 0.108, chalk);
    p.stroke([[-0.18, 0], [0, 0], [0.147, 0]], 0.014, gold, 1);
  });
  const water = ink(ground(-0.18, 0.04), p => {
    p.arc(0.44, 0.012, steel, 1.83, 2.8, 0.93);
    p.arc(0.34, 0.006, chalk, 2.35, 1.9, 1);
  });
  return ms => {
    const t = ramp(ms, 226, 482);
    const k = beat(ms, 352, 482, 804);
    const d = (1 - t) * 0.235;
    glint.position.set(d, -d * 0.166, 0.005);
    glint.rotation.z = 0.14 + 0.47 * t;
    glint.scale.setScalar(0.32 + k * 0.86);
    glint.material.opacity = beat(ms, 212, 467, 775);
    edge.material.opacity = beat(ms, 293, 508, 821);
    const ripple = ramp(ms, 462, 985);
    water.scale.set(0.53 + ripple, 0.38 + ripple * 0.55, 1);
    water.material.opacity = beat(ms, 467, 589, 985) * 0.62;
    flash(k * 0.85);
    return k;
  };
}

// 三支烛火逐一点燃。表盘转动，整点时一圈刻度从座钟传开。
export function vigil({ socket, ink, shine }) {
  const candles = [[0.009, 0.725], CANDLE, [0.125, 0.719]].map(([u, v], i) => {
    const wick = socket(u, v);
    const tongue = ink(wick, p => {
      p.stroke([[0, -0.021], [0, 0.008], [-0.007, 0.034], [0.004, 0.074]], 0.029, 0xff9948, 1);
      p.stroke([[0, -0.012], [0.001, 0.013], [0, 0.046]], 0.016, chalk, 0.97);
    });
    return { tongue, light: shine(wick, 0xff9f48, 0.31), at: 90 + i * 130 };
  });
  const face = socket(...CLOCK);
  const light = shine(face, gold, 0.55);
  const hands = ink(face, p => {
    p.stroke([[0, 0.068], [0, 0], [-0.036, -0.016]], 0.0075, chalk, 0.42);
    p.star(0, 0, 0.015, gold);
  });
  const dial = ink(face, p => {
    p.arc(0.085, 0.005, gold);
    for (let i = 0; i < 12; i++) {
      const x = Math.sin(i * TAU / 12), y = Math.cos(i * TAU / 12);
      const d = i % 3 ? 0.092 : 0.105;
      p.stroke([[x * 0.074, y * 0.074], [x * d, y * d]], 0.005, chalk);
    }
  });
  return ms => {
    for (const { tongue, light, at } of candles) {
      const fire = beat(ms, at, at + 82, 1140);
      tongue.scale.y = 0.51 + fire * 0.64;
      tongue.rotation.z = Math.sin((ms - at) * 0.018) * 0.19;
      tongue.material.opacity = fire;
      light(fire * 0.73);
    }
    const k = beat(ms, 412, 636, 1088);
    hands.material.opacity = beat(ms, 189, 469, 866);
    hands.rotation.z = (1 - ramp(ms, 253, 636)) * 4.05;
    dial.scale.setScalar(1 + 2.29 * ramp(ms, 638, 1184));
    dial.material.opacity = beat(ms, 390, 636, 1184) * 0.87;
    light(k * 0.52);
    return k;
  };
}

export function benediction({ socket, ink, shine, ground }) {
  const hand = socket(...HAND);
  const lamp = shine(hand, gold, 0.48);
  const rays = ink(hand, p => {
    for (let i = 0; i < 9; i++) {
      const a = (i + 0.5) * TAU / 9;
      const x = Math.cos(a), y = Math.sin(a), outer = i % 2 ? 0.11 : 0.175;
      p.stroke([[x * 0.047, y * 0.047], [x * 0.078, y * 0.078], [x * outer, y * outer]], 0.011, gold, 1);
    }
    p.star(0, 0.018, 0.069, chalk);
  });
  const censer = socket(...CENSER);
  const bowl = shine(censer, wine, 0.39, 0.34);
  const drops = ink(censer, p => {
    p.stroke([[0, 0], [0.003, 0.084], [0.029, 0.212], [0.004, 0.29]], 0.015, wine, 0.88);
    p.stroke([[0.012, 0], [0.023, 0.074], [-0.016, 0.153], [-0.041, 0.196]], 0.009, gold, 0.91);
    p.star(-0.017, 0.23, 0.02, chalk);
  });
  const seal = ink(ground(-0.02, 0), p => {
    p.arc(0.42, 0.014, wine);
    for (let i = 0; i < 6; i++) p.arc(0.39, 0.008, gold, i * TAU / 6, 0.78, 0.4);
  });
  return ms => {
    const k = beat(ms, 116, 562, 868);
    drops.scale.y = 0.08 + 0.98 * ramp(ms, 115, 534);
    drops.rotation.z = 0.07 * Math.sin(ms * 0.016);
    drops.material.opacity = beat(ms, 76, 311, 719);
    rays.rotation.z = ms * 0.0018;
    rays.material.opacity = k;
    lamp(k * 0.87);
    bowl(beat(ms, 0, 283, 723) * 0.84);
    seal.material.opacity = beat(ms, 645, 733, 1116) * 0.89;
    seal.scale.setScalar(0.68 + 0.72 * ramp(ms, 654, 1117));
    return Math.max(k * 0.6, seal.material.opacity);
  };
}

export function verdict({ socket, ink, shine }, unit) {
  const yes = unit._defId === 'oracleYes';
  const color = yes ? 0x93d6f2 : 0xe98491;
  const staff = socket(...STAFF[unit._defId]);
  const mark = ink(staff, p => {
    if (yes) {
      p.arc(0.142, 0.038, gold);
      p.arc(0.152, 0.009, chalk);
    } else {
      for (const sign of [-1, 1]) {
        p.stroke([[-0.137, sign * 0.137], [0.137, -sign * 0.137]], 0.043, wine);
        p.stroke([[-0.138, sign * 0.138], [0.138, -sign * 0.138]], 0.012, chalk);
      }
    }
  });
  const aura = shine(staff, color, 0.83);
  const echo = ink(staff, p => {
    for (let i = 0; i < 4; i++) p.arc(0.202, 0.008, color, Math.PI / 2 * i, 1.34, 0.84);
  });
  return ms => {
    const t = yes ? 272 : 518;
    const k = beat(ms, t - 151, t, 948);
    const reply = beat(ms, 542, 624, 1038);
    mark.material.opacity = k * 0.78;
    echo.rotation.z = (yes ? 1 : -1) * ms * 0.0022;
    echo.scale.setScalar(1 + 0.8 * ramp(ms, 624, 1034));
    echo.material.opacity = Math.max(reply, k * 0.53);
    aura(0.4 * k + reply * 0.41);
    return Math.max(k * 0.66, reply);
  };
}

export const PALACE_ENTRIES = {
  knightCommander: { clip: PALACE_ARRIVALS.knightCommander, color: gold, paint: salute, shock: 1.02 },
  candleWarden: { clip: PALACE_ARRIVALS.candleWarden, color: 0xf3b76a, paint: vigil, shock: 0.72 },
  bishopMarchand: { clip: PALACE_ARRIVALS.bishopMarchand, color: 0xe59a69, paint: benediction, shock: 0.58 },
  oracleYes: { clip: PALACE_ARRIVALS.oracleYes, color: 0xa1c8e9, paint: verdict, partner: 'oracleNo', shock: 0.57 },
  oracleNo: { clip: PALACE_ARRIVALS.oracleNo, color: 0xe18e9e, paint: verdict, partner: 'oracleYes', shock: 0.57 },
};
