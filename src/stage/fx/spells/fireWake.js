import { DoubleSide, DynamicDrawUsage, Vector3 } from 'three';
import { Fn, abs, oneMinus, sin, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';
import { spellQuad } from './blocks.js';

// 让几缕内焰追着火头卷过去。暗橘边先破、中心保持连续，不能像一整条激光。
const flame = Fn(([st, t]) => {
  const x = st.x;
  const y = st.y.mul(2).sub(1);
  const curl = sin(t.mul(16).add(x.mul(13))).mul(0.17)
    .add(sin(t.mul(31).add(x.mul(28))).mul(0.055)).mul(oneMinus(x));
  const d = abs(y.sub(curl));
  const rough = sin(x.mul(29).add(y.mul(13)).add(t.mul(47))).mul(0.056)
    .add(sin(x.mul(7).add(y.mul(5)).add(t.mul(17))).mul(0.092));
  const r = x.mul(0.54).add(0.09).add(rough);
  const glow = oneMinus(smoothstep(0.03, 0.93, d));
  const body = oneMinus(smoothstep(r.sub(0.09), r.add(0.062), d));
  const core = oneMinus(smoothstep(0.008, 0.18, d.add(rough.mul(0.51))))
    .mul(smoothstep(0.22, 0.96, x));
  const sparks = oneMinus(smoothstep(0.015, 0.061, abs(d.sub(r).sub(0.12))))
    .mul(smoothstep(0.032, 0.105, rough));
  const fade = smoothstep(0, 0.36, x).mul(oneMinus(smoothstep(0.75, 0.98, abs(y))))
    .mul(smoothstep(0, 0.1, t)).mul(oneMinus(smoothstep(0.86, 1, t)));
  const hot = vec3(1.3, 0.65, 0.16).mul(core);
  const red = vec3(0.87, 0.11, 0.017).mul(body.mul(0.83).add(glow.mul(0.22)).add(sparks));
  return vec4(hot.add(red).mul(fade), 1);
});

const N = 16;
export function fireWakeQuad(progress = uniform(0)) {
  const q = spellQuad({ shade: flame(uv(), progress), width: 1, height: 1, segX: N, name: 'spellFx:fireWake' });
  q.mat.side = DoubleSide;
  q.mat.forceSinglePass = true;
  q.geo.attributes.position.setUsage(DynamicDrawUsage);
  q.quad.frustumCulled = false;
  return q;
}

// 同一条抛物线回采火头身后的一段。面向相机的带宽沿弹道法线展开，不存历史帧，
// 慢放、快进或丢帧都不会令尾焰拉长。只有 fireballCast 的大弹花这一个批次。
export function makeFireWake(ctx, deps, from, to, arcH, size) {
  const t = uniform(0);
  const { quad, geo, release } = fireWakeQuad(t);
  ctx.onKill(release);
  const pos = geo.attributes.position;
  const eye = new Vector3(0, 0, 1);
  if (deps.renderCamera) eye.applyQuaternion(deps.renderCamera.quaternion);
  const tangent = new Vector3();
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const reach = Math.min(0.52, size * 3.3 / (Math.hypot(dx, dy, dz) || 1));
  quad.visible = false;
  deps.scene.add(quad);
  return k => {
    quad.visible = true;
    t.value = k;
    const start = Math.max(0, k - reach);
    for (let i = 0; i <= N; i++) {
      const s = start + (k - start) * i / N;
      const x = from.x + s * dx, z = from.z + s * dz;
      const y = from.y + s * dy + arcH * Math.sin(Math.PI * s);
      tangent.set(dx, dy + Math.PI * arcH * Math.cos(Math.PI * s), dz)
        .cross(eye).normalize().multiplyScalar(size * 0.42);
      pos.setXYZ(i, x - tangent.x, y - tangent.y, z - tangent.z);
      pos.setXYZ(i + N + 1, x + tangent.x, y + tangent.y, z + tangent.z);
    }
    pos.needsUpdate = true;
  };
}
