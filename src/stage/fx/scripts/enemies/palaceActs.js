// 宫殿值班。演员的武器、钟和灯都是立绘上的同一个点，随关节动，出手时再取世界坐标。
import { palaceAction } from '../../../animator/palacePoses.js';
import { startPose } from '../../../animator/PoseMixer.js';
import { beat, brushes, ramp } from '../../unitInk.js';
import { benediction, verdict, vigil } from '../bosses/palaceArrival.js';
import { playEdgeSurge } from './fxPieces.js';

const rods = [[0.62, 0.89], [0.70, 0.972], [0.81, 0.867], [0.915, 0.781]];
const abacus = [[0.439, 0.482], [0.488, 0.398], [0.463, 0.307]];
const lantern = [0.144, 0.657], clock = [0.817, 0.775];
const candle = [0.066, 0.77], hand = [0.066, 0.804], censer = [0.092, 0.472];
const tips = {
  sniper: [0.009, 0.814], recruitGunner: [0.043, 0.673],
  bugler: [0.034, 0.767], lateBugler: [0.046, 0.665],
  burnBot: [0.081, 0.375], apprentice: [0.424, 0.307], channeler: [0.077, 0.708],
  knightCommander: [0.026, 0.692], oracleYes: [0.242, 0.767], oracleNo: [0.225, 0.751],
};

function spark({ socket, ink, shine }, uv, color, radius, time) {
  const tip = socket(...uv);
  const light = shine(tip, color, radius * 4.3);
  const lines = ink(tip, pen => {
    pen.star(0, 0, radius, 0xffefd3);
    pen.stroke([[-radius * 1.32, 0], [0, 0], [radius * 1.48, 0]], radius * 0.14, color, 1);
  });
  return ms => {
    const k = beat(ms, time - 112, time, time + 176);
    lines.scale.setScalar(0.22 + k * 0.81);
    lines.rotation.z = ramp(ms, time - 83, time + 172) * 0.68;
    lines.material.opacity = k * 0.92;
    light(k * 0.96);
  };
}

export function palaceActCues({ unit, args, ctx, kinds }, color, clip) {
  const id = unit._defId;
  const at = clip.marks.cast;
  const { fx, hits } = args;
  const pen = brushes(ctx, unit);
  const tip = tips[id.replace(/[ABC]$/, '')];
  let paint, point;
  if (id === 'wireGuard') {
    // 被打落的针不再接电。全部接地只在脚下走电，不朝玩家放电。
    const keep = fx === 'forkedBolt' ? hits || 1 : 4;
    const sparks = rods.slice(0, keep).map((uv, i) =>
      spark(pen, uv, color, 0.061, fx === 'forkedBolt' ? at + i * 128 : at - 56 + i * 39));
    paint = ms => { for (const draw of sparks) draw(ms); };
    point = (_, i) => rods[i % rods.length];
  } else if (id === 'lampClerk') {
    const paid = fx === 'receipt';
    const lights = paid ? [spark(pen, lantern, color, 0.091, at)]
      : abacus.slice(0, hits || 1).map((uv, i) => spark(pen, uv, color, 0.044, at + i * 136));
    paint = ms => { for (const draw of lights) draw(ms); };
    point = (_, i) => paid ? lantern : abacus[i % abacus.length];
  } else if (id === 'candleWarden') {
    if (fx === 'toll') {
      const draw = vigil(pen);
      paint = ms => draw(ms * 1210 / clip.duration);
    } else {
      paint = spark(pen, candle, color, 0.067, at);
    }
    point = kind => kind === 'bell' ? clock : candle;
  } else if (id === 'bishopMarchand') {
    const draw = benediction(pen);
    paint = ms => draw(ms * 1130 / clip.duration);
    point = () => kinds.includes('debuff') ? censer : hand;
  } else if (id === 'oracleYes' || id === 'oracleNo') {
    const draw = verdict(pen, unit);
    paint = ms => draw(ms * 1050 / clip.duration);
  } else if (tip) {
    paint = spark(pen, tip, color, id === 'knightCommander' ? 0.105 : 0.069, at);
  }
  const origin = (point || tip) ? (kind, i = 0) => unit.bodyAnchor(...(point?.(kind, i) ?? tip)) : null;
  return { paint, origin };
}

export async function performPalaceAct(a, fn, color, melee) {
  const { unit, ctx, deps, args } = a;
  const clip = palaceAction(unit._defId, unit.bodyType, melee, args.fx);
  const { paint, origin } = palaceActCues(a, color, clip);
  const track = startPose(ctx, unit, clip, { onFrame: paint });
  if (!track) return;
  try {
    if (melee) {
      // 近战只收刃蓄力。突进、接触和退步由随后的伤害拍控制。
      playEdgeSurge(unit, color, { durMs: 272 });
      await track.to(ctx);
      return;
    }
    await track.to(ctx, 'cast');
    if (ctx.killed || unit._dead) return;
    deps.notify?.('palaceAct', { force: args.fx === 'toll' ? 1 : 0.38 });
    const [result] = await Promise.all([fn({ ...a, origin, prepared: true }), track.to(ctx)]);
    return result;
  } finally { track.release(); }
}
