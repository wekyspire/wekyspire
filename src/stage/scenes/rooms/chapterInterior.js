// 四章室内。挂件与塔外同源，钟面、星轨和雾在房间空间里走，画面不占 HUD。
// 房间树回收全部网格、材质与贴图，单独收尾的只有借来的粒子发射器。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { uniform, mx_noise_float, smoothstep, uv, vec3, vec4, abs, float } from 'three/tsl';
import { chapterOf, kindStaticOf } from '../../../core/run/towerLayout.js';
import { halo } from '../../fx/air.js';
import { inkStrokes } from '../../fx/inkGeometry.js';
import { sharedTowerArtCache } from '../../art/towerArt.js';
import { createRng } from '../kit/scatter.js';
import { FLOOR_Y, FLOOR_X0 } from './walls.js';
import { gateLight } from './gateLight.js';
import { createPalaceMotion } from './palaceMotion.js';
import { palaceWeather } from './palaceWeather.js';
import { lodgeMotion } from './palaceLodge.js';

const TAU = Math.PI * 2;
const PALETTE = [
  { fog: 0x343e4a, sky: 0x66717d, pool: 0xb1bbc3, pin: 0xc4e2f4 },
  { fog: 0x202039, sky: 0x545675, pool: 0x98a7d2, pin: 0xff9961 },
  { fog: 0x28393a, sky: 0x485f5d, pool: 0x8eb8bc, pin: 0xf3c577 },
  { fog: 0x111a33, sky: 0x434d70, pool: 0x909fd2, pin: 0x78dafa },
];

function mount(group, o, x, y, z) {
  o.position.set(x, y, z);
  group.add(o);
  return o;
}

// 同一个点的星芒与漫反射分开画，亮心藏在灯笼里面。

// 雾只在中后景穿行。纵向两条噪声带随横风错开，明暗从脚下堆起，不是盖屏滤镜。
function fogBank(group, clock, z, height, strength, color = vec3(0.24, 0.38, 0.39)) {
  const p = uv();
  const phase = p.x.mul(6).add(z);
  const a = mx_noise_float(vec3(phase.sub(clock.mul(0.067)), p.y.mul(2), clock.mul(0.042)));
  const b = mx_noise_float(vec3(phase.mul(2.6).add(clock.mul(0.031)), p.y.mul(4), 3.2));
  const thickness = a.mul(0.52).add(b.mul(0.25)).add(0.58);
  const edge = float(1).sub(smoothstep(0.5, 1, abs(p.x.sub(0.5)).mul(2)));
  const alpha = smoothstep(0, 0.74, thickness.sub(p.y.mul(0.8))).mul(edge)
    .mul(smoothstep(0, 0.22, p.y)).mul(float(1).sub(smoothstep(0.56, 1, p.y))).mul(strength);
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  mat.colorNode = vec4(color, alpha);
  const o = mount(group, new THREE.Mesh(new THREE.PlaneGeometry(192, height), mat), -6, height * 0.47, z);
  o.renderOrder = 2;
  return o;
}

