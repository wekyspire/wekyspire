// 章二至终塔的远程动作。用世界空间里的短笔画，朝向随三维轨迹转动。
// 每一发按意图段数编排，第一发抵达后放行伤害节拍，后续弹道不额外阻塞出牌。
import * as THREE from 'three';
import { inkStrokes, showInk } from '../../inkGeometry.js';
import { lampPulse, arcProjectile } from '../../spells/blocks.js';
import { playEdgeSurge, zapArc, unitH } from './fxPieces.js';

const PI = Math.PI;
const smooth = THREE.MathUtils.smoothstep;
export const chest = (unit, height = 0.57) =>
  unit.position.clone().add(new THREE.Vector3(0, unitH(unit) * height, 0));
const rgb = hex => new THREE.Color(hex).toArray();
export function pulse({ ctx, deps }, at, color, peak = 520) {
  ctx.spawn(async c => {
    await lampPulse(c, deps, { name: 'light:fx2', at, color: rgb(color), peak, attackMs: 64, decayMs: 230 });
  });
}

// 局部 +X 指向弹道前方，+Y 沿镜头平面展开（在相机绕行时仍有轮廓）。
function brush(kind, color) {
  const pen = inkStrokes();
  const hot = 0xffefd5;
  if (kind === 'bell' || kind === 'wind') {
    // 声波、风锋是向外推的弧，不朝身后发散。
    for (let i = 0; i < 3; i++) {
      const radius = 5.8 + i * 2.1, angle = kind === 'bell' ? 0.88 : 0.63;
      const pts = Array.from({ length: 17 }, (_, n) => {
        const a = (n / 8 - 1) * angle;
        return [Math.cos(a) * radius - 10, Math.sin(a) * radius];
      });
      pen.stroke(pts, i === 2 ? 1.12 : 0.44, i === 1 ? hot : color, 0.94);
    }
  } else if (kind === 'bead') {
    pen.arc(1.5, 0.78, color);
    pen.stroke([[-1, -1], [0, 0], [1, 1]], 0.54, hot, 0.1);
    pen.stroke([[-8, 0.7], [-4, 1], [-1, 1]], 0.45, color, 0.86);
  } else if (kind === 'star') {
    pen.star(0, 0, 3.2, hot);
    pen.star(-2, 0.4, 1.12, color);
    pen.stroke([[-14, 0], [-3, 0], [0.6, 0]], 1.16, color, 0.99);
    pen.stroke([[-10, 0.5], [-6, 1.1], [-1, 0.3]], 0.32, color, 0.91);
  } else if (kind === 'ink' || kind === 'page') {
    // 毛边印版，纸面保留三行断开的墨迹。
    const paper = kind === 'page';
    pen.stroke([[-2.6, -0.2], [1.8, 0.1]], 5.1, paper ? 0xe6c589 : 0x373551, 0.04);
    pen.stroke([[-2.8, -0.2], [-2.3, -0.3]], 5.4, color, 0);
    for (let i = -1; i <= 1; i++) {
      pen.stroke([[-1.8, i * 1.33 - 0.21], [i === 1 ? 0.1 : 1.2, i * 1.33]],
        0.45, paper ? 0x4c3529 : color, 0.07);
    }
    if (!paper) pen.stroke([[-10, -2], [-6, -1.2], [0, -2.1]], 0.9, color, 0.91);
  } else if (kind === 'leaf') {
    pen.stroke([[-3.4, 0], [0, 0.9], [2.9, 0.15]], 2.8, color, 0.95);
    pen.stroke([[-6, -1], [0, 0.4], [2.9, 0.15]], 0.48, hot, 0.93);
  } else if (kind === 'stone') {
    pen.stroke([[-3.3, 0.2], [0.7, 0], [2.1, 0.48]], 2.8, 0x8e7359, 0.52);
    pen.stroke([[-2, 1], [1, 1.4], [2.3, 0.5]], 0.53, color, 0.47);
    pen.stroke([[-3.8, -0.2], [-2.7, 1.2]], 0.58, hot, 0.1);
  } else {
    // 弩箭、装订针和火铳。粗细、尾羽和缺口决定辨识度。
    const long = kind === 'arrow';
    pen.stroke([[-12, 0], [-2, 0], [1.4, 0]], long ? 0.56 : 0.91, color, 0.94);
    pen.stroke([[-5, 0], [-0.55, 0], [2.1, 0]], 0.44, hot, 0.93);
    if (long) {
      pen.stroke([[-2, 1.4], [1.6, 0], [-2, -1.4]], 0.98, hot, 0.78);
      for (let i = 0; i < 3; i++) {
        const x = -7 - i * 1.21;
        pen.stroke([[x - 2, 1.1], [x, 0], [x - 2, -1.1]], 0.65, color, 0.49);
      }
    } else if (kind === 'needle') {
      pen.stroke([[-7, 0], [-7.7, 0], [-7.7, -2.7]], 0.55, hot, 0.23);
    } else {
      pen.stroke([[-15, 0.53], [-10, 0.57], [-2, 0.1]], 0.54, color, 0.86);
      pen.star(0, 0, 1.38, hot);
    }
  }
  return pen.mesh({ glow: !['ink', 'page', 'stone', 'leaf'].includes(kind), depthTest: false, order: 8 });
}

