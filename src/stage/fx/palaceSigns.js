// 宫殿读招。位置取本帧变形后的杖、针、算珠。常驻件只更新已有节点，不在套招期间创建材质。
import * as THREE from 'three';
import { PASS, ANSWER, ALONE } from '../animator/palacePoses.js';
import { STAFF, RODS, LANTERN, ABACUS, CLOCK } from '../animator/palaceSockets.js';
import { inkStrokes } from './inkGeometry.js';
import { unitH } from './scripts/enemies/fxPieces.js';

const { lerp, smoothstep } = THREE.MathUtils;
const TAU = Math.PI * 2;
const frost = 0x99dafa, wine = 0xf99a98;
const cue = (actor, clip) => actor.motion?.play(clip, { lane: 'reply', blendMs: 80 });
const tip = (u, out) => u.bodyAnchor(...STAFF[u._defId], out);

// 守钟人和落地钟在同一幅立绘上。将鸣时才照亮刻度，避开时摆锤刹住，
// 留下半圈冷光。直接读档或第一次看见已静止的钟，不补放刹车声。
export function warningBell(sound) {
  const root = new THREE.Group(), dial = inkStrokes(), arm = inkStrokes();
  for (let i = 0; i < 12; i++) {
    const a = i * TAU / 12;
    const tick = r => [Math.sin(a) * r, Math.cos(a) * r];
    dial.stroke([tick(0.081), tick(i % 3 ? 0.096 : 0.105)], 0.006, 0xffefd1, 0.3);
  }
  for (let i = 0; i < 2; i++) dial.arc(0.075, 0.006, 0xffffff, Math.PI * i + 0.08, Math.PI - 0.16, 0.4);
  arm.stroke([[0, 0.286], [0, 0.038]], 0.0055, 0xffca7d, 0);
  arm.arc(0.046, 0.008, 0xffdd89);
  arm.star(0, 0, 0.047, 0xffab62);
  const face = dial.mesh({ glow: true, order: 5 });
  const pendulum = new THREE.Group();
  const bob = arm.mesh({ glow: true, order: 5 });
  bob.position.y = -0.43;
  pendulum.add(bob);
  root.add(face, pendulum);
  let before, degree = 0, seen = 0;
  function update(dt, t, unit, other, view) {
    const fx = view.intention?.fx;
    const k = 1 - Math.exp(-dt * 12);
    if (before === 'toll' && fx === 'muted') sound?.('catch', { pan: 0.34, volume: 0.74, rate: 0.71 });
    before = fx;
    degree = lerp(degree, fx === 'toll' ? 1 : 0, k);
    seen = lerp(seen, fx === 'toll' || fx === 'muted' ? 1 : 0, k);
    root.visible = seen > 0.01 && unit.hasArt;
    if (!root.visible) return;
    unit.bodyAnchor(...CLOCK, root.position);
    root.rotation.y = unit._rig.rotation.y;
    root.translateZ(0.62);
    root.scale.setScalar(unitH(unit));
    pendulum.rotation.z = Math.sin(t * 5.7) * degree * 0.185;
    face.material.color.setRGB(0.32 + degree * 0.68, 0.76, 1 - degree * 0.64);
    face.material.opacity = seen * (0.4 + degree * (0.5 + 0.1 * Math.sin(t * 6.91)));
    bob.material.opacity = seen * (0.08 + degree * 0.83);
  }
  return { root, update };
}

function stamp(yes) {
  const pen = inkStrokes();
  if (yes) {
    pen.arc(0.152, 0.024, 0xffde94);
    pen.arc(0.119, 0.01, 0xfff6df);
  } else {
    for (const d of [-1, 1]) {
      pen.stroke([[-0.145, d * 0.144], [0, 0], [0.145, -d * 0.144]], 0.054, 0xff926e, 0.6);
      pen.stroke([[-0.14, d * 0.14], [0, 0], [0.14, -d * 0.14]], 0.016, 0xffefda);
    }
  }
  return pen.mesh({ glow: true, order: 5 });
}

