// 南孚宫、庄园与太虚。攻击按器物和动作分组，辅助动作优先使用意图标记。
// 只在远程动作上关掉冲刺。命中仍走伤害拍，护盾、闪避、重击和死亡不在这里推断。
import * as THREE from 'three';
import { isAttackKind } from '../../../../core/intentKinds.js';
import { registerEnemyAct } from '../enemyAct.js';
import { registerEnemyNoLunge, registerEnemyHitTheme } from '../../spells/enemyHitFx.js';
import { registerEnemySpawnGarnish } from '../../enemyLifeFx.js';
import { groundRing } from '../../spells/blocks.js';
import { inkStrokes, showInk } from '../../inkGeometry.js';
import { strikeWindup, dazeSway, gatherFocus } from './families.js';
import { playEdgeSurge, unitH, plateSeal, wailRing, zapArc } from './fxPieces.js';
import { chest, pulse, volley, thunder, mend, brushFlight } from './brushFlights.js';
import { performPalaceAct } from './palaceActs.js';
import { registerShellScript, fireWings, unfold } from './shellWings.js';

const rgb = hex => new THREE.Color(hex).toArray();

// 只在动作发生时说一句，挂在嘴边，给头顶的下一招让位。对白不占节拍。
function aside(host, unit, text) {
  const h = unitH(unit);
  host.say?.(unit.uniqueID, {
    text, dx: -h * 0.23, dy: h * 0.68, width: 31, duration: 1.85, tint: 0xfff2d9, once: true,
  });
}
const brass = 0xf0b761, steel = 0x9cc8e7, plum = 0xd697d7;
const ice = 0x8de8ff, jade = 0x77dec2, red = 0xf08353, ash = 0xd4c6a0;
const pause = async (a, ms) => { await a.ctx.wait(ms); a.releaseBeat?.(); };

function shieldUp(a, color) {
  const { unit, ctx, deps } = a;
  playEdgeSurge(unit, color, { durMs: 355 });
  const seal = plateSeal(ctx, deps, { at: unit.position, h: unitH(unit), color, ms: 398 });
  return Promise.all([seal.promise, pause(a, 182)]);
}
function call(a, color, mode = 'plain') {
  const { unit, ctx, deps } = a;
  const at = a.origin?.('call') ?? chest(unit, 0.73);
  pulse(a, at, color);
  return Promise.all([pause(a, 214), wailRing(ctx, deps, {
    at, color: rgb(color), size: unitH(unit) * 0.87, ms: 533, mode,
  })]);
}

// 一页碎纸从书脊掀起来。代班程序念错行时会把整页翻回去。
export async function pages(ctx, scene, unit, reverse = false) {
  const bundle = new THREE.Group();
  bundle.position.copy(chest(unit, 0.59));
  bundle.rotation.y = 0.49;
  const leaves = [];
  for (let i = 0; i < 5; i++) {
    const pen = inkStrokes();
    pen.stroke([[-1.82, 0], [1.85, 0]], 5.2, i === 2 ? 0xffefe1 : 0xdec89b, 0.02);
    for (let l = -1; l <= 1; l++) {
      pen.stroke([[-1.38, l * 1.18], [l === 1 ? 0.18 : 1.09, l * 1.18]], 0.28, 0x5b4051, 0.09);
    }
    const page = pen.mesh({ depthTest: false, order: 7 });
    bundle.add(page);
    leaves.push(page);
  }
  return showInk(ctx, scene, bundle, reverse ? 633 : 864, t => {
    for (const [i, leaf] of leaves.entries()) {
      const v = THREE.MathUtils.clamp((t - i * 0.05) / 0.8, 0, 1);
      const p = reverse ? Math.sin(Math.PI * v) : v;
      leaf.position.set((i - 2) * 6.81 * p, Math.sin(Math.PI * p) * (11 + i) - p * 8, p * 5);
      leaf.rotation.z = (i - 2) * p * 0.93;
      leaf.rotation.y = Math.sin(p * 8 + i) * 1.34;
      leaf.material.opacity = Math.sin(Math.PI * v) ** 0.45;
    }
  });
}

