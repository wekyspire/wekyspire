// 首领揭幕，独立于战斗结算。部件、粒子、环境和镜头共用角色动作的时间标记。
// 揭幕期间出牌会同步清场，二阶段仍由各单位原有剧本接管。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { length, oneMinus, smoothstep, uniform, uv } from 'three/tsl';
import { GpuResourceScope } from '../../../gpuResources.js';
import { startPose } from '../../../animator/PoseMixer.js';
import { PYRO, KARDAS, MEFM, PANGOLIN, SOURCE } from '../../../animator/bossPoses.js';
import { inkStrokes } from '../../inkGeometry.js';

const sat = v => Math.min(1, Math.max(0, v));
const ramp = (ms, a, b) => THREE.MathUtils.smoothstep(ms, a, b);
const beat = (ms, start, peak, end) => ramp(ms, start, peak) * (1 - ramp(ms, peak, end));

// 局部笔触用身高为单位。socket 在皮肤求值后更新，根节点只管深度和缩放。
function brushes(ctx, unit) {
  const scope = new GpuResourceScope('bossEntrance');
  const h = unit._standeeHeight;
  const releases = [];
  function socket(u, v, depth = 0.035) {
    const root = new THREE.Group();
    root.scale.setScalar(h);
    releases.push(unit.bindSocket(root, u, v, h * depth));
    return root;
  }
  function ink(parent, draw, glow = true) {
    const brush = inkStrokes();
    draw(brush);
    const mesh = brush.mesh({ glow, opacity: 0, order: 7 });
    scope.adopt(mesh);
    parent.add(mesh);
    return mesh;
  }
  function shine(parent, color, w, h = w) {
    const alpha = uniform(0);
    const mat = new MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, fog: false, color, blending: THREE.AdditiveBlending,
    });
    mat.opacityNode = oneMinus(smoothstep(0, 0.5, length(uv().sub(0.5)))).pow(2.5).mul(alpha);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.renderOrder = 6;
    scope.adopt(mesh);
    parent.add(mesh);
    return (power, size = 1) => {
      alpha.value = power;
      mesh.scale.setScalar(size);
    };
  }
  ctx.onKill(() => {
    for (const off of releases) off();
    scope.dispose();
  });
  function ground(x, z) {
    const root = new THREE.Group();
    unit._rig.add(root);
    root.position.set(x * h, 0.3, z * h);
    root.rotation.x = -Math.PI / 2;
    root.scale.setScalar(h);
    releases.push(() => root.removeFromParent());
    return root;
  }
  return { socket, ink, shine, ground };
}

function thunder({ socket, shine, ink }) {
  const eye = socket(0.111, 0.824);
  const red = shine(eye, 0xff200d, 0.33, 0.067);
  const glint = ink(eye, pen => pen.star(0, 0, 0.049, 0xffb48a));
  const mane = socket(0.17, 0.73, 0.09);
  const corona = shine(mane, 0x407bff, 1.48, 1.21);
  function bolt(pen, path, k = 1) {
    pen.stroke(path, 0.045 * k, 0x173687, 0.98);
    pen.stroke(path, 0.016 * k, 0x71c8ff, 0.93);
    pen.stroke(path, 0.007 * k, 0xebffff, 0.87);
  }
  const fork = ink(mane, pen => {
    bolt(pen, [[0.26, 0.55], [0.16, 0.37], [0.32, 0.31], [0.18, 0.34], [0.14, 0.21], [0.036, 0.15],
      [0.068, 0.097], [-0.026, 0], [0.069, -0.099], [0.045, -0.23], [0.13, -0.36],
      [0.06, -0.349], [-0.045, -0.54], [-0.036, -0.595], [-0.137, -0.72]]);
    bolt(pen, [[0.06, 0.163], [-0.063, 0.216], [-0.218, 0.16], [-0.183, 0.229], [-0.46, 0.194]], 0.55);
    bolt(pen, [[0.06, -0.34], [-0.083, -0.288], [-0.157, -0.35], [-0.188, -0.314], [-0.38, -0.398]], 0.62);
  });
  const echo = ink(mane, pen => {
    bolt(pen, [[-0.21, -0.29], [-0.068, -0.152], [0.087, -0.11], [-0.024, -0.008],
      [0.081, 0.085], [0.07, 0.14], [0.29, 0.244], [0.5, 0.16], [0.47, 0.24],
      [0.64, 0.18], [0.74, 0.25], [1.12, 0.075]], 0.87);
    bolt(pen, [[0.57, 0.21], [0.53, 0.32], [0.69, 0.31], [0.8, 0.475]], 0.59);
  });
  return ms => {
    const flare = beat(ms, 50, 300, 859);
    const hit = beat(ms, 324, 378, 546), after = beat(ms, 566, 622, 828);
    glint.material.opacity = flare;
    red(flare * 1.85, 0.2 + flare);
    fork.material.opacity = hit;
    echo.material.opacity = after;
    corona(0.42 * hit + 0.32 * after);
    return hit + after * 0.72;
  };
}