// 弦的两端取实际世界坐标。沿线的光只在判定切换时传一次。失去同伴时，
// 保留最后一帧对端的位置，线向幸存者回弹。直接读入独处快照不会凭空多演一回。
export function twinLine(sound) {
  const root = new THREE.Group(), thread = inkStrokes(), ember = inkStrokes();
  const sag = q => 3.47 * Math.sin(q * Math.PI);
  for (const side of [-1, 1]) {
    thread.stroke(Array.from({ length: 27 }, (_, i) => {
      const q = i / 26;
      return [q * 25, -sag(q) + side * 0.45 * Math.sin(3 * q * Math.PI)];
    }), 0.18, side > 0 ? wine : frost, 0.53);
  }
  const line = thread.mesh({ glow: true, order: 4 });
  ember.star(0, 0, 1.84, 0xfff8ef);
  ember.arc(1.3, 0.22, 0xffefd7, 0, TAU * 0.81, 0.8);
  const flame = ember.mesh({ glow: true, order: 5 });
  const seals = [stamp(true), stamp(false)];
  root.add(line, flame, ...seals);
  const a = new THREE.Vector3(), b = a.clone(), x = a.clone(), y = a.clone(), z = a.clone();
  const basis = new THREE.Matrix4();
  let turn = null, from = 0.5, p = 0.5, age = 1, snap = null;
  let linked = false;

  function update(dt, t, u, v, left, right) {
    const alone = !right;
    let recoil = 0;
    if (!u.hasArt || (!alone && (!v?.visible || v._dead || !v.hasArt))) {
      root.visible = false;
      return;
    }
    if (alone) {
      if (!linked || snap >= 0.53) { root.visible = false; return; }
      const yes = u._defId === 'oracleYes';
      if (snap == null) {
        snap = 0;
        cue(u, ALONE);
        sound?.('steel', { volume: 0.66, rate: 0.71, pan: u.position.x / 80 });
      }
      recoil = smoothstep(snap, 0.045, 0.47);
      tip(u, yes ? a : b);
      // 先甩出松弛的线头，最后连同弧垂和余光一起收回杖尖。
      line.scale.y = (1 - recoil) * (1 + Math.sin(recoil * Math.PI) * 1.65);
      const fade = 1 - smoothstep(recoil, 0.65, 1);
      line.material.opacity = 0.84 * fade;
      flame.material.opacity = fade;
      seals[0].visible = seals[1].visible = false;
      snap += dt;
    } else {
      const next = left.intention?.fx === 'yes' ? 0 : right.intention?.fx === 'no' ? 1 : null;
      if (next != null && next !== turn) {
        if (turn != null && linked) {
          from = p;
          age = 0;
          cue(next ? u : v, PASS);
          cue(next ? v : u, ANSWER);
          sound?.('catch', { pan: -0.15, rate: next ? 0.78 : 1.04, volume: 0.76 });
        } else p = from = next;
        turn = next;
      }
      linked = true;
      snap = null;
      age += dt;
      tip(u, a);
      tip(v, b);
      const cross = smoothstep(age, 0.04, 0.36);
      const ping = Math.sin(cross * Math.PI);
      p = lerp(from, next ?? 0.5, cross);
      const glow = 1 - smoothstep(age, 0.36, 0.74);
      line.scale.y = 1 - 0.57 * ping;
      line.material.opacity = next == null ? 0.12 : 0.53 + ping * 0.44;
      flame.material.opacity = next == null ? 0 : 0.48 + 0.51 * glow;
      flame.material.color.setHex(next ? wine : frost);
      for (let i = 0; i < 2; i++) {
        const actor = i ? v : u, seal = seals[i];
        seal.visible = i === next;
        if (!seal.visible) continue;
        seal.position.copy(i ? b : a);
        seal.rotation.y = actor._rig.rotation.y;
        seal.translateZ(0.34);
        seal.scale.setScalar(unitH(actor));
        seal.material.opacity = (0.4 + 0.114 * Math.sin(t * 3.92) + glow * 0.48) * cross;
      }
    }
    x.subVectors(b, a);
    const span = x.length();
    if (span < 0.001) { root.visible = false; return; }
    x.normalize();
    y.set(0, 1, 0).projectOnPlane(x).normalize();
    z.crossVectors(x, y);
    line.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z));
    line.position.copy(a);
    if (alone && u._defId === 'oracleNo') line.position.lerp(b, recoil);
    const length = span * (1 - recoil);
    line.scale.x = length / 25;
    const q = lerp(0.18, 0.82, p) + 0.024 * Math.sin(t * 3.1);
    flame.position.copy(line.position).addScaledVector(x, q * length).addScaledVector(y, -sag(q) * line.scale.y);
    flame.rotation.y = u._rig.rotation.y;
    flame.rotation.z = t * 0.85;
    flame.scale.setScalar(0.68 + 0.16 * Math.sin(t * 5) + (alone ? 0.39 : 0.55 * (1 - smoothstep(age, 0.18, 0.46))));
  }
  return { root, update };
}

