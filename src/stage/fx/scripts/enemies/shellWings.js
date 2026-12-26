// 神兵躯壳。羽片逐支展开，平时为扫射的出膛口，过载时从肩轴上分离。
// 根坐标始终跟随舞台上的立牌，阶段切换不用另换立绘。
import * as THREE from 'three';
import { inkStrokes, showInk } from '../../inkGeometry.js';
import { brushFlight, chest, pulse } from './brushFlights.js';
import { playEdgeSurge, unitH } from './fxPieces.js';

const smooth = THREE.MathUtils.smoothstep;
const ice = 0xa0edff;
const lava = 0xff7043;

function plumes(unit, hot) {
  const root = new THREE.Group();
  root.name = 'shellWings';
  root.position.copy(chest(unit, 0.6));
  root.rotation.y = unit._rig.rotation.y;
  root.scale.setScalar(unitH(unit) / 24);
  const vanes = [];
  for (let i = 0; i < 4; i++) for (const sign of [-1, 1]) {
    const pen = inkStrokes();
    const tip = 14.4 - i * 1.74;
    pen.stroke([[0, 0], [5.4, 0.38], [tip, 1.9]], 2.26, hot ? 0x843724 : 0x415a6c, 0.97);
    pen.stroke([[0, 0], [5.42, 1.41], [tip, 1.92]], 0.49, hot ? 0xffceb6 : 0xd7f7ff, 0.79);
    pen.stroke([[2.1, -0.32], [6, -0.44], [tip * 0.96, 1.61]], 0.64, hot ? lava : ice, 0.89);
    pen.star(tip, 1.9, 1.2, hot ? 0xffc967 : 0xffffbf);
    const vane = pen.mesh({ glow: true, order: 5 });
    vane.scale.x = sign;
    root.add(vane);
    vanes.push({ vane, i, sign, tip });
  }
  function pose(open, drop) {
    for (const { vane, i, sign } of vanes) {
      const angle = -1.3 + (1.87 - i * 0.39) * open - (1.26 + i * 0.49) * drop;
      vane.rotation.z = angle * sign;
      vane.rotation.x = (open - 1) * 0.68 + drop * 2;
      vane.position.set((3.6 + 1.3 * open + drop * (5 + i)) * sign,
        2.3 - i * 0.95 + 5.3 * drop - 24 * drop ** 2, -0.4 + i * 0.13 + drop * (i - 1.5) * 4);
    }
  }
  return { root, vanes, pose };
}

export function unfold({ ctx, scene, unit, hot = false, volley = false }) {
  const { root, vanes, pose } = plumes(unit, hot);
  const duration = volley ? 1070 : hot ? 1000 : 887;
  const promise = showInk(ctx, scene, root, duration, t => {
    const open = hot ? 1 : smooth(t, 0, volley ? 0.22 : 0.43) * (1 - 0.29 * smooth(t, 0.76, 1));
    pose(open, hot ? smooth(t, 0.15, 1) : 0);
    for (const [k, { vane }] of vanes.entries()) {
      const focus = volley ? Math.exp(-(((t - 0.24 - k * 0.062) / 0.07) ** 2)) : 1;
      vane.material.opacity = smooth(t, 0, 0.09) * (1 - smooth(t, 0.73, 1)) * (0.58 + 0.42 * focus);
    }
  });
  function muzzle(i) {
    const { vane, tip } = vanes[i];
    return vane.localToWorld(new THREE.Vector3(tip, 1.9, 0));
  }
  return { promise, muzzle };
}

export async function fireWings(a) {
  const { ctx, deps, unit, player, args } = a;
  if (!player) return 'generic';
  const count = Math.min(8, args.hits);
  const wings = unfold({ ctx, scene: deps.scene, unit, volley: true });
  playEdgeSurge(unit, ice, { durMs: 660 });
  await ctx.wait(238);
  pulse(a, chest(unit), ice, 791);
  await Promise.all([wings.promise, ...Array.from({ length: count }, async (_, i) => {
    if (i) await ctx.wait(66 * i);
    const to = chest(player, 0.47 + (i % 3 - 1) * 0.084);
    const from = wings.muzzle(i);
    await brushFlight(a, { from, to, kind: 'arrow', color: ice, duration: 312, curve: (i % 2 ? 1 : -1) * 3.8,
      arc: 4.9 - i * 0.88, scale: 1.16 });
    if (i === 0) a.releaseBeat?.();
  })]);
}

export function registerShellScript(registerScript) {
  registerScript('bosses/unfurl', async ({ ctx, args, unitById, scene, particles, cast, shake, notify }) => {
    const unit = unitById(args.unit);
    if (!unit || unit._dead) return;
    const hot = args.phase === 3, color = hot ? lava : ice;
    notify?.('phaseChange');
    const wings = unfold({ ctx, scene, unit, hot });
    shake?.impulse?.(hot ? 2.42 : 1.46);
    playEdgeSurge(unit, color, { durMs: 670 });
    const at = chest(unit, 0.67);
    pulse({ ctx, deps: { scene, particles, cast } }, at, color, 1380);
    await ctx.wait(hot ? 183 : 355);
    particles?.spawn(at.x, at.y, {
      z: at.z, count: hot ? 54 : 31, ttl: 0.65, size: 1.85, speed: 21, color, gravity: hot ? -42 : -8,
    });
    await wings.promise;
  });
}
