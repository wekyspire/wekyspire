// 宫殿里慢半拍的机构。时间来自舞台，每帧只写关节和已有灯，不给每次动作另起时间线。
// 判定来自已播放的意图和存活状态。退场、跳过、重新入场都不会改动战斗结算。
import * as THREE from 'three';

const { lerp, smoothstep } = THREE.MathUtils;
const TAU = 2 * Math.PI;

export function createPalaceMotion(plan, parts) {
  const { head, pendulum, bell, ram, blade, arc, flap, cup, scale, swords } = parts;
  const offset = plan.tide * TAU;
  let elapsed = Infinity, strength = 0, count = 0;
  let pair = -1, guards = 0, toll = '', oneLeft = false;
  let entered = false;
  let power = 0, phase = 0;

  function impulse(k = 1) {
    if (elapsed < 0.2 && k <= strength) return;
    elapsed = 0;
    strength = k;
    count++;
  }
  function sync(enemies) {
    if (!plan.apron) return;
    let left = 0, right = 0, n = 0, chime = '';
    for (const e of enemies) {
      if (e.isDead || e.hp <= 0) continue;
      if (e.defId === 'oracleYes') left = e.intention?.fx ?? 'yes';
      if (e.defId === 'oracleNo') right = e.intention?.fx ?? 'no';
      if (e.defId === 'courtSquire') n++;
      if (e.defId === 'candleWarden') chime = e.intention?.fx ?? '';
    }
    if (scale) {
      const next = left === 'yes' || !right ? 1 : -1;
      const solo = !left || !right;
      if (next !== pair || solo !== oneLeft) impulse(solo ? 1 : 0.7);
      pair = next;
      oneLeft = solo;
    }
    // 入场被出牌打断时仍按实际在场侍从收剑。初次召集也可独立触发。
    if (n > 0) entered = true;
    if (guards !== n || toll !== chime) impulse(0.69);
    guards = n;
    toll = chime;
  }

  function update(dt, t, shock, sway, flash) {
    elapsed += dt;
    const kick = elapsed < 1.44 ? strength * Math.sin(elapsed * 8.82) * Math.exp(-elapsed * 2.77) : 0;
    const step = 1 - Math.exp(-dt * 7);
    power = Math.max(power * Math.exp(-dt * 2.4), shock, flash, Math.abs(kick));
    const beat = t + offset;
    if (flap) flap.rotation.x = -0.46 - Math.sin(beat * 2.6) * 0.19 - shock * 0.84 + sway * 0.3;
    if (ram) {
      const u = (beat * 0.19) % 1;
      const pressure = smoothstep(u, 0.16, 0.57) * (1 - smoothstep(u, 0.76, 0.81));
      ram.position.y = 7.52 + Math.max(0, 4.13 * pressure - shock * 3.45);
    }
    if (blade) {
      blade.rotation.z = 0.44 + 0.21 * Math.sin(beat * 0.84) - 0.19 * power;
      arc.material.opacity = Math.max(power, 0.065) * (0.87 + Math.sin(beat * 19) * 0.13);
    }
    if (pendulum) {
      const speed = bell ? 2.41 : 1.79;
      pendulum.rotation.z = Math.sin(beat * speed) * 0.23 + sway * 0.09;
      const advance = Math.floor(beat) + smoothstep(beat % 1, 0.02, 0.18);
      const aim = -TAU / 60 * (advance + count * 3);
      head.rotation.z = lerp(head.rotation.z, aim, step);
      if (bell) bell.rotation.z = Math.sin(beat * 1.2) * (toll === 'toll' ? 0.135 : 0.023)
        + (toll === 'muted' ? 0.095 : 0.54) * kick + 0.13 * sway;
    }
    if (cup) {
      cup.position.y = 6.24 + Math.max(0, kick * 1.87);
      cup.rotation.z = -0.14 * kick;
    }
    if (scale) {
      // 低下的一盘是当下要出手的一方。断开的一端再也抬不起来。
      const aim = pair * (oneLeft ? -0.46 : 0.23);
      scale.rotation.z = lerp(scale.rotation.z, aim, step) + kick * dt * 0.73;
    }
    if (swords) {
      phase = lerp(phase, entered ? 1 : 0, step);
      for (let i = 0; i < swords.length; i++) {
        const aim = i < guards ? 0.08 : 0.65;
        const angle = lerp(-0.16, aim, phase);
        swords[i].rotation.z = lerp(swords[i].rotation.z, (i ? 1 : -1) * (angle + kick * 0.16), step);
      }
    }
    return power;
  }
  return {
    sync, update, impulse,
    reveal() { entered = true; impulse(); },
    get state() { return { pair, guards, toll, oneLeft, entered, count }; },
  };
}