// 残钟只剩八个刻度。针每走四步就退一步，钟楼的时间走不准了。
function ruinedClock(group, tick, boss) {
  const clock = mount(group, new THREE.Group(), -43, 21, -62);
  clock.rotation.y = 0.18;
  clock.rotation.z = -0.21;
  const rim = inkStrokes(), hand = inkStrokes();
  rim.arc(12, 1.5, 0x382f28, -0.84, 5.4, 0.22);
  rim.arc(11.5, 0.32, 0xbc9964, -0.81, 5.1, 0.45);
  rim.arc(10, 0.15, 0x907956, 0.32, 4.6, 0.38);
  for (const i of [0, 1, 2, 3, 4, 6, 7, 8]) {
    const angle = i * TAU / 12;
    const mark = r => [Math.cos(angle) * r, Math.sin(angle) * r];
    rim.stroke([mark(i % 3 ? 9.1 : 8), mark(10.65)], i % 3 ? 0.34 : 0.8, 0xc29b61, 0);
  }
  hand.stroke([[0, -2.7], [0, 0], [0, 7.7]], 0.82, 0xc6a66e, 0.85);
  hand.star(0, 0, 1.3, 0xffd785);
  clock.add(rim.mesh({ opacity: 0.68 }));
  const needle = mount(clock, hand.mesh({ opacity: 0.82 }), 0, 0, 0.2);
  const pendulum = inkStrokes();
  pendulum.stroke([[0, 0], [0, -17]], 0.24, 0x9a7952, 0);
  pendulum.star(0, -17, 1.6, 0xd6b977);
  const arm = mount(clock, pendulum.mesh({ opacity: 0.71 }), 0, 0, -0.12);
  if (boss) clock.scale.setScalar(1.14);
  tick.push((t, shock, sway) => {
    const step = Math.floor(t);
    const turns = v => v - Math.floor(v / 5) * 2;
    needle.rotation.z = -(turns(step) + (turns(step + 1) - turns(step))
      * THREE.MathUtils.smoothstep(t - step, 0, 0.17)) * TAU / 12 + shock * TAU / 4;
    arm.rotation.z = 0.21 + Math.sin(t * Math.PI) * 0.28 - sway * 0.45;
    needle.material.opacity = 0.82 + shock * 0.18;
  });
}

// 终塔仪器。三道互成角度的实体轨道，地板投出与它共用星点的观测图。
function orrery(group, tick, rng, floor, boss) {
  const frame = mount(group, new THREE.Group(), -42, 20, -58);
  frame.rotation.y = 0.33;
  const R = boss ? 14 : 11;
  const rings = [];
  for (let i = 0; i < 3; i++) {
    const orbit = inkStrokes();
    const r = R - i * 1.65;
    orbit.arc(r, i ? 0.17 : 0.32, i ? 0x80bce5 : 0xd0a362);
    orbit.arc(r + 0.46, 0.36, 0xbceaff, 0.3, 0.8 + i, 0.94);
    orbit.star(r, 0, i ? 0.83 : 1.24, 0xf5d298);
    if (!i) for (let k = 0; k < 36; k++) {
      const a = k * TAU / 36;
      const v = n => [n * Math.sin(a), n * Math.cos(a)];
      orbit.stroke([v(r + 0.4), v(r + (k % 3 ? 1 : 1.8))], 0.23, 0xe6b983, 0);
    }
    const ring = orbit.mesh({ glow: true, opacity: i === 0 ? 0.53 : 0.38 });
    ring.rotation.x = 0.25 + i * 0.48;
    frame.add(ring);
    rings.push(ring);
  }
  const chart = inkStrokes();
  const stars = Array.from({ length: 7 }, (_, i) => [(i - 3) * 3.6, (rng() - 0.5) * 10]);
  chart.stroke(stars, 0.17, 0x96c5df, 0);
  for (const [x,y] of stars) chart.star(x, y, rng() * 0.75 + 0.48, 0xd6f7fd);
  const floorChart = mount(group, chart.mesh({ opacity: 0.33, glow: true }), -12, 0.38, -19);
  floorChart.rotation.x = -Math.PI / 2;
  const core = inkStrokes();
  core.star(0, 0, 2.2, 0xffebb7);
  frame.add(core.mesh({ glow: true }));
  const glow = mount(frame, halo(24, 0x5fb6ef, 0.31), 0, 0, 0.2);
  tick.push((t, shock, sway) => {
    rings[0].rotation.z = t * 0.047 + shock * 0.46;
    rings[1].rotation.z = -t * 0.19 + floor - shock * 1.34;
    rings[2].rotation.z = 0.83 + t * 0.29 + shock * 2.21;
    rings[2].rotation.y = Math.sin(t * 0.2) * 0.39;
    frame.rotation.z = sway * 0.16;
    glow.scale.setScalar(1 + Math.cos(t * 1.84) * 0.15 + shock * 1.78);
    floorChart.material.opacity = 0.24 + 0.08 * Math.sin(t * 0.78) + 0.58 * shock;
  });
}

