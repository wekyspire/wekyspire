// 宫殿里慢半拍的机构。时间来自舞台，每帧只写关节和已有灯，不给每次动作另起时间线。
// 判定来自已播放的意图和存活状态。退场、跳过、重新入场都不会改动战斗结算。
import * as THREE from 'three';

const { lerp, smoothstep } = THREE.MathUtils;
const TAU = 2 * Math.PI;

export function createPalaceMotion(plan, parts) {
  const { head, pendulum, bell, ram, blade, arc, flap, cup, scale, swords } = parts;
  const { mail, seal, chimes, fans, flicker } = parts;
  const offset = plan.tide * TAU;
  let elapsed = Infinity, strength = 0, count = 0;
  let pair = -1, guards = 0, toll = '', oneLeft = false;
  let entered = false, leftGuard = false, leader = true;
  // 首次同步只恢复现场。战斗中真正进入第二段才吹动火苗、拨快机芯。
  let second = null, gust = Infinity, late = 0;
  let power = 0, phase = 0;

  let ringing = Infinity, tipping = Infinity;
  let clock = offset, stopped = 0;
  function impulse(k = 1, rite) {
    if (rite === 'toll') ringing = 0;
    if (rite === 'prayer') tipping = 0;
    if (elapsed < 0.2 && k <= strength) return;
    elapsed = 0;
    strength = k;
    count++;
  }
  function sync(enemies) {
    if (!plan.apron) return;
    let left, right, n = 0, chime = '', guardSlot;
    const commander = swords && enemies.find(e => e.defId === 'knightCommander');
    for (const e of enemies) {
      if (e.isDead || e.hp <= 0) continue;
      if (e.defId === 'oracleYes') left = e;
      if (e.defId === 'oracleNo') right = e;
      if (e.defId === 'courtSquire') {
        n++;
        guardSlot = e.slot;
      }
      if ((bell && e.defId === 'candleWarden') || (cup && e.defId === 'bishopMarchand')) {
        if (second === false && e.secondPhase) { gust = 0; impulse(1); }
        if (second == null) late = e.secondPhase ? 1 : 0;
        second = !!e.secondPhase;
      }
      if (e.defId === 'candleWarden') chime = e.intention?.fx ?? '';
    }
    if (scale) {
      // 双方都没有作答（眩晕等）时天平回中。失去一方时倾向空盘。
      const solo = !!left !== !!right;
      const next = solo ? (left ? 1 : -1) :
        left?.intention?.fx === 'yes' ? 1 : right?.intention?.fx === 'no' ? -1 : 0;
      if (next !== pair || solo !== oneLeft) impulse(solo ? 1 : 0.7);
      pair = next;
      oneLeft = solo;
    }
    // 入场被出牌打断时仍按实际在场侍从收剑。初次召集也可独立触发。
    if (n > 0) entered = true;
    if (swords) {
      leftGuard = n > 1 || (n === 1 && (guardSlot ?? 0) < (commander?.slot ?? 2));
      leader = !!commander && !commander.isDead && commander.hp > 0;
    }
    if (guards !== n || toll !== chime) impulse(0.69);
    guards = n;
    toll = chime;
  }

  function update(dt, t, shock, sway, flash, sound) {
    elapsed += dt;
    ringing += dt;
    tipping += dt;
    const kick = elapsed < 1.44 ? strength * Math.sin(elapsed * 8.82) * Math.exp(-elapsed * 2.77) : 0;
    const step = 1 - Math.exp(-dt * 7);
    power = Math.max(power * Math.exp(-dt * 2.4), shock, flash, Math.abs(kick));
    const beat = t + offset;
    if (gust === 0 && dt > 0) sound?.(bell ? 'catch' : 'air', { rate: 0.6, pan: -0.16, volume: 0.83 });
    gust += dt;
    late = lerp(late, second ? 1 : 0, 1 - Math.exp(-dt * 2.9));
    flicker?.(beat, sway, Math.max(shock, Math.abs(kick)), late, gust);
    if (fans) {
      for (let i = 0; i < fans.length; i++) {
        const u = (beat + i * 0.24) % 8.6;
        const bow = smoothstep(u, 1.3, 2.6) - smoothstep(u, 4.3, 6.8);
        fans[i].rotation.z = (i ? 1 : -1) * (0.39 * bow - 0.116 + shock * 0.1) + 0.035 * sway;
      }
    }
    if (mail) {
      // 纸从格口滑出，下端碰到信捆，翻平后渐渐被下面的信吞没。
      const u = beat % 6.3;
      const slip = smoothstep(u, 1.26, 1.57);
      const fold = smoothstep(u, 1.5, 2.09);
      const settle = smoothstep(u, 3.9, 5.86);
      mail.visible = u > 0.32 && settle < 1;
      mail.scale.y = smoothstep(u, 0.32, 1.26);
      mail.position.set(0.96 * fold, 14.08 - 0.93 * slip - 2.66 * fold - 0.76 * settle, 0.99 + 0.22 * slip);
      mail.rotation.x = -Math.PI * 0.5 * fold - 0.09 * slip * (1 - fold);
      mail.rotation.z = -0.075 * Math.sin(beat * 3.6) * (1 - fold);
      mail.rotation.y = 0.093 * fold;
      const flick = u > 2 ? Math.exp(-(u - 2) * 4.55) * Math.sin((u - 2) * 12) : 0;
      flap.rotation.x = -0.46 - Math.sin(beat * 2.6) * 0.19 - shock * 0.84 + sway * 0.3 - 0.53 * flick;
      if (u >= 2 && u - dt < 2) sound?.('deal', { rate: 0.7, volume: 0.34, pan: -0.2 });
    }
    if (ram) {
      const u = (beat * 0.19) % 1;
      const pressure = smoothstep(u, 0.16, 0.57) * (1 - smoothstep(u, 0.76, 0.81));
      const strike = u >= 0.81 ? Math.exp(-(u - 0.81) * 25) : 0;
      if (u >= 0.81 && u - dt * 0.19 < 0.81) sound?.('oak', { pan: -0.21, rate: 0.77, volume: 0.33 });
      ram.position.y = 7.52 + pressure * (4.13 - shock * 2.5) + 0.34 * Math.abs(Math.sin((u - 0.81) * 113)) * strike;
      seal.scale.setScalar(1.83 + 3.46 * (1 - strike));
      seal.material.opacity = strike * 0.84;
      power = Math.max(power, strike * 0.52);
    }
    if (blade) {
      // 慢合快断。先从瓷瓶顶跃弧，闸刀刚碰到铜座就被弹开。
      const u = beat % 5.8;
      const load = smoothstep(u, 0.18, 4.53) - smoothstep(u, 4.56, 4.89);
      const spark = smoothstep(u, 3.64, 4.54) - smoothstep(u, 4.57, 5.09);
      if (u >= 4.56 && u - dt < 4.56) sound?.('catch', { pan: -0.19, rate: 1.23, volume: 0.46 });
      blade.rotation.z = 0.59 * (1 - load) * (1 - power * 0.37);
      power = Math.max(power, spark * 0.84);
      arc.material.opacity = Math.max(power, 0.055) * (0.73 + Math.sin(beat * 51) * 0.27);
    }
    if (pendulum) {
      const speed = bell ? 2.41 : 1.79;
      // 已止钟时擒纵卡住。再走时接续原相位，不补跳指针。
      stopped = lerp(stopped, toll === 'muted' ? 1 : 0, step);
      clock += dt * (1 - stopped) * (1 + late / 3);
      pendulum.rotation.z = (Math.sin(clock * speed) * 0.23 + sway * 0.09) * (1 - stopped);
      const advance = Math.floor(clock) + smoothstep(clock % 1, 0.02, 0.18);
      const aim = -TAU / 60 * (advance + (bell ? 0 : count * 3));
      if (chimes) for (let i = 0; i < chimes.length; i++) {
        const u = (clock + i * 3.51) % 7.02;
        const swing = Math.sin(u * (4.39 - i * 0.86)) * Math.exp(-u * 1.28);
        chimes[i].rotation.z = (i ? 1 : -1) * (0.28 * swing + 0.04 * shock) + 0.09 * sway;
      }
      head.rotation.z = lerp(head.rotation.z, aim, step);
      if (bell) bell.rotation.z = (1 - stopped) * (Math.sin(beat * 1.2) * (toll === 'toll' ? 0.135 : 0.023)
        + 0.46 * kick + 0.13 * sway)
        + (ringing < 2.7 ? Math.sin(7 * ringing) * Math.exp(-1.6 * ringing) * 0.46 : 0);
    }
    if (cup) {
      cup.position.y = 6.24 + Math.max(0, kick * 1.87);
      const pour = smoothstep(tipping, 0, 0.21) * (1 - smoothstep(tipping, 0.3, 0.85));
      cup.rotation.z = -0.14 * kick - (0.43 + late * 0.23) * pour;
    }
    if (scale) {
      // 低下的一盘是当下要出手的一方。断开的一端再也抬不起来。
      const aim = pair * (oneLeft ? -0.46 : 0.23);
      scale.rotation.z = lerp(scale.rotation.z, aim, step) + kick * dt * 0.73;
    }
    if (swords) {
      phase = lerp(phase, entered ? 1 : 0, step);
      for (let i = 0; i < swords.length; i++) {
        const manned = guards === 2 || (guards === 1 && (i === 0) === leftGuard);
        const aim = !leader ? 1.03 : manned ? 0.08 : 0.65;
        const angle = lerp(-0.16, aim, phase);
        swords[i].rotation.z = lerp(swords[i].rotation.z, (i ? 1 : -1) * (angle + kick * 0.16), step);
      }
    }
    return power;
  }
  // 用机关局部坐标取世界落点。试演和支线可能没有相应布景，调用处仍可只演手上动作。
  const pin = (joint, x, y, z) => joint ? out => joint.localToWorld(out.set(x, y, z)) : null;
  const anchors = {
    cup: pin(cup, 0, 9.23, 0),
    bell: pin(bell, 0, -12.37, 1.4),
    left: pin(swords?.[0], 0, 20.9, 0.43),
    right: pin(swords?.[1], 0, 20.9, 0.43),
    yes: pin(scale, -9.05, 4.63, 0),
    no: pin(scale, 9.05, 4.63, 0),
  };
  return {
    sync, update, impulse, anchors,
    reveal() { entered = true; impulse(); },
    get late() { return late; },
    get state() { return { pair, guards, toll, oneLeft, entered, count, second: !!second }; },
  };
}