async function reverseBeam(a) {
  const { ctx, deps, unit, player } = a;
  if (!player) return;
  const source = chest(unit);
  const mirror = source.clone().lerp(chest(player), 0.72);
  mirror.y += 3.5;
  const pen = inkStrokes();
  pen.arc(4, 0.48, 0xffd6a8);
  pen.arc(3.3, 0.25, 0xff9d83, 0.28, 5.1, 0.75);
  pen.star(0, 0, 2.4, 0xffdec4);
  const disc = pen.mesh({ glow: true, depthTest: false, order: 8 });
  disc.position.copy(mirror);
  disc.rotation.y = -0.32;
  disc.rotation.z = -0.51;
  playEdgeSurge(unit, red, { durMs: 482 });
  await Promise.all([
    showInk(ctx, deps.scene, disc, 611, p => {
      disc.scale.setScalar(0.3 + 1.15 * Math.sin(p * Math.PI));
      disc.material.opacity = Math.min(1, 4 * (1 - p));
      disc.rotation.z = -0.51 + p;
    }),
    (async () => {
      await brushFlight(a, { from: source, to: mirror, kind: 'star', color: ice, duration: 267 });
      pulse(a, mirror, red, 830);
      await brushFlight(a, { from: mirror, to: source, kind: 'star', color: red, duration: 218, scale: 1.49 });
      a.releaseBeat?.();
    })(),
  ]);
}

// 一宣一应。除攻击外的特殊起手，其中几拍（免税、接地、错行）完全没有攻击。
function support(a, color) {
  const { args, ctx, deps, unit, kinds } = a;
  switch (args.fx) {
    case 'grounded': {
      const at = a.origin?.('bolt') ?? chest(unit, 0.64);
      const floor = unit.position.clone();
      pulse(a, floor, ice, 230);
      return Promise.all([-1, 1].map(side => zapArc(ctx, deps, {
        from: at, to: { x: floor.x + side * 6.8, y: floor.y, z: floor.z },
        lifeMs: 270, reachMs: 113, width: 5,
      }).promise));
    }
    case 'muster': return call(a, brass);
    case 'rodUp': case 'stoneGate': return shieldUp(a, color);
    case 'receipt': return volley(a, 'page', brass, { arc: 8.2, ms: 445, scale: 0.85 });
    case 'patch': return mend(a, 'stone', jade);
    case 'twinWard': return mend(a, 'star', color);
    case 'stitch': return mend(a, 'needle', brass);
    case 'reflect': return reverseBeam(a);
    case 'stars': return mend(a, 'star', ice);
    case 'prompt': return call(a, ash);
    case 'print': return Promise.all([pages(ctx, deps.scene, unit, true), pause(a, 295)]);
    case 'lostLine':
      aside(deps, unit, '等等，\n念到哪儿了？');
      return Promise.all([pages(ctx, deps.scene, unit, true), dazeSway({ color: ash })(a)]);
    case 'fogBank': return call(a, jade, 'wraith');
    case 'recall': return Promise.all([pages(ctx, deps.scene, unit, true), pause(a, 327)]);
    case 'wings': return Promise.all([shieldUp(a, ice), unfold({ ctx, scene: deps.scene, unit }).promise]);
    case 'siphon': {
      if (!a.player) return 'generic';
      const from = chest(a.player), to = chest(unit);
      return Promise.all([-1, 1].map(sign => brushFlight(a, {
        from, to, kind: 'star', color, arc: sign * 6.5, duration: 427, scale: 0.85,
        land: () => { if (sign > 0) pulse(a, to, color); },
      })));
    }
  }
  if (kinds.includes('summon')) return call(a, color);
  if (kinds.includes('defend')) return shieldUp(a, color);
  if (kinds.includes('buff') || kinds.includes('strongBuff')) {
    return gatherFocus({ size: 9, vein: rgb(color), motes: 5, moteColor: color })(a);
  }
  return 'generic';
}

function actors(ids, color, attack, { ranged = false, prepare } = {}) {
  const base = rgb(color);
  const pal = { color: base, hot: base.map(c => 0.39 + c * 0.88), rim: base, flashColor: color, sparkColor: color };
  for (const id of ids.split(' ')) {
    if (ranged) registerEnemyNoLunge(id);
    registerEnemyHitTheme(id, { pal });
    registerEnemyAct(id, a => {
      const attacks = a.kinds.some(isAttackKind);
      const act = attacks ? attack : next => prepare?.(next) ?? support(next, color);
      if (a.deps.palace && a.unit.motion) return performPalaceAct(a, act, color, attacks && !ranged);
      return act(a);
    });
  }
}
const ranged = (ids, color, kind, opts, prepare) =>
  actors(ids, color, a => volley(a, kind, color, opts), { ranged: true, prepare });
function melee(ids, color, stance, prepare) {
  actors(ids, color, a => strikeWindup(stance, { color, heavy: a.kinds.includes('heavy') })(a), { prepare });
}

