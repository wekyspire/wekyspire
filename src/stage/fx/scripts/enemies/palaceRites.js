// 宫廷招式的另一端也在场内。援护跟人，金线跟器皿，仪式缺少布景时退回角色自己的手势。
// 只读这一拍的意图和已出场的对象。交还节拍后，余光仍归原剧本管理。
import * as THREE from 'three';
import { OATH, PRESENT, VERDICT } from '../../../animator/palacePoses.js';
import { STAFF, SWORD, HAND, CLOCK, LANTERN } from '../../../animator/palaceSockets.js';
import { inkStrokes, showInk } from '../../inkGeometry.js';
import { relay, onBody } from '../../relay.js';
import { pulse, volley, thunder } from './brushFlights.js';
import { unitH, playEdgeSurge, plateSeal } from './fxPieces.js';

const gold = 0xf6c376, cold = 0xa3ddff, wine = 0xf49693;
const { smoothstep } = THREE.MathUtils;
const TAU = Math.PI * 2;
const torso = [0.5, 0.55];
const present = (a, id) => a.deps.cast.query('unit:').map(item => item.handle)
  .filter(u => u._defId === id && u.visible && !u._dead);

// 两端亮起来的时点取自同一次飞行。弦上的光只在抬杖时借道，不提前挂盾。
function cover(a, ally, color) {
  const twin = STAFF[a.unit._defId];
  const from = onBody(a.unit, twin ?? [0.39, 0.64]);
  const to = onBody(ally, STAFF[ally._defId] ?? torso);
  return relay(a, { from, to, color, arc: twin ? 4.1 : 6.72, travel: 248,
    draw(p) {
      p.stroke([[-1.46, 1], [0, 1.61], [1.46, 1], [1.08, -0.51], [0, -1.83],
        [-1.08, -0.51], [-1.46, 1]], 0.42, 0xfff4cf);
      p.star(0, 0, 1.03, color);
    },
    arrive(at) {
      if (!ally._dead) {
        pulse(a, at, color, 456);
        playEdgeSurge(ally, color, { durMs: 294 });
        a.deps.sound?.('steel', { rate: 1.28, volume: 0.52, pan: at.x / 95 });
      }
      a.releaseBeat?.();
    },
  });
}

function decree(a, anchors) {
  const from = onBody(a.unit, SWORD);
  const guards = present(a, 'courtSquire');
  const points = guards.length ? guards.map(u => onBody(u, [0.35, 0.62]))
    : [anchors?.left, anchors?.right].filter(Boolean);
  if (!points.length) return null;
  a.deps.sound?.('steel', { rate: 0.9, volume: 0.78, pan: 0.15 });
  return Promise.all(points.map((to, i) => relay(a, {
    from, to, color: i ? cold : gold, travel: 217 + i * 91, arc: 7.6 + i * 2.63,
    arrive(at) {
      const u = guards[i];
      if (u && !u._dead) {
        u.motion.play(OATH, { lane: 'reply', power: 0.8 });
        playEdgeSurge(u, gold, { durMs: 362 });
      }
      a.deps.particles?.spawn?.(at.x, at.y, { z: at.z, color: gold, size: 0.92,
        count: 11, speed: 7, vy: 1.3, gravity: -18, ttl: 0.48 });
      if (i === points.length - 1) {
        a.deps.notify?.('palaceAct', { force: 0.95 });
        a.releaseBeat?.();
      }
    },
  })));
}

// 卡珊亲手制止的是附加钟声。持有的火焰和添烛动作仍照常进行。
function toll(a, bell) {
  const { unit, kinds, deps, ctx, player } = a;
  if (!player || !bell) return null;
  const at = bell(new THREE.Vector3());
  const waves = new THREE.Group();
  waves.name = 'palace:toll';
  const bands = [0, 1, 2].map(i => {
    const pen = inkStrokes();
    pen.arc(1, 0.047, i ? gold : 0xffe5ac, 0.02, TAU - 0.04, 0.28);
    if (!i) for (let j = 0; j < 12; j++) {
      const angle = j * TAU / 12;
      const mark = r => [r * Math.cos(angle), r * Math.sin(angle)];
      pen.stroke([mark(0.89), mark(1.12)], 0.051, 0xfff2cc, 0.68);
    }
    const band = pen.mesh({ glow: true, order: 4 });
    waves.add(band);
    return band;
  });
  const clock = onBody(unit, CLOCK);
  const center = new THREE.Vector3(), target = player.position.clone();
  target.y += unitH(player) * 0.51;
  const shield = kinds.includes('defend');
  deps.sound?.('toll', { pan: -0.21, rate: 0.97 });
  deps.notify?.('palaceAct', { force: 1, rite: 'toll' });
  pulse(a, at, gold, 1010);
  let released = false;
  const wave = showInk(ctx, deps.scene, waves, 717, p => {
    clock(center);
    for (const [i, band] of bands.entries()) {
      const q = Math.max(0, (p - i * 0.116) / (1 - i * 0.116));
      const reach = smoothstep(q, 0.02, 0.79);
      // 远端铜钟先响。波纹在落地钟接力，再掠过战线。用三维坐标保留近大远小。
      if (!i) band.position.lerpVectors(at, target, reach);
      else band.position.lerpVectors(center, target, reach);
      if (deps.renderCamera) band.quaternion.copy(deps.renderCamera.quaternion);
      band.rotateY(0.67);
      band.rotateZ(0.5 * q);
      band.scale.setScalar(3.8 + q * (13 - i * 1.8));
      band.material.opacity = smoothstep(q, 0, 0.12) * (1 - smoothstep(q, 0.52, 1)) * (0.91 - i * 0.14);
    }
    // 烛火先到时由火弹放行。添烛这拍只有钟波会命中，交给正式伤害节拍溅水。
    if (shield && !released && p >= 0.67 && !ctx.killed) {
      released = true;
      a.releaseBeat?.();
    }
  });
  const normal = shield
    ? plateSeal(ctx, deps, { at: unit.position, h: unitH(unit), color: gold, ms: 375 }).promise
    : volley(a, 'fire', 0xf08353, { arc: 7, scale: 1.26, ms: 292 });
  return Promise.all([wave, normal]);
}