// 雷针熄灭时，最后一点电顺针尖滑下。被盾吃掉的命中也按快照退掉一根。
export function lightningRods(sound) {
  const root = new THREE.Group();
  const rods = RODS.map((uv, i) => {
    const rod = inkStrokes();
    rod.stroke([[0, -1.3], [0, 0], [0, 1.26]], 0.29, 0xb5dff7, 0.79);
    rod.arc(0.72, 0.19, 0x9dd5eb);
    rod.star(0, 0, 1.41, 0xb5f8ff);
    const m = rod.mesh({ glow: true, order: 6 });
    root.add(m);
    return { uv, m, power: 0, phase: i * 1.46 };
  });
  let last = 0;
  function update(dt, t, unit, other, view) {
    const { fx, hits } = view.intention ?? {};
    const count = fx === 'forkedBolt' ? hits : 0;
    if (count < last && (fx === 'grounded' || fx === 'forkedBolt')) {
      sound?.('catch', { rate: 0.79 + count * 0.17, pan: unit.position.x / 84, volume: 0.61 });
    }
    last = count;
    for (const [i, rod] of rods.entries()) {
      const { m, uv, phase } = rod;
      const on = i < count;
      rod.power = lerp(rod.power, on ? 1 : 0, 1 - Math.exp(-dt * 12));
      m.visible = rod.power > 0.02 && unit.hasArt;
      if (!m.visible) continue;
      unit.bodyAnchor(...uv, m.position);
      m.rotation.y = unit._rig.rotation.y;
      m.translateZ(0.47);
      if (!on) m.position.y -= (1 - rod.power) * 3.5;
      m.scale.setScalar(unitH(unit) * rod.power / 19);
      m.material.opacity = rod.power * (0.83 + Math.sin(t * 6 + phase) * 0.17);
    }
  }
  return { root, update };
}

export function clerkLamp(sound) {
  const root = new THREE.Group(), pen = inkStrokes();
  pen.star(0, 0, 0.96, 0xffe9ad);
  pen.arc(0.48, 0.16, 0xf7ce7c);
  const bead = pen.mesh({ glow: true, order: 6 });
  root.add(bead);
  let paid, age = 1;
  const origin = new THREE.Vector3();
  function update(dt, t, unit, other, view) {
    const { fx } = view.intention ?? {};
    const receipt = fx === 'receipt';
    if (!unit.hasArt || (!receipt && fx !== 'abacus')) { root.visible = false; return; }
    if (paid !== undefined && paid !== receipt) {
      age = 0;
      if (receipt) sound?.('catch', { volume: 0.61, rate: 1.39, pan: unit.position.x / 84 });
    }
    paid = receipt;
    age += dt;
    const k = smoothstep(age, 0, 0.34);
    unit.bodyAnchor(...LANTERN, origin);
    unit.bodyAnchor(...ABACUS[0], bead.position);
    bead.position.lerp(origin, paid ? k : 1 - k);
    bead.position.y += Math.sin(k * Math.PI) * 2.5;
    bead.rotation.y = unit._rig.rotation.y;
    bead.translateZ(0.39);
    bead.material.opacity = 0.66 + 0.2 * Math.sin(t * 3.9);
    bead.scale.setScalar((paid ? 1.65 : 0.92) + Math.sin(k * Math.PI));
  }
  return { root, update };
}