function ignite({ socket, shine, ink }, unit, ctx) {
  const orbit = unit.parts?.get('orbs')?.userData?.orbit;
  const base = orbit && { ...orbit };
  if (orbit) ctx.onKill(() => Object.assign(orbit, base));
  const hood = socket(0.416, 0.661);
  const flash = shine(hood, 0xff6e0c, 0.57, 0.28);
  const spark = ink(hood, pen => {
    pen.stroke([[-0.08, 0.01], [-0.017, -0.012], [0.085, 0.012]], 0.014, 0xffda76, 1);
    pen.star(-0.015, -0.003, 0.055, 0xffb137);
  });
  const jets = [-1, 1].map(dir => {
    const foot = socket(0.5 + dir * 0.32, 0.12, 0.016);
    const halo = shine(foot, 0xff420e, 0.68, 1.19);
    const stream = ink(foot, pen => {
      // 三缕不同粗细的火线，根部压着衣角，尖端被上升气流扭到另一侧。
      for (let j = 0; j < 3; j++) {
        const trace = Array.from({ length: 23 }, (_, i) => {
          const t = i / 22;
          return [dir * (Math.sin(t * 6.4 + j * 0.54) * 0.094 + t * 0.11 + j * 0.055),
            t * (0.78 - j * 0.14), -t * t * 0.12];
        });
        pen.stroke(trace, 0.098 - j * 0.025, 0xa72004, 0.98);
        pen.stroke(trace, 0.046 - j * 0.015, 0xff720c, 0.99);
        if (!j) pen.stroke(trace, 0.017, 0xffdf79, 0.92);
      }
      for (let i = 0; i < 11; i++) {
        const x = dir * (0.13 + Math.sin(i * 2.1) * 0.17), y = 0.28 + i * 0.049;
        pen.stroke([[x, y], [x + 0.009, y + 0.018], [x - dir * 0.006, y + 0.062]], 0.011, 0xff9942, 1);
      }
    });
    return { dir, stream, halo };
  });
  return ms => {
    const kindle = beat(ms, 0, 258, 442);
    const flare = beat(ms, 259, 461, 1020);
    const wink = beat(ms, 154, 422, 756);
    spark.material.opacity = wink;
    flash(wink * 1.47);
    if (orbit) {
      orbit.heat = 0.82 * flare;
      orbit.radius = base.radius * (1 - 0.5 * kindle + 0.54 * flare);
      orbit.height = base.height * (1 + 0.26 * wink);
      orbit.speed = base.speed * (1 + kindle * 3.3 + flare * 1.45);
    }
    for (const { dir, stream, halo } of jets) {
      const t = ms - dir * 55, k = beat(t, 191, 441, 953);
      stream.scale.set(0.55 + k * 0.54, 0.02 + ramp(t, 168, 645), 1);
      stream.position.y = 0.25 * ramp(t, 515, 952);
      stream.rotation.z = Math.sin(t * 0.014) * 0.046;
      stream.material.opacity = k;
      halo(k * 0.72);
    }
    return flare;
  };
}