export async function brushFlight(a, {
  from, to, kind, color, duration = 330, arc = 0, curve = 0, scale = 1, land,
}) {
  const mesh = brush(kind, color);
  mesh.name = 'brushFlight:' + kind;
  const normal = new THREE.Vector3(), y = new THREE.Vector3(), x = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const camera = a.deps.renderCamera;
  const flip = kind === 'page' || kind === 'leaf' || kind === 'stone';
  const growing = kind === 'wind' || kind === 'bell';
  await showInk(a.ctx, a.deps.scene, mesh, duration, p => {
    const q = PI * p;
    mesh.position.lerpVectors(from, to, p);
    mesh.position.y += Math.sin(q) * arc;
    mesh.position.z += Math.sin(q) * curve;
    x.subVectors(to, from);
    x.y += PI * Math.cos(q) * arc;
    x.z += PI * Math.cos(q) * curve;
    x.normalize();
    if (camera?.position) normal.subVectors(camera.position, mesh.position);
    else normal.set(0, 0, 1);
    y.crossVectors(normal, x).normalize();
    normal.crossVectors(x, y).normalize();
    mesh.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, normal));
    if (flip) {
      mesh.rotateZ(q * (kind === 'stone' ? 3 : 1.5));
      mesh.rotateX(Math.sin(4 * q) * 1.1);
    }
    const k = (growing ? 0.45 + 0.94 * p : 0.45 + 0.65 * smooth(p, 0, 0.23)) * scale;
    mesh.scale.setScalar(k);
    mesh.material.opacity = smooth(p, 0, 0.09) * (1 - 0.47 * smooth(p, 0.89, 1));
  });
  land?.();
}

// 法术投射物与能看清形状的硬笔弹道共用延迟和命中门。普通多段可连放，极端数值合并尾段。
export async function volley(a, kind, color, { arc = 0, scale = 1, ms = 330, target = a.player } = {}) {
  const { ctx, unit, deps, args, releaseBeat } = a;
  if (!target) return 'generic';
  const n = THREE.MathUtils.clamp(args.hits || 1, 1, 8);
  const to = chest(target, 0.51);
  const heavy = a.kinds.includes('heavy');
  const energy = kind === 'fire' || kind === 'mist';
  const delay = kind === 'slug' ? 66 : 136;
  const size = scale * (heavy ? 1.34 : 1) * (n > 1 ? 0.83 : 1);
  playEdgeSurge(unit, color, { durMs: 378 });
  if (!a.prepared) await ctx.wait(heavy ? 146 : 76);
  const from = a.origin?.(kind) ?? chest(unit, kind === 'bell' ? 0.68 : 0.58);
  pulse(a, from, color, heavy ? 900 : 440);
  await Promise.all(Array.from({ length: n }, async (_, i) => {
    if (i) await ctx.wait(delay * i);
    const spread = i - (n - 1) / 2;
    const end = to.clone();
    end.y += spread * 0.84;
    const start = a.origin?.(kind, i) ?? from.clone();
    if (!a.origin) start.y += spread * 0.96;
    if (energy) {
      await arcProjectile(ctx, deps, {
        from: start, to: end, color: rgb(color), size: size * 2.8, ms, arcH: arc + spread * 2,
        lampName: null, trail: { color, speed: 4.2, size: 0.9, ttl: 0.25 },
      });
    } else {
      await brushFlight(a, { from: start, to: end, kind, color, scale: size,
        duration: ms, arc: arc + spread * Math.min(3.8, 0.9 + Math.abs(arc * 0.28)), curve: spread * 1.86 });
    }
    if (i === 0) releaseBeat?.();
  }));
}

