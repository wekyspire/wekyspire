// 护臂送出时的挤风。三束风从腕后沿着拳面滑过，外弧先成形，内层撕开。
// 背景与拳面都很暗，亮边留出间断，不用一整团白光盖住手绘甲片。
import { Vector3 } from 'three';
import { Fn, abs, float, max, oneMinus, sin, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';
import { spellQuad } from './blocks.js';

const airBlade = Fn(([st, time, ratio]) => {
  const x = st.x;
  const y = st.y.sub(0.5).mul(2);
  const advance = smoothstep(0.01, 0.5, time);
  const open = smoothstep(0.22, 0.81, time);
  const tip = advance.mul(advance).mul(0.68).add(0.16);
  const tail = open.mul(0.84).add(0.01);
  const squash = y.mul(y).mul(0.49).mul(ratio);
  const dent = sin(x.mul(29).add(time.mul(4))).mul(0.008);
  const edge = x.add(squash).sub(tip).div(ratio).add(dent);
  const front = oneMinus(smoothstep(0.006, 0.035, abs(edge)))
    .mul(smoothstep(0.01, 0.15, abs(y))).mul(oneMinus(smoothstep(0.31, 0.83, abs(y))));
  const mask = smoothstep(tail, tail.add(0.18), x).mul(oneMinus(smoothstep(-0.065, 0.018, edge)));
  const streak = (offset, slope, thickness) => {
    const d = abs(y.sub(offset).sub(oneMinus(x).mul(slope)).add(dent));
    const taper = max(0.004, mask.mul(thickness).mul(x.add(0.2)));
    return oneMinus(smoothstep(taper.mul(0.3), taper, d)).mul(mask);
  };
  const jets = streak(0.08, 0.52, 0.061).add(streak(-0.06, -0.26, 0.099)).add(streak(-0.18, -0.63, 0.034));
  const haze = oneMinus(smoothstep(0.02, 0.25, abs(edge))).mul(oneMinus(smoothstep(0.18, 0.82, abs(y))));
  // 四边留足留白，透明度在裁边之前收尽。前锋先灭，尖尾跟进。
  const strength = smoothstep(0, 0.26, time).mul(oneMinus(smoothstep(0.5, 0.95, time)))
    .mul(smoothstep(0, 0.085, x)).mul(oneMinus(smoothstep(0.86, 0.987, x)))
    .mul(oneMinus(smoothstep(0.72, 0.97, abs(y))));
  const light = vec3(1.32, 0.95, 0.56).mul(jets)
    .add(vec3(1.52, 1.41, 1.14).mul(front)).add(vec3(0.39, 0.19, 0.072).mul(haze));
  return vec4(light.mul(strength), float(1));
});

export function fistWakeQuad(t = uniform(0), ratio = uniform(1)) {
  return spellQuad({ shade: airBlade(uv(), t, ratio), width: 1, height: 1, name: 'spellFx:fistWake' });
}

// 两片有折边的护甲向内扣合，撞点泛起一条短亮折线。
const bracers = Fn(([st, t]) => {
  const x = st.x.sub(0.5).mul(2);
  const y = st.y.sub(0.5).mul(2);
  const closed = smoothstep(0.02, 0.38, t);
  const fade = smoothstep(0.49, 0.99, t);
  const separation = oneMinus(closed).mul(0.36).add(fade.mul(0.18));
  const plate = sign => {
    // 两块倾向不同的钢面，中脊、肩棱和下缘分别吃光。
    const u = x.mul(sign).sub(separation);
    const v = y.add(sign === 1 ? separation.mul(0.46) : separation.mul(-0.46));
    const top = v.add(u.mul(0.32)).sub(0.64);
    const side = u.sub(v.mul(0.08)).sub(0.51);
    const corner = u.mul(0.62).sub(v.mul(0.37)).sub(0.406);
    const point = u.mul(1.08).sub(v).sub(0.74);
    const sdf = max(max(top, side), max(corner, point));
    const inside = oneMinus(smoothstep(-0.025, 0.004, sdf));
    const border = oneMinus(smoothstep(0.015, 0.045, abs(sdf.add(0.047))));
    const fillet = oneMinus(smoothstep(0, 0.015, abs(sdf.add(0.142))));
    const ridge = oneMinus(smoothstep(0.008, 0.048, abs(u)));
    const polish = oneMinus(smoothstep(0.03, 0.3, abs(v.add(u.mul(0.67)).sub(t.mul(3.9)).add(1.18))));
    const shine = border.add(ridge.mul(0.68)).add(fillet.mul(0.55)).add(polish.mul(0.48));
    const face = vec3(0.14, 0.44, 0.94).mul(sign === 1 ? 0.46 : 0.22);
    return face.add(vec3(0.46, 0.99, 1.56).mul(shine))
      .mul(inside).mul(smoothstep(-0.012, 0.01, u));
  };
  const gleam = oneMinus(smoothstep(0.01, 0.36, abs(x).add(abs(y).mul(0.56))))
    .mul(oneMinus(smoothstep(0.03, 0.2, abs(t.sub(0.39)))));
  return vec4(plate(1).add(plate(-1)).add(vec3(0.85, 1.2, 1.5).mul(gleam))
    .mul(smoothstep(0.04, 0.2, t)).mul(oneMinus(fade)), 1);
});

export function guardQuad(t = uniform(0)) {
  return spellQuad({ shade: bracers(uv(), t), width: 1, height: 1, name: 'spellFx:bracers' });
}

// 把受击点沿相机射线投回拳套所在的平面。风的长度随双方距离变化，前缘的弧度保持固定。
// 送拳与收尾共用一个补间，进度 0.5 对应命中。每帧从关节取起点，不必记上帧的拖尾。
export async function fistWake(ctx, deps, size, punchMs, target) {
  const t = uniform(0), ratio = uniform(1);
  const { quad, release } = fistWakeQuad(t, ratio);
  ctx.onKill(release);
  const a = new Vector3(), b = new Vector3();
  const camera = deps.renderCamera;
  const ms = punchMs + 115;
  const follow = k => {
    const hand = deps.playerAnchor?.();
    if (!hand) { quad.visible = false; return; }
    t.value = k < punchMs ? 0.5 * k / punchMs : 0.5 + (k - punchMs) / 230;
    quad.visible = true;
    quad.position.copy(hand);
    if (camera) quad.quaternion.copy(camera.quaternion);
    else quad.quaternion.identity();
    a.copy(hand);
    b.copy(target);
    if (camera) {
      a.applyMatrix4(camera.matrixWorldInverse);
      b.applyMatrix4(camera.matrixWorldInverse);
      if (camera.isPerspectiveCamera && b.z < -0.01) b.multiplyScalar(a.z / b.z);
    }
    b.sub(a);
    const reach = Math.hypot(b.x, b.y);
    const width = Math.max(size, reach / 0.82);
    ratio.value = Math.max(0.14, size / width);
    quad.rotateZ(Math.atan2(b.y, b.x));
    quad.translateX(width * 0.48);
    quad.scale.set(width, size * 0.62, 1);
  };
  follow(0);
  deps.scene.add(quad);
  await ctx.tweenRaw({ k: 0 }, { k: ms }, { durationMs: ms, ease: 'none', onUpdate: follow });
  release();
}

export async function lockGuard(ctx, deps) {
  const t = uniform(0);
  const { quad, release } = guardQuad(t);
  ctx.onKill(release);
  const follow = () => {
    const at = deps.playerAnchor?.();
    if (!at) return;
    quad.position.copy(at);
    if (deps.renderCamera) quad.quaternion.copy(deps.renderCamera.quaternion);
    quad.translateX(0.25);
    quad.translateY(2.55);
    quad.scale.set(14, 14, 1);
  };
  follow();
  deps.scene.add(quad);
  await ctx.tweenRaw({ k: 0 }, { k: 1 }, {
    durationMs: 367, ease: 'none', onUpdate: k => { t.value = k; follow(); },
  });
  release();
}