function calibrate({ socket, shine, ink }, unit, ctx) {
  const servo = unit.parts?.get('mefmCannons')?.userData.cannon.state;
  const start = servo?.raise ?? 0;
  if (servo) ctx.onKill(() => { servo.raise = start; });
  const lens = socket(0.082, 0.779, 0.067);
  const lamps = shine(lens, 0xff681b, 0.5, 0.33);
  const pupil = ink(lens, pen => {
    pen.arc(0.031, 0.007, 0xff993c);
    pen.star(0, 0, 0.034, 0xffda79);
    pen.stroke([[-0.21, 0], [0, 0], [0.15, 0]], 0.009, 0xff5d09, 0.97);
  });
  const scan = ink(lens, pen => {
    // 只亮刻度和贴地的量程边，避免和真正开火时的弹道混淆。
    for (let i = 1; i < 15; i++) {
      const t = i / 15, w = i % 3 ? 0.013 : 0.046;
      pen.stroke([[-t - w, -t * 0.774, t * 0.38], [-t + w, -t * 0.774, t * 0.38]],
        0.006, i % 3 ? 0xff681c : 0xffbd56, 0);
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const t = 0.23 + i * 0.11, k = 1 + side * 0.09;
        pen.stroke([[-k * t, -t * 0.774, t * 0.38], [-k * (t + 0.074), -(t + 0.074) * 0.774, (t + 0.074) * 0.38]],
          0.0035, 0xff6512, 0);
      }
    }
    pen.stroke([[-0.89, -0.774, 0.36], [-1, -0.774, 0.38], [-1.11, -0.774, 0.4]], 0.023, 0xff8122, 0.84);
  });
  const vent = socket(0.222, 0.755);
  const rows = [0, 1, 2, 3, 4].map(i => ink(vent, pen => {
    const y = (i - 2) * 0.019;
    pen.stroke([[-0.025, y + 0.003], [0.023, y - 0.003]], 0.007, 0xff8226, 0);
  }));
  return (ms, pose) => {
    const power = beat(ms, 126, 430, 1110);
    const beam = beat(ms, 312, 510, 905);
    const lock = beat(ms, 731, 790, 966);
    if (servo) servo.raise = start + 0.97 * beat(ms, 230, 500, 1040);
    rows.forEach((row, i) => { row.material.opacity = beat(ms, 120 + i * 38, 200 + i * 38, 1110); });
    scan.scale.set(0.24 + 1.52 * ramp(ms, 306, 766), 1 - pose.crouch / 0.78, 1);
    scan.material.opacity = beam * 0.96 + lock * 0.32;
    pupil.material.opacity = power + lock * 0.54;
    lamps(power * 1.4 + lock * 0.91);
    return power * 0.74 + lock * 0.41;
  };
}

function rake({ socket, ink, shine, ground }) {
  const points = [[0.805, 0.538], [0.741, 0.632], [0.648, 0.775], [0.556, 0.836],
    [0.439, 0.864], [0.337, 0.685], [0.245, 0.551]];
  const plates = points.map(([u, v], i) => {
    const spine = socket(u, v, 0.054);
    const spark = shine(spine, 0xff9f3e, 0.42, 0.4);
    const facets = ink(spine, pen => {
      for (let j = 0; j < 2; j++) {
        const x = -j * 0.072, y = -j * 0.19;
        const edge = [[x - 0.17, y + 0.046], [x - 0.058, y + 0.04], [x, y],
          [x - 0.046, y - 0.064], [x - 0.08, y - 0.14]];
        pen.stroke(edge, 0.044, 0x985829, 1);
        pen.stroke(edge, 0.012, 0xffdf96, 0.95);
      }
      pen.star(0.004, 0, i % 2 ? 0.063 : 0.041, 0xfff1aa);
    });
    return { facets, spark };
  });
  const claws = ground(-0.62, 0.06);
  const furrows = ink(claws, pen => {
    for (let i = 0; i < 3; ++i) {
      const y = (1 - i) * 0.109, r = i === 1 ? 0.82 : 0.62;
      const trail = [[-r, y - 0.23], [-0.41, y - 0.13], [-0.26, y - 0.045], [0.02, y]];
      pen.stroke(trail, 0.069, 0xb66421, 0.98);
      pen.stroke(trail, 0.022, 0xffe6a2, 0.98);
    }
  });
  const foot = shine(claws, 0xff992d, 1.6, 0.76);
  return ms => {
    const hit = beat(ms, 516, 589, 961);
    plates.forEach(({ spark, facets }, i) => {
      const k = beat(ms, 58 + i * 59, 196 + i * 59, 546 + i * 42);
      facets.material.opacity = k;
      spark(0.95 * k);
    });
    furrows.scale.x = 0.05 + 0.95 * ramp(ms, 542, 723);
    furrows.material.opacity = hit;
    foot(hit * 1.25);
    return hit + 0.38 * beat(ms, 34, 423, 585);
  };
}