export async function thunder(a, color, { sky = false } = {}) {
  if (!a.player) return 'generic';
  const { ctx, unit, deps } = a;
  const n = THREE.MathUtils.clamp(a.args.hits || 1, 1, 5);
  const target = chest(a.player);
  const from = a.origin?.('bolt') ?? chest(unit, 0.78);
  playEdgeSurge(unit, color, { durMs: 540 });
  pulse(a, from, color, 780);
  if (!a.prepared) await ctx.wait(148);
  deps.notify?.('thunder');
  await Promise.all(Array.from({ length: n }, async (_, i) => {
    if (i) await ctx.wait(i * 128);
    const spread = (i - (n - 1) / 2) * 4.4;
    const start = sky ? new THREE.Vector3(target.x + spread + 5, target.y + 49, target.z - 7)
      : a.origin?.('bolt', i) ?? from.clone();
    if (!sky && !a.origin) start.x += spread;
    const bolt = zapArc(ctx, deps, { from: start, to: target, color: rgb(color),
      width: sky ? 13 : 8, lifeMs: 312, reachMs: 147 });
    await Promise.all([bolt.promise, (async () => {
      await ctx.wait(67);
      bolt.jolt();
      if (!i) a.releaseBeat?.();
      await ctx.wait(69);
      bolt.jolt();
    })()]);
  }));
}

// 指向友军的动作在目标处闭合。支持群体集合，目标不存在时只亮自己。
export async function mend(a, kind, color) {
  const { ctx, unit, deps } = a;
  const targets = a.targets?.length ? a.targets : [unit];
  const from = a.origin?.(kind) ?? chest(unit, 0.62);
  playEdgeSurge(unit, color, { durMs: 420 });
  await Promise.all(targets.map(async target => {
    const to = chest(target);
    if (target !== unit) {
      await brushFlight(a, { from, to, kind, color, duration: 238, arc: 3.58, scale: 0.82 });
    }
    const hoop = inkStrokes();
    if (kind === 'needle') {
      for (let j = -2; j <= 2; j++) {
        hoop.stroke([[-1.5, j * 1.7 - 0.75], [1.5, j * 1.7 + 0.75]], 0.42, color, 0.19);
      }
      hoop.stroke([[0, -5], [0, 5]], 0.26, 0xffe8ca, 0.11);
    } else {
      hoop.arc(5.2, 0.51, color, 0.1, 4.56, 0.81);
      hoop.arc(4.3, 0.26, color, 3.8, 4.77, 0.63);
      hoop.star(0, 0, 2.6, 0xffedcd);
    }
    const seal = hoop.mesh({ glow: true, depthTest: false, order: 8 });
    seal.position.copy(to);
    seal.rotation.y = 0.49;
    await showInk(ctx, deps.scene, seal, 305, p => {
      seal.material.opacity = Math.sin(PI * p);
      if (kind === 'needle') seal.scale.y = smooth(p, 0, 0.63);
      else {
        seal.rotation.z = p * 2.8;
        seal.scale.setScalar(1.63 - 1.1 * p);
      }
      if (p > 0.39) a.releaseBeat?.();
    });
  }));
}