function prayer(a, cup) {
  if (!cup) return null;
  const to = onBody(a.unit, HAND);
  const { deps, ctx } = a;
  const drink = (i, color) => relay(a, {
    from: cup, to, color, arc: i ? 13.8 : 9.7, travel: 339 + i * 51, size: i ? 0.69 : 1.06,
    draw(p) {
      p.stroke([[-1.6, 0], [0, 0], [1.9, 0]], 1.38, color, 1);
      p.star(0.4, 0.11, 1.36, 0xffd4a2);
    },
    arrive(at) {
      if (i || ctx.killed) return;
      playEdgeSurge(a.unit, gold, { durMs: 462 });
      pulse(a, at, gold, 710);
      deps.sound?.('chime', { rate: 0.68, volume: 0.65, pan: 0.25 });
      a.releaseBeat?.();
    },
  });
  deps.notify?.('palaceAct', { force: 1, rite: 'prayer' });
  return Promise.all([drink(0, 0xffc268), drink(1, 0xec6977)]);
}

function receipt(a) {
  if (!a.player) return null;
  return relay(a, {
    from: onBody(a.unit, LANTERN), to: onBody(a.player, torso),
    color: gold, arc: 9.2, travel: 363, paper: true, size: 1.18,
    draw(p) {
      p.stroke([[-1.98, 0], [1.98, 0]], 2.63, 0xffe5bc);
      p.stroke([[-1.93, 1.26], [0, -0.14], [1.93, 1.26]], 0.17, 0xa96940);
      p.stroke([[-0.42, -0.13], [0.42, -0.13]], 0.78, 0x98382a);
    },
    arrive(at) {
      a.deps.sound?.('deal', { rate: 0.81, volume: 0.74, pan: -0.31 });
      a.deps.particles?.spawn?.(at.x, at.y, { z: at.z, color: 0x9ddfcb, size: 1.04,
        count: 17, speed: 5.7, vy: 4.2, gravity: -0.85, ttl: 0.49 });
      a.releaseBeat?.();
    },
  });
}

function answer(a, anchors) {
  const { unit, args } = a;
  const yes = args.fx === 'yes';
  const from = anchors?.[args.fx];
  if (!from) return null;
  const color = yes ? cold : wine;
  const to = onBody(unit, STAFF[unit._defId]);
  // 雷随接杖点亮。时间线快进或中止时不留独立的延时回调。
  const travel = VERDICT.marks.strike - VERDICT.marks.cast;
  let strike;
  return relay(a, { from, to, color, travel, arc: 6.6, size: 1.14,
    draw(p) {
      if (yes) p.arc(1.52, 0.51, 0xffefbd);
      else for (const d of [-1, 1]) p.stroke([[-1.26, d * 1.26], [1.26, -d * 1.26]], 0.54, 0xffc1ad);
    },
    arrive() {
      if (!unit._dead) strike = a.ctx.spawn(ctx => thunder({ ...a, ctx }, color, { sky: yes }));
    },
  }).then(() => strike?.promise);
}

// 号手先吹一声，余下的每个打击段各由一名在场同伴应声。段数仍以原行动为准。
function rollCall(a) {
  const { unit, deps } = a;
  const row = deps.cast.query('unit:').map(v => v.handle)
    .filter(u => u.side === 'enemy' && u !== unit && u.visible && !u._dead)
    .sort((u, v) => u.position.x - v.position.x);
  const origin = (kind, i = 0) => {
    const u = row[i - 1];
    if (!u || u._dead || !u.visible) return a.origin(kind);
    u.motion.play(PRESENT, { lane: 'reply', blendMs: 48 });
    playEdgeSurge(u, gold, { durMs: 279 });
    deps.sound?.('catch', { pan: u.position.x / 90, volume: 0.55, rate: 1.14 - i * 0.09 });
    return u.bodyAnchor(0.4, 0.67);
  };
  return volley({ ...a, origin }, 'bell', gold, { arc: 4.37 });
}

export function palaceRite(a) {
  const { unit, kinds, args, targets } = a;
  const anchors = a.deps.cast.get('palace:works')?.anchors;
  if (args.fx === 'rollCall') return rollCall(a);
  if (args.fx === 'twinWard' && targets[0]) {
    return cover(a, targets[0], unit._defId === 'oracleYes' ? cold : wine);
  }
  if (args.fx === 'yes' || args.fx === 'no') return answer(a, anchors);
  if (args.fx === 'receipt') return receipt(a);
  if (unit._defId === 'knightCommander' && !kinds.includes('defend')) return decree(a, anchors);
  if (unit._defId === 'courtSquire' && kinds.includes('defend')) {
    const master = present(a, 'knightCommander')[0];
    if (master) return cover(a, master, gold);
  }
  if (unit._defId === 'candleWarden' && args.fx === 'toll') return toll(a, anchors?.bell);
  if (unit._defId === 'bishopMarchand' && kinds.includes('buff')) return prayer(a, anchors?.cup);
  return null;
}
