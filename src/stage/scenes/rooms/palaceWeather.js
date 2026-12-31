// 南孚宫檐下的一阵风。只用房间时钟，切场不用清理延时器。
// 雷光只亮一次。先有风，铃的摆角最大前响一声，远雷迟到，角色也在这时才听见。
import { MathUtils } from 'three';
import { inkStrokes } from '../../fx/inkGeometry.js';
import { createRng } from '../kit/scatter.js';

const { smoothstep } = MathUtils;

function leak(parent, at, rng, indoors) {
  const pen = inkStrokes();
  const drift = indoors ? 0.035 : 0.138;
  pen.stroke([[0, 0], [-drift * 0.36, 0.36], [-drift * 2.7, 2.7]], 0.145, 0xadc7d5, 0.83);
  pen.stroke([[-drift * 3.2, 3.2], [-drift * 3.7, 3.7]], 0.095, 0xc7e1f3, 0.32);
  const drop = pen.mesh({ glow: true, order: 1 });
  drop.name = 'palace:leak';
  parent.add(drop);
  drop.rotation.y = indoors ? 0 : 0.51;
  const height = indoors ? 16 + rng() * 4 : 26 + rng() * 6;
  const interval = 1.51 + 2.97 * rng();
  const fall = Math.sqrt(height / 102);
  let time = rng() * interval;
  function fallNow(delay) {
    // 梁上存水被震落。已经在半空的雨滴照原轨迹落完。
    time = Math.max(time, interval - fall - delay);
  }
  function advance(dt, flash, surface, sound) {
    time += dt;
    if (time >= interval) {
      time %= interval;
      surface.sweep(at, 3.2);
      sound?.('drop', { volume: indoors ? 0.45 : 0.28, pan: at.x / 118, rate: 0.83 + interval * 0.077 });
    }
    const u = (time - interval + fall) / fall;
    drop.visible = u > 0;
    if (!drop.visible) return;
    const y = height * (1 - u * u);
    drop.position.set(at.x - y * drift, y + 0.14, at.z);
    drop.scale.setScalar(0.34 + 0.66 * u);
    drop.material.opacity = (0.28 + flash * 0.53) * smoothstep(u, 0, 0.25);
  }
  return { advance, fallNow };
}

export function palaceWeather(parent, recipe, surface) {
  const { palace, lodge, layout } = recipe;
  const indoors = !!lodge;
  const plan = palace ?? lodge;
  const rng = createRng(plan.seed + ':thunder');
  const drips = (layout ?? lodge).leaks.map(at => leak(parent, at, rng, indoors));
  let wind = 0, flash = 0, heard = 0;
  let age = -3.25 - rng() * 3.75;
  let distance = 1.41 + 0.62 * rng();
  let pause = 11 + rng() * 13;
  let splash = 0, pan = 0;
  function step(at, force) {
    if (force <= splash || !surface.wet(at)) return;
    splash = force;
    pan = at.x / 87;
  }

  function update(dt, sound) {
    if (splash > 0) {
      sound?.('splash', { pan, volume: Math.min(0.82, 0.65 * splash), rate: 1.29 - Math.min(0.52, splash * 0.33) });
      splash = 0;
    }
    const before = age;
    age += dt;
    if (age >= pause) {
      age -= pause;
      distance = 1.41 + rng() * 0.62;
      pause = 11 + rng() * 13;
    }
    if (before < 0.23 && age >= 0.23) {
      sound?.('chime', { volume: 0.62, pan: -0.39, rate: 0.87 + plan.wind * 0.09 });
    }
    if (before < distance && age >= distance) {
      heard++;
      sound?.('storm', { pan: -0.13, volume: indoors ? 0.76 : 1, rate: 0.97 - (distance - 1.64) * 0.19 });
    }
    wind = age > 0 && age < 3.9 ? Math.sin(age * 5.8) * Math.exp(-age * 0.94) * plan.wind : 0;
    flash = smoothstep(age, 0.66, 0.85) * (1 - smoothstep(age, 0.85, 1.57)) * (indoors ? 0.29 : 0.43);
    // 只有近处一滴能听清。其余落点只留小圈。
    for (let i = 0; i < drips.length; i++) drips[i].advance(dt, flash, surface, i === 1 ? sound : null);
  }
  return {
    update, step,
    shake() {
      for (let i = 0; i < drips.length; i++) drips[i].fallNow(0.081 * (drips.length - 1 - i));
    },
    get wind() { return wind; },
    get flash() { return flash; },
    get heard() { return heard; },
  };
}
