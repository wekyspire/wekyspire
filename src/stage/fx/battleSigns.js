// 敌人身体上的读招线索。只读已经上屏的快照，回放与实战共享，不提前泄露下一拍。
// 针亮几根就有几道雷，双子的火种朝将出手的一方走。没有额外的常驻文字或进度条。
import * as THREE from 'three';
import { GpuResourceScope } from '../gpuResources.js';
import { inkStrokes, showInk } from './inkGeometry.js';
import { unitH, unitW } from './scripts/enemies/fxPieces.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(1, 0, 0);
const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;

function twinLine() {
  const root = new THREE.Group();
  const thread = inkStrokes(), ember = inkStrokes();
  const sag = q => 3.1 * Math.sin(q * Math.PI);
  for (const side of [-1, 1]) {
    thread.stroke(Array.from({ length: 19 }, (_, i) => {
      const q = i / 18;
      return [q * 25, -sag(q) + side * 0.47 * Math.sin(3 * q * Math.PI)];
    }), 0.23, side > 0 ? 0xd590ec : 0x9cd8fc, 0.48);
  }
  const line = thread.mesh({ glow: true, order: 4 });
  ember.star(0, 0, 1.65, 0xfff8ef);
  ember.arc(1.28, 0.18, 0xd4edff, 0, TAU * 0.77, 0.75);
  const flame = ember.mesh({ glow: true, order: 5 });
  for (const e of [line, flame]) root.add(e);
  const start = new THREE.Vector3(), dir = new THREE.Vector3();
  let p = 1, brightness = 0;
  function update(dt, t, u, v, left, right) {
    const yes = left?.intention?.fx === 'yes';
    const no = right?.intention?.fx === 'no';
    const active = !left?.isDead && !right?.isDead && !!v && !v._dead && !u._dead;
    if (!active || !u.visible || !v.visible) { root.visible = false; return; }
    root.visible = true;
    const linked = yes || no;
    brightness = lerp(brightness, linked ? 1 : 0.08, 1 - Math.exp(-dt * 11));
    start.copy(u.position);
    start.y += unitH(u) * 0.65;
    dir.copy(v.position);
    dir.y += unitH(v) * 0.65;
    dir.sub(start);
    line.position.copy(start);
    line.scale.x = dir.length() / 25;
    line.quaternion.setFromUnitVectors(UP, dir.normalize());
    line.material.opacity = brightness * 0.74;
    p = lerp(p, yes ? 0.18 : no ? 0.82 : 0.5, 1 - Math.exp(-dt * 6.7));
    const q = p + Math.sin(t * 3.1) * 0.038;
    flame.position.set(q * 25 * line.scale.x, -sag(q), 0).applyQuaternion(line.quaternion).add(start);
    flame.rotation.y = 0.48;
    flame.rotation.z = t * 0.71;
    flame.material.color.setHex(yes ? 0x9bfcff : 0xff93d3);
    flame.material.opacity = brightness;
    flame.scale.setScalar(0.91 + Math.sin(t * 5) * 0.18);
  }
  return { root, update };
}

function lightningRods() {
  const root = new THREE.Group(), rods = [];
  for (const side of [-1, 1]) for (const outside of [false, true]) {
    const rod = inkStrokes();
    rod.stroke([[0, 0], [0, 2.1], [0, 4]], 0.54, 0xb5dff7, 0.79);
    rod.star(0, 4, 1.35, 0x87f7ff);
    const m = rod.mesh({ glow: true, order: 6 });
    m.rotation.z = -(outside ? 0.77 : 0.35) * side;
    root.add(m);
    rods.push({ m, side, outside, power: 0 });
  }
  function update(dt, t, unit, other, view) {
    const intent = view.intention;
    const count = intent?.fx === 'forkedBolt' ? intent.hits : 0;
    const h = unitH(unit), w = unitW(unit);
    root.position.copy(unit.position);
    root.rotation.y = unit._rig.rotation.y;
    for (let i = 0; i < rods.length; i++) {
      const rod = rods[i], { m, side, outside } = rod;
      rod.power = lerp(rod.power, i < count ? 1 : 0, 1 - Math.exp(-dt * 13));
      m.visible = rod.power > 0.02 && !view.isDead;
      m.position.set(side * w * (outside ? 0.45 : 0.31), h * (outside ? 0.58 : 0.76), 0.23);
      m.scale.setScalar(h / 18 * rod.power);
      m.material.opacity = rod.power * (0.81 + Math.sin(t * 6 + i) * 0.17);
    }
  }
  return { root, update };
}

function meridian() {
  const root = new THREE.Group();
  const dial = inkStrokes();
  for (let i = 0; i < 4; i++) {
    dial.arc(10, 0.29, 0xc1dbf9, i * Math.PI / 2 + 0.1, 1.3, 0.72);
    dial.star(10 * Math.cos(i * Math.PI / 2), 10 * Math.sin(i * Math.PI / 2), 1.28, 0xfce2aa);
  }
  const marks = dial.mesh({ glow: true, order: 5 });
  root.add(marks);
  let mirror = 0;
  function update(dt, t, unit, other, view) {
    const fx = view.intention?.fx;
    mirror = lerp(mirror, fx === 'reflect' ? 1 : 0, 1 - Math.exp(-dt * 9));
    root.position.copy(unit.position);
    root.position.y += unitH(unit) * 0.48;
    root.rotation.y = unit._rig.rotation.y;
    root.rotation.z = t * 0.3 + mirror * Math.PI * 0.58;
    root.rotation.x = 0.49 * (1 - mirror);
    root.scale.setScalar(Math.max(unitH(unit), unitW(unit)) / 17 * (1 - 0.31 * mirror));
    marks.material.color.setRGB(1, 1 - mirror * 0.63, 1 - mirror * 0.76);
    marks.material.opacity = fx ? 0.65 + mirror * 0.28 : 0.14;
  }
  return { root, update };
}

