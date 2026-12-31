// 敌人身体上的读招线索。只读已经上屏的快照，回放与实战共享，不提前泄露下一拍。
// 针亮几根就有几道雷，双子的火种朝将出手的一方走。没有额外的常驻文字或进度条。
import * as THREE from 'three';
import { GpuResourceScope } from '../gpuResources.js';
import { inkStrokes, showInk } from './inkGeometry.js';
import { unitH, unitW } from './scripts/enemies/fxPieces.js';
import { twinLine, lightningRods, clerkLamp, warningBell } from './palaceSigns.js';

const PAIR = Symbol('确认使共用一个线头');
const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;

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

const constructors = {
  oracleYes: twinLine, oracleNo: twinLine, wireGuard: lightningRods,
  lampClerk: clerkLamp, meridianEye: meridian, candleWarden: warningBell,
};

export function createBattleSigns(scene, units, sound) {
  const signs = new Map();
  let elapsed = 0;
  function sync(enemies) {
    for (const sign of signs.values()) sign.view = null;
    for (const view of enemies) {
      const build = constructors[view.defId];
      if (view.isDead || view.hp <= 0 || !build) continue;
      const pair = build === twinLine;
      const id = pair ? PAIR : view.uniqueID;
      const other = pair && enemies.find(e => e.defId === (view.defId === 'oracleYes' ? 'oracleNo' : 'oracleYes')
        && !e.isDead && !(e.hp <= 0));
      if (other && view.defId === 'oracleNo') continue;
      let sign = signs.get(id);
      if (pair && !other && !sign) continue;
      if (!sign) {
        sign = build(sound);
        sign.root.name = 'battleSign:' + view.defId;
        sign.root.visible = false;
        sign.gpu = new GpuResourceScope(sign.root.name);
        sign.gpu.adopt(sign.root);
        scene.add(sign.root);
        signs.set(id, sign);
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
    for (const sign of signs.values()) {
      const unit = units.get(sign.view.uniqueID);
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
