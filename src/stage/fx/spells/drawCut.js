// 冷刃飞行。弧锋在局部 +x，沿弦宽度渐收，内缘的两笔飞白随出手散开。
import { Vector3 } from 'three';
import { Fn, abs, max, oneMinus, sin, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';
import { spellQuad } from './blocks.js';

const edgeShade = Fn(([st, t]) => {
  const y = st.y.sub(0.5).mul(2);
  const x = st.x;
  const press = smoothstep(0.1, 0.94, t);
  const curve = y.mul(y).mul(press.mul(0.22).add(0.42));
  const d = x.add(curve).sub(0.73);
  const envelope = oneMinus(smoothstep(0.21, 0.91, abs(y)));
  const w = max(0.001, envelope.mul(0.098).mul(oneMinus(press.mul(0.6))));
  const core = oneMinus(smoothstep(w.mul(0.18), w, abs(d)));
  const flange = oneMinus(smoothstep(0, w.mul(2.72), abs(d.add(w))));
  const scratch = sin(y.mul(24).add(t.mul(17))).mul(0.024);
  const echo = oneMinus(smoothstep(0.005, 0.022,
    abs(d.add(0.15).add(press.mul(0.12)).add(scratch).sub(y.mul(0.08)))));
  const tip = oneMinus(smoothstep(0.002, 0.013, abs(d.sub(0.061).sub(scratch.mul(0.28)))));
  const rim = smoothstep(0.08, 0.42, abs(y));
  const glow = vec3(1.72, 2.03, 2.54).mul(core)
    .add(vec3(0.16, 0.42, 1.16).mul(flange))
    .add(vec3(0.46, 0.77, 1.4).mul(echo.mul(rim).add(tip)));
  const fade = smoothstep(0, 0.09, t).mul(oneMinus(smoothstep(0.89, 1, t)));
  return vec4(glow.mul(fade).mul(envelope).mul(smoothstep(0.0, 0.07, x)), 1);
});

export function drawCutQuad(t = uniform(0)) {
  return spellQuad({ shade: edgeShade(uv(), t), width: 1, height: 1, name: 'spellFx:drawCut' });
}

export async function drawCut(ctx, deps, origin, target) {
  deps.sound?.('air', { rate: 0.91, pan: -0.14 });
  const t = uniform(0);
  const { quad, release } = drawCutQuad(t);
  ctx.onKill(release);
  const start = new Vector3().copy(origin);
  start.y += 5.5;
  const end = new Vector3().copy(target);
  const camera = deps.renderCamera;
  const projected = end.clone().sub(start);
  if (camera) projected.applyQuaternion(camera.quaternion.clone().invert());
  const angle = Math.atan2(projected.y, projected.x);
  const update = k => {
    t.value = k;
    quad.position.lerpVectors(start, end, k);
    quad.position.y += 2.3 * Math.sin(k * Math.PI);
    if (camera) quad.quaternion.copy(camera.quaternion);
    else quad.quaternion.identity();
    quad.rotateZ(angle + 0.67 - k * 1.13);
    quad.translateX(-4.2 * k); // 弧锋而非面片中心抵达胸口
    quad.scale.set(18, 21 + 7 * Math.sin(Math.PI * k), 1);
  };
  update(0);
  deps.scene.add(quad);
  await ctx.tweenRaw({ k: 0 }, { k: 1 }, { durationMs: 148, ease: 'power1.in', onUpdate: update });
  release();
}