// 挂件在钉子处绕轴摆动。贴图到达前不画白片，绳索与灯光跟着同一个摆轴。
function hanging(group, tick, rng, name, x, y, z, height, swing, light, bracket = false) {
  const hook = mount(group, new THREE.Group(), x, y, z);
  hook.rotation.y = 0.47;
  if (!bracket) {
    const cord = inkStrokes();
    cord.stroke([[0, -0.4], [0, 42]], 0.38, 0x2b2721, 0);
    hook.add(cord.mesh());
  }
  const pivot = new THREE.Group();
  hook.add(pivot);
  const sheet = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0),
    new THREE.MeshBasicMaterial({
      color: light ? 0xfff3da : bracket ? 0x999eab : 0xb9aeaa, transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false,
    }),
  );
  sheet.material.forceSinglePass = true;
  sheet.renderOrder = 2;
  sheet.visible = false;
  pivot.add(sheet);
  function syncImage() {
    const image = sharedTowerArtCache.getModule('挂件_' + name);
    if (!image) return;
    const texture = new THREE.Texture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    sheet.material.map = texture;
    sheet.material.needsUpdate = true;
    sheet.scale.set(height * image.width / image.height, height, 1);
    sheet.visible = true;
  }
  syncImage();
  const phase = rng() * TAU;
  const rate = 1.32 + 0.64 * rng();
  const glow = light && mount(pivot, halo(height * 2.3, light.color, light.halo ?? 0.55), 0, -0.53 * height, 0.2);
  const period = 9 + rng() * 7;
  tick.push((t, shock, sway) => {
    if (!sheet.visible) syncImage();
    const wind = Math.sin(t * 0.57 + phase);
    pivot.rotation.z = swing * (Math.sin(t * rate + phase) * (1 + wind * 0.38) + wind * 0.46 + sway * 2.9);
    if (light) {
      const beat = (t + phase) % period;
      const dim = THREE.MathUtils.smoothstep(beat, 5.2, 5.67) * (1 - THREE.MathUtils.smoothstep(beat, 6.13, 6.72));
      const power = (1 + Math.sin(t * 7.86 + phase) * 0.035 + Math.cos(t * 4.2) * 0.06 - dim * 0.81)
        * (1 - shock * 0.87);
      glow.scale.setScalar(power);
      sheet.material.color.setScalar(0.22 + power * (light.gain ?? 0.76));
      if (light.pool) {
        light.pool.position.x = x + (light.offset ?? 0) + Math.sin(pivot.rotation.z) * height * 0.53;
        light.pool.intensity *= (light.power ?? 14) * (light.floor ? light.floor + power * (1 - light.floor) : power);
      }
    }
  });
}

function rainPools(group, tick, rng, leaks) {
  // 水沿着窗框淌进来。水圈是落在地表的几何，不随视角转动。
  for (let i = 0; i < 5; i++) {
    const strokes = inkStrokes();
    strokes.arc(2.1, 0.17, 0x909ac8, 1.4, 4.4, 0.2);
    strokes.arc(1.4, 0.09, 0xb8c3e6, 4.1, 5.2, 0.38);
    const ring = leaks ? mount(group, strokes.mesh({ glow: true }), leaks[i].x, 0.16, leaks[i].z)
      : mount(group, strokes.mesh({ glow: true }), -56 + rng() * 48, 0.43, -26 + rng() * 31);
    ring.rotation.x = -Math.PI / 2;
    ring.rotation.z = rng() * TAU;
    const offset = rng(), pace = 0.53 + rng() * 0.44;
    tick.push(t => {
      const p = (t * pace + offset) % 1;
      ring.scale.setScalar(0.06 + 1.55 * p);
      ring.material.opacity = Math.max(0, 0.42 - p * 0.6);
    });
  }
}