// 锁定、开印和仪典，先在施术者身后落一个印。各层环的半径和旋向不同。
export function sealWheel(ctx, scene, unit, color, { phase = 0, ms = 545, closing = false } = {}) {
  const group = new THREE.Group();
  group.name = 'examSeal';
  group.position.copy(chest(unit, 0.54));
  group.rotation.y = unit._rig.rotation.y;
  const r = unitH(unit) * 0.56;
  const rings = [];
  for (let i = 0; i < 2; i++) {
    const strokes = inkStrokes();
    const radius = r * (1 + 0.25 * i);
    const count = (phase + 2) * 2 + i;
    for (let k = 0; k < count; k++) {
      const a = k * 2 * Math.PI / count;
      strokes.arc(radius, i ? 0.31 : 0.68, color, a, 5.63 / count, 0.74);
      const at = n => [Math.cos(a) * n, Math.sin(a) * n];
      if (!i) strokes.stroke([at(radius * 0.82), at(radius), at(radius * 1.44)], 1.21, 0xffeac1, 0.97);
      else strokes.star(...at(radius), 1.65, color);
    }
    const ring = strokes.mesh({ glow: true, order: 3 });
    rings.push(ring);
    group.add(ring);
  }
  return showInk(ctx, scene, group, ms, t => {
    const p = closing ? 1 - t : t;
    for (const [i, obj] of rings.entries()) {
      obj.rotation.z = p * (i ? -3 : 2.14);
      obj.scale.setScalar(0.49 + (i ? 0.98 : 0.72) * (1 - (1 - p) ** 3));
      obj.material.opacity = Math.min(1, p * 7, (1 - p) * 3);
    }
  });
}