function seep({ socket, ink, shine }) {
  const eye = shine(socket(0.28, 0.855), 0xffab25, 0.133, 0.036);
  const sap = socket(0.53, 0.956, 0.093);
  const run = ink(sap, pen => {
    const path = [[-0.32, 0.01], [-0.09, 0], [0.01, -0.052], [0.012, -0.15],
      [0.026, -0.19], [0.017, -0.27], [0.054, -0.308], [0.07, -0.403],
      [0.14, -0.501], [0.143, -0.62], [0.22, -0.755]];
    pen.stroke(path, 0.057, 0x4a700d, 1);
    pen.stroke(path, 0.019, 0xcbfb4b, 0.99);
    pen.stroke([[-0.13, 0], [-0.11, -0.04], [-0.128, -0.091], [-0.111, -0.235]], 0.016, 0x98dc45, 0.95);
  });
  const channels = [[0.498, 0.88], [0.55, 0.744], [0.58, 0.58], [0.61, 0.41], [0.647, 0.24]];
  const pools = channels.map(([u, v]) => shine(socket(u, v, 0.07), 0x97c950, 0.4, 0.32));
  const spores = [0.14, 0.29, 0.697, 0.791].map((u, i) => {
    const base = socket(u, 0.133, 0.06);
    const buds = ink(base, pen => {
      for (let j = 0; j < 9; j++) {
        const x = Math.sin(j * 5 + i * 3.17) * 0.13;
        const y = j * 0.054 + Math.cos(j * 4.1) * 0.067;
        pen.star(x, y, j % 3 ? 0.009 : 0.019, 0xe2ff86);
      }
    });
    return { buds, pool: shine(base, 0x94bc44, 0.55, 0.32) };
  });
  return ms => {
    const bloom = beat(ms, 175, 533, 1164);
    eye(1.32 * beat(ms, 0, 331, 689));
    run.scale.y = 0.032 + 0.968 * ramp(ms, 59, 734);
    run.material.opacity = bloom * 0.66;
    pools.forEach((light, i) => light(0.93 * beat(ms, 51 + i * 94, 203 + i * 98, 812 + i * 73)));
    spores.forEach(({ buds, pool }, i) => {
      const t = ms - i * 46;
      const k = beat(t, 318, 612, 1064);
      pool(k * 0.45);
      buds.position.y = 0.24 * ramp(t, 310, 1054);
      buds.position.x = 0.064 * Math.sin(t * 0.008 + i);
      buds.scale.y = ramp(t, 274, 1035);
      buds.material.opacity = k;
    });
    return bloom * 0.78;
  };
}

const entries = {
  corruptSource: { clip: SOURCE, color: 0xacdb50, paint: seep, shock: 0 },
  pangolinKing: { clip: PANGOLIN, color: 0xffce86, paint: rake, shock: 3.34 },
  mefm1: { clip: MEFM, color: 0xff9e47, paint: calibrate, shock: 1.15 },
  pyro: { clip: PYRO, color: 0xff5d15, paint: ignite, shock: 0.9 },
  kardas: { clip: KARDAS, color: 0x6eaeff, paint: thunder, shock: 2.25 },
};

export function hasArrival(unit) {
  return !!unit && !unit._dead && unit.side === 'enemy' && Object.hasOwn(entries, unit._defId);
}

// 实战由剧本时钟推进，调试台可沿同一条轨道逐帧查看。释放只走所属剧本。
export function startArrival(ctx, unit, deps) {
  if (!hasArrival(unit) || !unit.motion || ctx.killed) return null;
  const { camera, cast, notify, shake, particles } = deps;
  const { clip, color, paint, shock } = entries[unit._defId];
  const { x, y, z } = unit.position;
  const h = unit._standeeHeight * (unit._baseScale ?? 1);
  const frame = paint(brushes(ctx, unit), unit, ctx);
  const rim = unit._fxLayer.body.uRim;
  const key = 'bossEntrance';
  const lamp = cast?.get('light:fx1');
  const saved = lamp && { position: lamp.position.clone(), color: lamp.color.clone(), distance: lamp.distance, intensity: lamp.intensity };
  ctx.onKill(() => {
    camera?.clearFovOffset(key);
    rim.value = 1;
    if (lamp) {
      lamp.color.copy(saved.color);
      lamp.position.copy(saved.position);
      lamp.distance = saved.distance;
      lamp.intensity = saved.intensity;
    }
  });
  if (lamp) {
    lamp.position.set(x - 5, y + h * 0.46, z - 4);
    lamp.color.setHex(color);
    lamp.distance = 74;
  }
  return startPose(ctx, unit, clip, {
    lane: 'entrance',
    onFrame(ms, pose) {
      const k = sat(frame(ms, pose));
      const focus = beat(ms, 0, clip.marks.impact, clip.duration);
      camera?.setFovOffset(key, -1.42 * focus);
      rim.value = 1 + k * 1.53;
      if (lamp) lamp.intensity = 3100 * k;
    },
    onCue(name) {
      if (name === 'impact') {
        notify?.('bossReveal', { id: unit._defId });
        if (shock) shake?.impulse(shock);
        const claw = unit._defId === 'pangolinKing' ? unit.bodyAnchor(0.19, 0.068) : null;
        particles?.spawn(claw?.x ?? x, y + 0.4, {
          count: 14, color, z: claw?.z ?? z, size: 1.4, speed: 24, ttl: 0.43, gravity: -20,
        });
      }
    },
  });
}

export async function playArrival(ctx, unit, deps) {
  const track = startArrival(ctx, unit, deps);
  try { await track?.to(ctx); }
  finally { track?.release(); }
}