export function createChapterInterior({ recipe, lighting, seed, marks, surface, campfire, gate, parts }) {
  const floor = recipe.towerFloor;
  const chapter = chapterOf(floor);
  const boss = recipe.fortress ? recipe.fortress.kind === 'keep' : kindStaticOf(floor) === 'boss';
  const rng = createRng(seed + ':indoor:' + floor);
  const { palace, lodge } = recipe;
  const runner = lodge && lodgeMotion(lodge, parts);
  const works = palace && createPalaceMotion(palace, parts);
  const palette = palace || lodge ? { fog: 0x333a44, sky: 0x687480, pool: 0xb3bec9 } : PALETTE[chapter];
  const group = new THREE.Group();
  group.name = 'chapterInterior';
  group.position.y = FLOOR_Y;
  const tick = [], clock = uniform(0);
  const { hemi, fill, bounceA, bounceB, centerFill, battleGlow } = lighting.structure;
  hemi.color.lerp(new THREE.Color(palette.sky), 0.4);
  fill.color.lerp(new THREE.Color(palette.pool), 0.55);
  battleGlow.color.lerp(new THREE.Color(palette.pool), 0.32);
  centerFill.color.lerp(new THREE.Color(palette.pool), 0.55);
  if (recipe.fog) recipe.fog = { ...recipe.fog, color: palette.fog, near: Math.min(recipe.fog.near, 154) };
  const cool = chapter === 3 || (chapter === 2 && floor % 2);
  const shelter = recipe.shelter ?? lodge;
  const shell = recipe.layout?.shell;
  const lamp = shelter ? 0xf9c68c : shell ? 0xffdab0 : cool ? 0x76d6ff : 0xffaa55;
  const hook = shelter?.lamp ?? shell?.lamp ?? { x: -66, y: 32 + rng() * 5, z: -34, height: 16 };
  bounceA.color.setHex(lamp);
  bounceA.position.set(hook.x, FLOOR_Y + hook.y - 0.75 * hook.height, hook.z + 2);
  hanging(group, tick, rng, cool ? '冷灯' : '暖灯', hook.x, hook.y, hook.z, hook.height, shell ? 0.047 : 0.086,
    { color: lamp, pool: bounceA, ...(shell || shelter ? { gain: 0.44, halo: 0.22, power: shelter ? 2.45 : 7.6, floor: 0.52, offset: shelter ? 0 : 7.4 } : {}) }, !!(shell || shelter));
  const weather = (palace || lodge) && palaceWeather(group, recipe, surface);
  let flash = 0, next = 3 + rng() * 5;
  const hall = recipe.fortress;
  const backlight = gate && hall && gateLight(group, shell, hall.guardian);
  surface?.mount(group, backlight);
  const haze = hall && uniform(0.09 * hall.wind);
  if (palace) {
    const { deck } = recipe.layout;
    // 反弹光随台面法线转动。照在秤杆和文书上，触发机关时才稍微抬亮。
    bounceB.position.set(deck.x + 14 * Math.sin(deck.ry), FLOOR_Y + 21, deck.z + 14 * Math.cos(deck.ry));
    bounceB.color.setHex(palace.wing === 1 || parts.scale ? 0xb0c4d4 : 0xe3c59f);
    if (parts.bell || parts.cup) {
      const early = bounceB.color.clone(), late = new THREE.Color(parts.bell ? 0x6087bb : 0xb7423f);
      tick.push(() => bounceB.color.lerpColors(early, late, works.late));
    }
    hanging(group, tick, rng, '风铃', -75.6, 26.9, 4, 9.3, 0.11 * palace.wind, null, true);
    fogBank(group, clock, -62, 23, 0.117, vec3(0.16, 0.19, 0.24));
  } else if (shell) {
    // 门内只留一灯。将原有的反弹光移到横梁下方，灯灭时仍能看清空位与台阶。
    const { east, z, banner } = shell;
    if (banner) hanging(group, tick, rng, hall.banner, banner.x, banner.y, banner.z,
      hall.kind === 'collapse' ? 11.5 : 14, 0.027 * hall.wind, null, true);
    // 台面离开左廊时，反光点随主展品移走。斜光下要能分辨展品，不给每件展品开一盏灯。
    const main = recipe.layout.exhibit?.pieces[0];
    if (main) bounceB.position.set(main.x + 8, FLOOR_Y + 24, main.z + 9);
    else bounceB.position.set(east + 2, FLOOR_Y + 25, z + 20);
    const steel = hall.guardian === 'mefm1';
    const rot = hall.guardian === 'corruptSource';
    const forge = hall.guardian === 'pyro';
    bounceB.color.setHex(steel ? 0xaacde6 : rot ? 0xb8c991 : forge ? 0xe5ab80 : 0xb6c4ce);
    if (boss) {
      bounceB.position.set((east + shell.west) / 2 + 6, FLOOR_Y + 22, z + 26);
      if (rot || steel) {
        const reflection = new THREE.Color(rot ? 0x91af85 : 0x91b3d6);
        centerFill.color.lerp(reflection, 0.54);
        battleGlow.color.lerp(reflection, 0.41);
      }
    }
    if (recipe.fog) recipe.fog = { ...recipe.fog, near: 141, far: 448, color: 0x323841 };
    fogBank(group, clock, -51, 17, haze, rot ? vec3(0.19, 0.26, 0.14) : vec3(0.17, 0.20, 0.23));
  } else if (lodge) {
    bounceB.position.set(lodge.court ? 15 : 6, FLOOR_Y + 14, -54);
    bounceB.color.setHex(0x9aafc4);
    tick.push(() => { bounceB.intensity *= 4.65; });
    hanging(group, tick, rng, '风铃', -27, lodge.h - 0.2, -56.2, 7, 0.12, null, true);
    fogBank(group, clock, -55, 12, 0.106, vec3(0.16, 0.21, 0.27));
  } else if (shelter) {
    bounceB.color.setHex(0x89a3c5);
    bounceB.position.set(29, FLOOR_Y + 4, -73);
    tick.push(() => { bounceB.intensity *= 4.4; });
    hanging(group, tick, rng, '旧旗', -47, 31, -69, 21, 0.043);
    fogBank(group, clock, -71, 8, 0.15, vec3(0.19, 0.24, 0.3));
  } else if (chapter === 0) {
    hanging(group, tick, rng, floor % 2 ? '旧旗' : '藤架', -48, 31, -69, 20, 0.027);
    hanging(group, tick, rng, '暖灯', -28, boss ? 35 : 28, -67, 11, 0.048, { color: 0xff9f5d });
  } else if (chapter === 1) {
    hanging(group, tick, rng, '旧旗', -62, 31, -65, 23, 0.086);
    hanging(group, tick, rng, '风铃', -47, 29, -60, 15, 0.135);
    hanging(group, tick, rng, '风铃', -39, 29, -57, 11, 0.122);
    rainPools(group, tick, rng);
  } else if (chapter === 2) {
    ruinedClock(group, tick, boss);
    fogBank(group, clock, -49, 23, 0.34);
    fogBank(group, clock, -9, 12, 0.17);
  } else {
    orrery(group, tick, rng, floor, boss);
    hanging(group, tick, rng, '管道', -71, 35, -73, 31, 0);
    const line = inkStrokes();
    line.stroke([[-58, 6], [-42, 6], [-34, 12], [-14, 12], [-6, 7], [64, 7]], 0.38, palette.pin, 0.12);
    const supply = mount(group, line.mesh({ glow: true }), 0, 0, -71);
    tick.push((t, shock) => { supply.material.opacity = 0.19 + 0.16 * Math.sin(t * 1.84) + shock * 0.6; });
  }
  let emitter = null;
  const snow = chapter === 0;
  // 只从画外那束光里扬起稍大的尘絮。按实际方向求交，调整光口时不把粒子留在灯笼周围。
  const opening = hall && recipe.wall.windows[0];
  const draft = opening && lighting.moonlight.target.position.clone().sub(lighting.moonlight.position);
  const dustX = opening ? FLOOR_X0 + 42 : -66;
  const dustZ = palace ? 14 : opening ? (opening.z0 + opening.z1) / 2 + (dustX - FLOOR_X0) * draft.z / draft.x : -21;
  // 破防的冲击有两种余波。光源与钟针先退后归，灯绳和摆锤继续来回晃。
  // 用舞台模拟时间，同一轮群攻只激发一次，转场时不留计时器。
  let since = Infinity, force = 0, sporeMist = 0;
  // 登场和转段各落一道闸。下落先加速，落齿后短暂回弹，最终位置不依赖帧率。
  let gateFrom = 0, gateTo = 0, gateTime = Infinity;
  function lowerGate(distance) {
    if (!gate || gateTo >= distance) return;
    gateFrom = FLOOR_Y - gate.position.y;
    gateTo = distance;
    gateTime = 0;
  }
  function jolt(strength) {
    if (since < 0.32 && force >= strength) return;
    since = 0;
    force = strength;
    if (chapter === 1 && !weather) {
      flash = Math.max(flash, 0.86 * force);
      next = Math.max(next, 5);
    }
  }
  const interactions = {
    ...(surface ? {
      footfall: { respond: (_, { at, force = 1 }) => {
        surface.sweep(at, force * 11);
        weather?.step(at, force);
      } },
      heat: { respond: (_, { at, temp = 1 }) => surface.sweep(at, 9 + temp * 6, true) },
    } : {}),
    ...(palace ? {
      palaceAct: { respond: (_, { force, rite } = {}) => works.impulse(force, rite) },
    } : {}),
    ...(lodge?.shop ? {
      paid: { respond: (_, { at }) => {
        runner.stamp(at);
        surface.sweep(at, 14);
      } },
    } : {}),
    ...(hall || palace || lodge ? { impact: { respond: (_, { at, severity = 4, guardBreak } = {}) => {
      jolt(0.35);
      if (lodge && !lodge.shop) weather.shake();
      if (!guardBreak) surface?.sweep(at, 11 + severity * 1.45);
      if (!guardBreak && severity >= 6) weather?.step(at, 0.72);
      if (!guardBreak) marks?.strike(at, Math.min(1.45, 0.65 + severity * 0.09));
    } } } : {}),
    guardBreak: { respond: (_, { at } = {}) => {
      jolt(1);
      surface?.sweep(at, 24);
      weather?.step(at, 1.13);
      marks?.strike(at, 1.44);
    } },
    bossReveal: { respond: (_, { at } = {}) => {
      jolt(0.77);
      works?.reveal();
      lowerGate(3.8);
      surface?.sweep(at, 29, hall?.guardian === 'pyro');
      if (boss) marks?.strike(recipe.layout?.trails?.[0] ?? at, 1.82);
    } },
    phaseChange: { respond: (_, { id } = {}) => {
      jolt(1);
      lowerGate(8.4);
      if (hall) surface?.sweep(recipe.layout.trails[0], 33, id === 'pyro');
      works?.impulse();
      if (hall && id === 'corruptSource') sporeMist = 0.17;
    } },
    thunder: { respond: () => jolt(0.68) },
  };
  function update(dt, particles, sound) {
    clock.value += dt;
    since += dt;
    if (gate && gateTime < 0.24 && gateTime + dt >= 0.24) {
      // 齿栅落到底才震下横木的积雪。两束从两根固定门柱的内侧滑落。
      // 覆甲重闸压低共鸣，机匣上的绞盘声较紧。第二次落闸比亮相再沉一点。
      const pitch = hall?.guardian === 'pangolinKing' ? 0.86 : hall?.guardian === 'mefm1' ? 1.12 : 1;
      sound?.('gate', { pan: -0.29, rate: gateTo < 5 ? pitch : pitch * 0.89 });
      for (const x of [shell.west + 4.6, shell.east - 4.6]) {
        particles?.spawn?.(x, FLOOR_Y + shell.height - 11, {
          z: shell.z + 4.3, count: 16, speed: 6.5, vy: -9, gravity: -24,
          size: 0.95, color: 0xb0c3d3, ttl: 1.12,
        });
      }
    }
    const falling = gateTime < 0.68;
    gateTime += dt;
    if (gate && falling) {
      const t = gateTime / 0.24;
      const k = t < 1 ? t * t : 1 - Math.abs(Math.sin((t - 1) * 8)) * 0.17 * Math.exp((1 - t) * 3.7);
      gate.position.y = FLOOR_Y - (gateTime >= 0.68 ? gateTo : THREE.MathUtils.lerp(gateFrom, gateTo, k));
    }
    if (backlight) backlight.update(gateTime, FLOOR_Y - gate.position.y);
    const shock = since < 1.25 ? force * THREE.MathUtils.smoothstep(since, 0, 0.14)
      * (1 - THREE.MathUtils.smoothstep(since, 0.14, 1.25)) ** 2 : 0;
    let sway = since < 4 ? force * Math.sin(since * 6.7) * Math.exp(-since * 1.43) : 0;
    if (weather) {
      weather.update(dt, sound);
      sway += weather.wind;
      flash = weather.flash;
      runner?.update(dt, sway, sound);
    } else if (chapter === 1) {
      next -= dt;
      if (next < 0) {
        flash = 1;
        next = 8 + rng() * 14;
      }
      flash *= Math.exp(-dt * 7);
    }
    // 房间照明先还原本帧基值，这里只叠加天候的强度。仍受聚焦和首领压暗控制。
    hemi.intensity *= 1.48 + flash * 2.7;
    centerFill.intensity *= 1.18;
    fill.intensity *= 1.26 + flash * 6;
    lighting.moonlight.intensity *= 1.14 + flash * 5;
    for (const animate of tick) animate(clock.value, shock, sway);
    if (!emitter && particles?.spawnEmitter && chapter < 2) {
      emitter = particles.spawnEmitter(dustX, FLOOR_Y + (opening ? 24 : 32), {
        color: snow ? 0xc2dfef : 0xa9bcde, z: dustZ, alpha: opening ? 0.58 : 0.79,
        rate: snow ? 11 : 23, size: opening ? 1.6 : snow ? 2.25 : 1.4, radius: 9, zJitter: opening ? 4 : 9,
        speed: 1.7, vbx: 4, vby: snow ? -5.6 : -19.7, gravity: 0, ttl: snow ? 5 : 1.4,
      });
    }
    let gleam = campfire?.heat ?? 1;
    if (works) {
      const spark = works.update(dt, clock.value, shock, sway, flash, sound);
      gleam = 1 + spark * 2.4;
      bounceB.intensity *= (parts.scale ? 12 : 8.6) * (1 + 0.61 * spark);
      if (emitter) emitter.rate = (19 + 7 * Math.sin(clock.value * 0.57)) * palace.wind;
    }
    surface?.update(dt, flash, gleam);
    if (hall) {
      // 沿左侧原有的光路扬尘。复用同一个发射器，连击也只更改瞬时流量。
      const breeze = hall.wind * (1 + 0.14 * Math.sin(clock.value * 0.91));
      if (emitter) emitter.rate = 7 + 5 * breeze + 31 * shock;
      sporeMist *= Math.exp(-dt * 0.55);
      bounceB.intensity *= boss ? 12 : recipe.layout.exhibit?.pieces[0].id === 'altarStone' ? 8
        : recipe.layout.exhibit?.deck.pivot ? 14 : 18;
      haze.value = 0.11 * breeze + 0.12 * shock + sporeMist;
    }
  }
  return {
    group, update, interactions, works, weather,
    dispose() { emitter?.stop?.(); emitter = null; },
  };
}
