// 按原画位置呼出一口白雾。最初一小段跟随嘴部关节，之后留在原地，风把它吹散。
// 休止动作直接采样，脚本和战斗的动作轨始终有优先权。立绘离场时同步收掉雾片。
import { MathUtils, Vector3 } from 'three';
import { GpuResourceScope } from '../gpuResources.js';
import { winterPose } from '../animator/winterPoses.js';
import { vapour } from './air.js';

export function coldBreath(unit, wind) {
  const style = winterPose(unit);
  if (!style) return null;
  const { clip, mouth, length } = style;
  const gpu = new GpuResourceScope('coldBreath');
  const seed = unit._breathT;
  const fog = mouth && vapour(1, 1, 0xc4d6e5, { speed: 2.32, seed, curl: 0.13, rise: 0.12 });
  const mesh = fog?.mesh;
  if (mesh) {
    mesh.name = 'breath';
    // 前爪和背剑往往伸到鼻口之前，出气口沿前景冒出，状态条仍在雾片上层。
    mesh.material.depthTest = false;
    gpu.adopt(mesh);
    unit.parent.add(mesh);
  }
  const anchor = new Vector3(), gesture = clip.sample(0);
  const dir = Math.sign(length);
  const first = unit.side === 'player' ? 0.27 : unit.side === 'ally' ? 2.77 : 1.49 + seed * 0.187;
  let elapsed = -first, age = Infinity, serial = 0, exhale = false;
  let amplitude = 1, strength = 0;
  function reset() {
    elapsed = -0.55 - seed * 0.17;
    strength = 0;
    exhale = false;
    age = Infinity;
    if (mesh) mesh.visible = false;
  }
  function cue(force = 1) {
    if (!mesh || age < 0.43) return;
    exhale = true;
    amplitude = force;
  }
  function pose(dt, p) {
    const busy = unit.motion.active || unit._impactT > 0 || unit._stoopTarget >= 1
      || Math.abs(unit.billboard.rotation.x) > 0.13 || !unit.hasArt;
    if (busy) {
      elapsed = -0.47 - seed * 0.09;
      strength = Math.max(0, strength - dt * 14);
    } else {
      const next = elapsed + dt;
      if (elapsed * 1000 < clip.marks.breath && next * 1000 >= clip.marks.breath) cue();
      elapsed = next;
      if (elapsed <= 0) strength = Math.max(0, strength - dt * 14);
      else {
        strength = 1;
        clip.sample(elapsed * 1000, gesture);
        if (elapsed * 1000 >= clip.duration) {
          strength = 0;
          elapsed = -(1.12 + 1.83 * (0.5 + 0.5 * Math.sin(seed + ++serial * 7.93)));
        }
      }
    }
    if (strength) for (const k in gesture) p[k] += gesture[k] * strength;
  }
  function update(dt) {
    if (!fog) return;
    if (exhale) {
      exhale = false;
      age = 0;
    } else age += dt / (1.17 - 0.085 * wind);
    if (age >= 1 || !unit.visible || !unit.hasArt) {
      mesh.visible = false;
      return;
    }
    const h = unit._standeeHeight * unit.scale.y;
    if (age < 0.21) {
      anchor.copy(unit.bodyAnchor(mouth[0], mouth[1]));
      mesh.quaternion.copy(unit.quaternion);
    }
    const rise = age * age;
    const reach = 1 - (1 - age) ** 3;
    const drift = dir * rise * 0.18 + rise * wind * 0.095;
    mesh.position.set(anchor.x + h * drift, anchor.y + h * (rise * 0.13 + age * 0.02), anchor.z + 0.23);
    mesh.scale.set(h * length * (0.28 + reach) * amplitude, h * (0.176 + 0.59 * age) * amplitude, 1);
    const alpha = MathUtils.smoothstep(age, 0, 0.22) * (1 - MathUtils.smoothstep(age, 0.29, 1));
    fog.sample(age + serial * 0.74, alpha * 0.412 * amplitude);
  }
  return { pose, cue, update, reset, dispose() { mesh?.removeFromParent(); gpu.dispose(); } };
}