export function registerChapterActs(registerScript) {
  // 第二章。宫城的铁器、火铳、闪电和作答的两种颜色。
  melee('corpGuard corpGuardB palaceGuard ironGuard soldier legionnaire legionnaireB courtSquire', steel, 'rear');
  melee('corpAssassin corpAssassinB killer spy spyB', plum, 'lash');
  ranged('recruitGunner recruitGunnerB recruitGunnerC sniper sniperB', brass, 'slug', { ms: 237 });
  ranged('apprentice apprenticeB apprenticeC channeler', ice, 'mist', { arc: 4.25 });
  ranged('burnBot burnBotB burnBotC', red, 'fire', { arc: 2.4 });
  ranged('bugler lateBugler', brass, 'bell', {}, a =>
    a.args.fx === 'muster' && a.targets.length
      ? Promise.all([call(a, brass), mend(a, 'bell', brass)]) : call(a, brass));
  ranged('lampClerk', brass, 'bead', { arc: 8.5 });
  actors('wireGuard', ice, a => thunder(a, ice), { ranged: true });
  const twin = (color, sky) => a => {
    if (a.args.fx === 'severed') aside(a.deps, a.unit, '喂……\n再答我一声。');
    return thunder(a, color, { sky });
  };
  actors('oracleYes', ice, twin(0xcdeaff, true), { ranged: true });
  actors('oracleNo', plum, twin(0xf17bc8, false), { ranged: true });
  melee('knightCommander', brass, 'rear', a => a.kinds.includes('defend') ? shieldUp(a, brass) : call(a, brass));
  actors('candleWarden', red, a => {
    if (a.args.fx === 'toll') {
      a.deps.notify?.('thunder');
      const ringing = volley(a, 'bell', brass, { scale: 1.66, ms: 466 });
      if (a.kinds.includes('defend')) return Promise.all([ringing, shieldUp(a, brass)]);
      return Promise.all([ringing, volley(a, 'fire', red, { arc: 7, scale: 1.32 })]);
    }
    return volley(a, 'fire', red, { arc: 7, scale: 1.32 });
  }, { ranged: true });
  ranged('bishopMarchand', brass, 'fire', { arc: 8, scale: 1.28 }, a =>
    a.kinds.includes('debuff') ? volley(a, 'mist', 0xb35b65, { arc: -4.3, scale: 1.21 })
      : mend(a, 'star', 0xffcf86));

  // 第三章。井里穿出的回声、断桥石粉、代班程序的纸页。
  ranged('echoShade', 0x98c9bc, 'wind', { arc: -2.7 });
  ranged('wellBell', 0xded7a1, 'bell', { scale: 1.17 });
  ranged('tabletMender', ash, 'stone', { arc: 10 });
  ranged('ferryKeeper', jade, 'wind', { arc: -5, scale: 1.65 });
  melee('gargoyle rockshell bridgeStatue lastSentinel', ash, 'crouch');
  melee('tippler', brass, 'blob', a => dazeSway({ color: brass })(a));
  melee('manorLord gluttonLord footmanImp', red, 'rear');
  melee('corruptLord corruptSeedA corruptSeedB corruptSeedC', jade, 'lash');
  ranged('demolitions', red, 'fire', { arc: 12 });
  ranged('hunter', steel, 'arrow', { arc: 5.7 });
  ranged('tallySpirit', brass, 'bead', { arc: 1.6 });
  ranged('windRaccoon', jade, 'wind', { arc: 2.1 });
  ranged('greenhouseQueen butterflyLarva', 0xade68a, 'leaf', { arc: 7.2, scale: 1.38 });
  ranged('essenceEater', 0xad89f9, 'mist', { arc: -3.9 });
  ranged('understudy', ash, 'page', { arc: 6.2, scale: 1.5 });
  registerEnemySpawnGarnish('understudy', (stage, unit) => {
    aside(stage, unit, '括号，挺胸，\n括号。');
    stage._fxRunScript(ctx => pages(ctx, stage.scene, unit));
  });
  ranged('intactDrone', ice, 'slug', { scale: 1.5, ms: 268 });
  registerShellScript(registerScript);
  actors('divineShell', ice, a => {
    switch (a.args.fx) {
      case 'feathers': return fireWings(a);
      case 'meltdown': return volley(a, 'fire', red, { scale: 1.84, arc: 3.56 });
      case 'dive': return volley(a, 'slug', ice, { ms: 321, scale: 2.36, arc: 16 });
      default: return volley(a, 'slug', ice, { scale: 1.5, ms: 268 });
    }
  }, { ranged: true });

  // 第四章。字、墨、针和星光。
  ranged('pageBinder', ash, 'needle', { arc: 1.8 });
  ranged('nightPress censorScribe inkTideCore acadMonitor', plum, 'ink', { arc: 2.3 });
  ranged('starReader oracleOrb', ice, 'star', { arc: 9.2 });
  ranged('meridianEye', brass, 'star', { ms: 264, scale: 1.29 });
  ranged('tomeWarden dustkeeper', steel, 'page', { arc: 5.5 });
  ranged('candleSpirit', brass, 'fire', { arc: 4.15 });
  ranged('galeGolem', jade, 'wind', { scale: 1.37 });
  ranged('ledgerImp', ash, 'bead', { arc: 2.5 });
  ranged('tuningFork', steel, 'bell', { scale: 1.36 });
  ranged('repeaterBallista', brass, 'arrow', { ms: 267 });
  ranged('riteAltar', plum, 'star', { arc: -3 });
  melee('archiveColossus wardStatue shieldBearer', steel, 'crouch');
  melee('bookWorm bookDevourer binderPython', plum, 'lash');
  ranged('weirdRemi', 0x9cb4fc, 'ink', { arc: 9.92, scale: 1.4 }, a =>
    a.kinds.includes('debuff') ? volley(a, 'page', plum, { arc: 5.4 }) : call(a, plum, 'wraith'));
  ranged('frostGeneral', ice, 'arrow', { arc: 7.6, scale: 1.35 });
  melee('jadeGeneral', jade, 'crouch', a => shieldUp(a, jade));
  melee('redGeneral', red, 'rear', a => call(a, red));
  actors('masterEcho', brass, a => {
    switch (a.args.fx) {
      case 'mind': return volley(a, 'page', ash, { arc: 10.7, scale: 1.4 });
      case 'body': return volley(a, 'fire', red, { arc: 0.7, scale: 1.55 });
      default: return volley(a, 'bell', brass, { arc: -1.7, scale: 1.65 });
    }
  }, { ranged: true });

  // 考核壁落下。第一次亮红、收紧，第二次由脚底向外迸开。
  registerScript('bosses/exam', async ({ ctx, args, unitById, scene, particles, cast, shake, notify, say }) => {
    const unit = unitById(args.unit);
    if (!unit || unit._dead) return;
    const final = args.phase === 2;
    aside({ say }, unit, final ? '再陪我\n过两招。' : '这招，\n你接得住吗？');
    notify?.('phaseChange');
    const color = final ? 0xffcf72 : 0xff8052;
    const deps = { scene, particles, cast, shake };
    pulse({ ctx, deps }, chest(unit), color, 1740);
    playEdgeSurge(unit, color, { durMs: 800 });
    shake?.impulse?.(final ? 2.35 : 1.1);
    await Promise.all([
      sealWheel(ctx, scene, unit, color, { phase: args.phase, ms: 838, closing: !final }),
      groundRing(ctx, deps, { at: unit.position, size: unitH(unit) * 1.11, ms: 690, color: rgb(color) }),
    ]);
  });
}