// 守钟人即将鸣钟才显出钟身。把手牌降到安全张数时，钟舌归位，铜光熄灭。
function warningBell() {
  const root = new THREE.Group(), pen = inkStrokes(), hammer = inkStrokes();
  pen.stroke([[-3.1, -4.6], [-2.2, -3.3], [-1.9, -1.3], [-1, -0.5], [0, -0.35],
    [1, -0.5], [1.9, -1.3], [2.2, -3.3], [3.1, -4.6]], 0.46, 0xffdd8d, 0.17);
  pen.stroke([[-3.2, -4.6], [0, -4.8], [3.2, -4.6]], 0.52, 0xffd29b, 0.27);
  pen.stroke([[-1.78, -3.6], [0, -3.8], [1.78, -3.6]], 0.23, 0xff9954, 0.28);
  hammer.stroke([[0, -3], [0, -5.5]], 0.33, 0xffb74e, 0);
  hammer.star(0, -5.6, 1.34, 0xff9954);
  const cup = pen.mesh({ glow: true, order: 5 }), clapper = hammer.mesh({ glow: true, order: 5 });
  root.add(cup, clapper);
  let degree = 0, visible = 0;
  function update(dt, t, unit, other, view) {
    const fx = view.intention?.fx;
    const k = 1 - Math.exp(-dt * 9);
    degree = lerp(degree, fx === 'toll' ? 1 : 0, k);
    visible = lerp(visible, fx === 'toll' || fx === 'muted' ? 1 : 0, k);
    root.visible = visible > 0.01;
    if (!root.visible) return;
    root.position.copy(unit.position);
    root.position.y += unitH(unit) * 0.76;
    root.rotation.y = unit._rig.rotation.y;
    root.translateX(-unitW(unit) * 0.58 - 2.8);
    root.rotation.z = Math.sin(t * 6.3) * (0.04 + 0.4 * degree);
    clapper.rotation.z = -Math.cos(t * 6.3) * 0.23 * degree;
    root.scale.setScalar((0.63 + 0.41 * degree) * visible);
    cup.material.opacity = visible * (0.27 + 0.73 * degree);
    clapper.material.opacity = degree * visible;
  }
  return { root, update };
}

const constructors = {
  oracleYes: twinLine, wireGuard: lightningRods, meridianEye: meridian, candleWarden: warningBell,
};

export function createBattleSigns(scene, units) {
  const signs = new Map();
  let elapsed = 0;
  function sync(enemies) {
    for (const sign of signs.values()) sign.view = null;
    for (const view of enemies) {
      const build = constructors[view.defId];
      if (view.isDead || !build) continue;
      const other = view.defId === 'oracleYes' ? enemies.find(e => e.defId === 'oracleNo' && !e.isDead) : null;
      if (view.defId === 'oracleYes' && !other) continue;
      let sign = signs.get(view.uniqueID);
      if (!sign) {
        sign = build();
        sign.root.name = 'battleSign:' + view.defId;
        sign.root.visible = false;
        sign.gpu = new GpuResourceScope(sign.root.name);
        sign.gpu.adopt(sign.root);
        scene.add(sign.root);
        signs.set(view.uniqueID, sign);
      }
      sign.view = view;
      sign.other = other;
    }
    for (const [id, sign] of signs) if (!sign.view) drop(id, sign);
  }
  function drop(id, sign) {
    sign.root.removeFromParent();
    sign.gpu.dispose();
    signs.delete(id);
  }
  function update(dt) {
    elapsed += dt;
    for (const [id, sign] of signs) {
      const unit = units.get(id);
      sign.root.visible = !!unit?.visible && !unit._dead;
      if (sign.root.visible) sign.update(dt, elapsed, unit, units.get(sign.other?.uniqueID), sign.view, sign.other);
    }
  }
  return { sync, update, dispose() { for (const [id, sign] of signs) drop(id, sign); } };
}

// 一枚和血条同色的菱形，在击中的位置分成两瓣。碎片后抛，不挡头顶意图和飘字。
export function splitGuard(ctx, scene, unit) {
  const root = new THREE.Group();
  root.name = 'guardShards';
  root.position.copy(unit.position);
  const h = unitH(unit);
  root.position.y += h * 0.47;
  root.rotation.y = unit._rig.rotation.y;
  root.scale.setScalar(Math.min(1.28, h / 20));
  const shards = [-1, 1].map(side => {
    const pen = inkStrokes();
    pen.stroke([[0, 5.1], [3.8 * side, 0], [0, -5.1]], 0.91, 0x8aeeff, 0.32);
    pen.stroke([[0, 4.9], [-0.76, 0.57], [0.64, -0.61], [0, -4.9]], 0.51, 0xffceb7, 0.62);
    const shard = pen.mesh({ glow: true, order: 12, depthTest: false });
    root.add(shard);
    return { side, shard };
  });
  return showInk(ctx, scene, root, 480, t => {
    const p = smooth(t, 0.09, 1), force = Math.sqrt(p);
    for (const { side, shard } of shards) {
      shard.position.set(side * force * 6.1, 3.4 * force - p * 7.6, 0.68 + p * 2.6);
      shard.rotation.z = -side * force * 0.78;
      shard.rotation.y = side * force * 0.63;
      shard.material.opacity = 1 - smooth(t, 0.28, 0.93);
      shard.scale.setScalar((0.65 + 0.35 * smooth(t, 0, 0.18)) * (1 - p * 0.47));
    }
  });
}
