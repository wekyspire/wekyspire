// 纸片塔在世界里不动。只挂镜头上下两层，共享几何与贴图，爬过一层时复用背后的挂架。
// 画面的笔触、铁件和栏杆都来自原图，窗光只透过暗窗洞。吊灯的发光点同时送进云的散射。
import * as THREE from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import { mix, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { chapterOf, fixedEventOfKind, floorInChapter, kindStaticOf, TOWER_TOTAL_FLOORS } from '../../core/run/towerLayout.js';
import { GpuResourceScope } from '../gpuResources.js';
import { createTowerTextures } from '../art/towerArt.js';

// 窗口框为图中左上、右下的归一化坐标，保留窗棂，不在窗框外描发光色。
const WALLS = [
  ['第一章_基础', [0.537, 0.220, 0.615, 0.360]],
  ['雪原_门洞', [0.490, 0.182, 0.533, 0.301]],
  ['雪原_承重', [0.142, 0.335, 0.188, 0.500]],
  ['雪原_岗楼', [0.206, 0.230, 0.327, 0.439]],
  ['南孚宫_宫旗', [0.240, 0.168, 0.403, 0.404]],
  ['南孚宫_长廊', [0.779, 0.165, 0.848, 0.385]],
  ['南孚宫_看台', [0.401, 0.219, 0.591, 0.420]],
  ['遗迹_垂藤', [0.738, 0.182, 0.821, 0.345]],
  ['遗迹_裂面', [0.710, 0.674, 0.809, 0.844]],
  ['遗迹_藤拱', [0.431, 0.202, 0.638, 0.417]],
  ['太虚_管线', [0.199, 0.164, 0.403, 0.386]],
  ['太虚_长窗', [0.199, 0.167, 0.298, 0.395]],
  ['太虚_星盘', [0.610, 0.275, 0.773, 0.455]],
  ['雪原_兽笼', [0.320, 0.166, 0.700, 0.595]],
  ['南孚宫_王座', [0.432, 0.146, 0.570, 0.616]],
  ['遗迹_云门', [0.317, 0.210, 0.674, 0.930]],
];
// 负号表示左右翻转。门、看台、云门与星盘落在固定层上，换场、读档不重掷外观。
const FLOORS = [
  [1, 0,  2,  3,  0, -2, -3,  0,  3, -2,  0,  2,  3, 0, -3,  0, 13,  0],
  [4, 5, -6, -4,  6, -5,  4,  5, -4, -6,  5,  4, -5, 6, -4, -5, 14,  5],
  [7, 8,  9, -7, -9, -8, -7,  9,  8, -7, -9,  8, -7, 9,  7, -8, -7,  9],
  [11, 10, -12, -11, -10, 11, 12, 10, -11, -12, 10, 11, 12],
];
const LAMP_WARM = new THREE.Color(0xff923c);
const LAMP_COLD = new THREE.Color(0x6dccff);
const WHITE = new THREE.Color(0xffffff);
const WIDTHS = [7.02, 6.94, 7.0, 6.98];

export function glowMap(scope) {
  const n = 80;
  const pixels = new Uint8Array(n * n * 4).fill(255);
  for (let i = 0; i < n * n; i++) {
    const x = (i % n + 0.5) / n - 0.5;
    const y = (Math.floor(i / n) + 0.5) / n - 0.5;
    const d = Math.hypot(x, y) * 2;
    pixels[4 * i + 3] = Math.round(255 * Math.max(0, 1 - d) ** 3.1);
  }
  const tex = scope.create(() => new THREE.DataTexture(pixels, n, n));
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// 纸飞机是四片真实的折面。按机身纵轴翻转掠过塔外，背面纸色比正面暗一些。
export function foldedLetter(scope) {
  const nose = [-0.72, 0.00, 0];
  const folds = [
    [0.66, 0.16, -0.49], [0.38, 0.095, -0.045], [0.57, -0.16, 0],
    [0.38, 0.095, 0.045], [0.66, 0.16, 0.49],
  ];
  const positions = [], colors = [];
  for (let i = 0; i < 4; i++) {
    const color = new THREE.Color([0xc2b296, 0x766553, 0xb7a081, 0xfff4d0][i]);
    positions.push(...nose, ...folds[i], ...folds[i + 1]);
    for (let j = 0; j < 3; j++) colors.push(color.r, color.g, color.b);
  }
  const geometry = scope.create(() => new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const material = scope.create(() => new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, vertexColors: true, transparent: true, depthWrite: false, fog: false,
  }));
  const letter = new THREE.Mesh(geometry, material);
  letter.renderOrder = 12;
  letter.name = '回信';
  letter.visible = false;
  return letter;
}

export function buildTowerFacade(tower, gap) {
  const scope = new GpuResourceScope('towerFacade');
  const art = createTowerTextures(scope);
  const plane = scope.create(() => new THREE.PlaneGeometry(1, 1));
  // 同一根旗杆兼作挂灯横梁，保留锈迹与两端的金属箍。
  const beam = scope.create(() => new THREE.PlaneGeometry(1, 1));
  const beamUV = beam.attributes.uv;
  for (let i = 0; i < beamUV.count; i++) beamUV.setY(i, 0.80 + beamUV.getY(i) * 0.20);
  const iron = scope.create(() => new THREE.MeshLambertMaterial({ color: 0x37343e }));
  const props = new Map();
  function prop(name) {
    if (!props.has(name)) {
      const map = art.get(name);
      const accent = ['挂件_邮筒', '挂件_渡船', '挂件_望远镜', '太虚_塔冠'].includes(name);
      props.set(name, scope.create(() => new THREE.MeshLambertMaterial({
        map, alphaTest: 0.23, emissive: accent ? 0x9c9bab : 0x0b0f15,
        emissiveMap: accent ? map : null,
      })));
    }
    return props.get(name);
  }
  function sheet(parent, mat, z, geo = plane) {
    const obj = new THREE.Mesh(geo, mat);
    obj.position.z = z;
    parent.add(obj);
    return obj;
  }
  const glow = glowMap(scope);
  const shadow = sheet(tower, scope.create(() => new THREE.MeshBasicMaterial({
    map: glow, color: 0x070b19, transparent: true, opacity: 0.89, depthWrite: false,
  })), 0.3);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.55;
  shadow.scale.set(15, 8.7, 1);
  shadow.renderOrder = -4;
  function halo(parent, size, z) {
    const m = sheet(parent, scope.create(() => new THREE.MeshBasicMaterial({
      map: glow, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    })), z);
    m.scale.set(size, size, 1);
    m.renderOrder = 5;
    return m;
  }

  // 同一个节点图供五个槽位复用，换层只改纹理引用和窗口坐标。
  function windowWall(parent) {
    const paint = texture(art.get(WALLS[0][0]));
    const box = uniform(new THREE.Vector4());
    const light = uniform(new THREE.Color());
    const st = vec2(uv().x, uv().y.oneMinus());
    const near = st.sub(box.xy).min(box.zw.sub(st));
    const opening = smoothstep(0, 0.008, near.x.min(near.y));
    const shade = smoothstep(0.005, 0.037, paint.g).oneMinus();
    const local = st.sub(box.xy).div(box.zw.sub(box.xy));
    const facing = local.y.mul(0.70).add(0.20).mul(
      smoothstep(0.15, 0.60, local.sub(0.5).length()).mul(-0.52).add(1),
    );
    const material = scope.create(() => new MeshLambertNodeMaterial({ alphaTest: 0.28 }));
    // 雪夜的石墙吃灰，收住贴图里的蓝紫，亮窗和火芯单独保留色温。
    const frost = uniform(0);
    material.colorNode = vec4(mix(paint.rgb, vec3(paint.g), frost), paint.a);
    material.emissiveNode = light.mul(opening.mul(shade).mul(facing));
    const mesh = sheet(parent, material, 0);
    const pool = halo(parent, 2.4, 0.04);
    pool.name = 'windowLight';
    return { paint, box, light, mesh, pool, frost };
  }

  function createHanger(parent) {
    const bar = sheet(parent, prop('挂件_旧旗'), 0.12, beam);
    const brace = sheet(parent, iron, 0.07);
    const pivot = new THREE.Group();
    parent.add(pivot);
    const cord = sheet(pivot, iron, 0.01);
    const body = sheet(pivot, scope.create(() => new THREE.MeshBasicMaterial({
      map: art.get('挂件_暖灯'), alphaTest: 0.20,
    })), 0.04);
    const bloom = halo(pivot, 3.4, 0.07);
    return { bar, brace, pivot, cord, body, bloom };
  }
  function hang(rig, side, type, seed) {
    const { bar, brace, pivot, cord, body, bloom } = rig;
    bar.visible = brace.visible = pivot.visible = !!type;
    if (!type) return;
    const bell = type === '风铃';
    const cold = type === '冷灯';
    const length = (bell ? 1.48 : 1.74) + 0.13 * Math.sin(seed * 5);
    const y = 2.34 + Math.sin(seed * 7) * 0.37;
    const x = side * (2.80 + length - 0.23);
    bar.position.set(side * (2.8 + length / 2), y, 0.12);
    bar.scale.set(length, 0.28, 1);
    brace.position.set(side * (2.99 + length * 0.23), y - 0.41, 0.07);
    brace.scale.set(1.1, 0.095, 1);
    brace.rotation.z = side * 0.72;
    pivot.position.set(x, y, 0.16);
    const drop = (bell ? 0.42 : 0.81) + Math.sin(seed * 3) * 0.22;
    cord.position.y = -drop * 0.5;
    cord.scale.set(0.042, drop, 1);
    const size = bell ? 1.15 : cold ? 1.53 : 1.43;
    body.material.map = art.get('挂件_' + type);
    body.scale.set(size * (bell ? 0.59 : cold ? 0.45 : 0.65), size, 1);
    body.position.y = -drop - size * 0.39;
    bloom.position.y = body.position.y - size * 0.10;
    bloom.material.color.copy(cold ? LAMP_COLD : LAMP_WARM);
    bloom.visible = !bell;
    rig.bell = bell;
    rig.cold = cold;
    rig.seed = seed;
  }

  function createSlot() {
    const group = new THREE.Group();
    tower.add(group);
    return {
      group, floor: 0,
      wall: windowWall(group),
      decor: sheet(group, prop('挂件_旧旗'), 0.14),
      left: createHanger(group), right: createHanger(group),
    };
  }

  // 雪原基本无灯，南孚宫每层一灯一铃，废墟的灯已将熄灭，星空下换成冷光。
  function mount(slot, floor, totalFloors) {
    const chapter = chapterOf(floor);
    const n = floorInChapter(floor) - 1;
    slot.fixedEvent = fixedEventOfKind(kindStaticOf(floor), { floor, storyMode, totalFloors });
    const plate = slot.fixedEvent === 'cloudGate' ? 15 : FLOORS[chapter][n] ?? 0;
    const [name, box] = WALLS[Math.abs(plate)];
    const mirror = plate < 0 ? -1 : 1;
    const { group, wall, decor, left, right } = slot;
    slot.floor = floor;
    slot.chapter = chapter;
    group.name = floor + ' · ' + name;
    group.position.set(0, (floor - 0.5) * gap, (floor % 2) * 0.008);
    const w = mirror * (plate === 0 ? gap * 2048 / 1199 : WIDTHS[chapter]);
    wall.mesh.scale.set(w, gap + 0.035, 1);
    wall.paint.value = art.get(name);
    wall.frost.value = chapter === 0 ? 0.60 : 0;
    wall.box.value.fromArray(box);
    wall.pool.position.x = ((box[0] + box[2]) / 2 - 0.5) * w;
    wall.pool.position.y = (0.5 - (box[1] + box[3]) / 2) * gap;
    wall.pool.material.color.copy(chapter === 3 || plate === 15 ? LAMP_COLD : LAMP_WARM);
    let a = null, b = null;
    let detail = null;
    // 侧挂物与窗、旧旗错开。左侧不伸进刻度尺，右侧在 16:9 的安全取景范围内。
    if (chapter === 0) {
      if (floor === 1 || n === 16) a = '暖灯';
      else if (plate === 0 && n % 3 === 0) b = '暖灯';
      else if (n % 2 === 0 && plate !== 0) detail = '旧旗';
    } else if (chapter === 1) {
      a = n % 3 === 2 ? '风铃' : '暖灯';
      b = a === '暖灯' ? '风铃' : '暖灯';
      if (Math.abs(plate) === 5) detail = '旧旗';
    } else if (chapter === 2) {
      if (n % 4 === 1) b = '暖灯';
      else a = '暖灯';
      if (Math.abs(plate) === 8 || (Math.abs(plate) === 7 && n % 2 === 0)) detail = '藤架';
    } else {
      if (n % 3 === 1) b = '冷灯';
      else a = '冷灯';
      if (Math.abs(plate) === 11) detail = '管道';
    }
    // 仅固定事件有这些装置，普通事件层不会透出未知房间的玩法。
    if (slot.fixedEvent === 'nightPost') detail = '邮筒';
    if (slot.fixedEvent === 'lastBoat') detail = '渡船';
    if (slot.fixedEvent === 'lastFolio') {
      detail = '望远镜';
      a = '冷灯'; b = null;
    }
    hang(left, -1, a, floor * 0.91);
    hang(right, 1, b, floor * 1.37);
    decor.visible = !!detail;
    if (detail) {
      const side = b === '暖灯' || b === '冷灯' ? -1 : 1;
      decor.material = prop('挂件_' + detail);
      decor.rotation.z = 0;
      if (detail === '邮筒') {
        decor.position.set(-1.93, -1.07, 0.14);
        decor.scale.set(1.26, 1.76, 1);
      } else if (detail === '渡船') {
        decor.position.set(4.23, -0.34, 0.35);
        decor.scale.set(2.56, 0.99, 1);
      } else if (detail === '望远镜') {
        decor.position.set(3.86, -0.55, 0.14);
        decor.scale.set(2.47, 2.12, 1);
      } else if (detail === '旧旗') {
        // 岗楼有外挑旗杆，承重墙挂在窄窗下。长廊的布旗贴墙。
        const guardhouse = Math.abs(plate) === 3;
        const low = Math.abs(plate) === 2;
        const x = guardhouse ? 3.31 : -2.10;
        decor.position.set(x * mirror, low ? -1.42 : 0.11, 0.14);
        decor.scale.set(1.65 * mirror, 1.95, 1);
      } else if (detail === '藤架') {
        // 单窗下承接窗台，裂墙上接在檐口。藤和石托随墙一起翻转，不随挂灯换边。
        const sill = Math.abs(plate) === 7;
        decor.position.set(sill ? wall.pool.position.x : 1.8 * mirror, sill ? 0.05 : 2.24, 0.14);
        decor.scale.set(1.82 * mirror, 1.97, 1);
      } else {
        decor.position.set(2.20 * side, -1.89, 0.14);
        decor.scale.set(1.47 * side, 2.71, 1);
      }
    }
  }

  const slots = Array.from({ length: 5 }, createSlot);
  const lantern = { position: new THREE.Vector3(), color: new THREE.Color(), intensity: 0 };
  const lampLight = new THREE.PointLight(0xff9638, 0, 7, 1.6);
  tower.add(lampLight);
  let roof = null;
  let lens = null;
  let time = 0;
  function cap(focus) {
    const show = Math.abs(focus - TOWER_TOTAL_FLOORS) < 2;
    if (!show && !roof) return;
    if (!roof) {
      roof = sheet(tower, prop('太虚_塔冠'), 0.09);
      roof.scale.set(6.59, 2.43, 1);
      roof.position.y = gap * TOWER_TOTAL_FLOORS + 0.94;
      lens = halo(tower, 1.35, 0.16);
      lens.material.color.copy(LAMP_COLD);
      lens.position.set(0.135, roof.position.y + 0.33, 0.16);
    }
    lens.visible = roof.visible = show;
    lens.material.opacity = 0.52 + Math.sin(time * 1.37) * 0.18;
  }

  // 失火的间歇比摇晃慢，明暗过渡用连续曲线。冷灯偶有失灵，仍不染暖色。
  function flame(chapter, phase) {
    const t = time + phase;
    const dropout = Math.pow(Math.max(0, Math.cos(t * 0.64 + 0.45 * Math.sin(t * 1.2))), 12);
    if (chapter === 3) return (0.88 + 0.08 * Math.sin(t * 1.45)) * (1 - 0.52 * dropout);
    const flicker = 0.86 + 0.068 * Math.sin(t * 9.8) + 0.046 * Math.sin(t * 17.1)
      + 0.052 * Math.sin(t * 4.6 + phase);
    return flicker * (1 - 0.96 * dropout) * (chapter === 2 ? 0.58 : 1);
  }

  function animateHanger(rig, chapter, weather, weight) {
    if (!rig.pivot.visible) return;
    const { seed, bell, body, bloom, pivot } = rig;
    const wave = Math.sin(time * (bell ? 3.86 : 2.61) + seed)
      + 0.28 * Math.sin(time * 1.32 + seed * 5);
    const storm = weather.storm;
    const swing = (chapter === 3 || chapter === 0 ? 0.025 : 0.052) + storm * (bell ? 0.27 : 0.18);
    pivot.rotation.z = swing * wave + storm * (0.12 + weather.gust * (bell ? 0.40 : 0.24));
    if (bell) {
      body.material.color.setScalar(0.42 + weather.flash * 0.83);
      return;
    }
    const light = flame(chapter, seed) * (chapter === 0 ? 0.42 : 1);
    body.material.color.setScalar(0.065 + 1.3 * light + 0.26 * weather.flash);
    bloom.material.opacity = light * (chapter === 0 ? 0.38 : 0.69);
    const intensity = light * weight;
    if (intensity > lantern.intensity) {
      lantern.color.copy(bloom.material.color);
      bloom.getWorldPosition(lantern.position);
      lantern.intensity = intensity;
    }
  }

  let storyMode = false;
  let reply = null;
  let flight = null;

  function endFlight() {
    if (reply) reply.visible = false;
    flight?.resolve();
    flight = null;
  }
  function playReplyFlight(floor, type) {
    endFlight();
    if (!reply) {
      reply = foldedLetter(scope);
      tower.add(reply);
    }
    if (type === 'sample') reply.material.color.setRGB(0.44, 1.08, 1.89);
    else reply.material.color.setRGB(1.25, 1.12, 1);
    return new Promise(resolve => { flight = { floor, elapsed: 0, resolve }; });
  }
  function glide(dt) {
    if (!flight) return;
    flight.elapsed += dt;
    const t = flight.elapsed / 1.25;
    if (t >= 1) { endFlight(); return; }
    const phase = t * Math.PI;
    reply.visible = true;
    reply.material.opacity = THREE.MathUtils.smoothstep(t, 0, 0.07)
      * (1 - THREE.MathUtils.smoothstep(t, 0.78, 1));
    // 先俯冲穿出窗下，掠过刻度尺下沿后再借气流抬头。
    const drop = 5.35 * t + 1.46 * Math.sin(phase * 1.6);
    reply.position.set(-1.74 - t * 12.77, (flight.floor - 0.5) * gap + 1.52 - drop,
      0.43 + Math.sin(phase) * 2.55);
    reply.rotation.set(-0.76 + 0.53 * Math.sin(phase * 2.6), 0.21 * Math.cos(phase),
      Math.atan2(5.35 + 1.46 * Math.PI * 1.6 * Math.cos(phase * 1.6), 12.77), 'ZXY');
    reply.scale.setScalar(0.42 + 0.82 * Math.sin(phase * 0.88));
  }

  const rope = sheet(tower, scope.create(() => new THREE.MeshBasicMaterial({ color: 0x927956 })), 0.28);
  rope.visible = false;
  function rockBoat(slot) {
    const boat = slot.decor;
    boat.rotation.z = Math.sin(time * 1.63) * 0.064;
    boat.position.y = -0.34 + Math.sin(time * 1.22) * 0.13;
    const x0 = 2.79, y0 = 0.68;
    const x1 = boat.position.x - 1.15;
    const y1 = boat.position.y - 0.06 - Math.sin(boat.rotation.z) * 1.15;
    rope.visible = true;
    rope.position.set((x0 + x1) / 2, slot.group.position.y + (y0 + y1) / 2, 0.28);
    rope.rotation.z = Math.atan2(y1 - y0, x1 - x0);
    rope.scale.set(Math.hypot(x1 - x0, y1 - y0), 0.054, 1);
  }

  return {
    lantern, playReplyFlight, endFlight,
    setStoryMode(value) {
      if (storyMode === !!value) return;
      storyMode = !!value;
      for (const slot of slots) slot.floor = 0;
    },
    update(dt, focus, total, weather) {
      time += dt;
      shadow.visible = focus < 3;
      lantern.intensity = 0;
      rope.visible = false;
      glide(dt);
      const center = Math.round(focus);
      for (let f = center - 2; f <= center + 2; f++) {
        const slot = slots[(f + slots.length) % slots.length];
        slot.group.visible = f >= 1 && f <= total;
        if (!slot.group.visible) continue;
        if (slot.floor !== f) mount(slot, f, total);
        const distance = Math.abs(f - focus);
        const weight = Math.max(0, 1 - distance);
        slot.group.visible = distance <= 1.72;
        if (!slot.group.visible) continue;
        if (slot.fixedEvent === 'lastBoat') rockBoat(slot);
        const { chapter, wall } = slot;
        const intensity = slot.fixedEvent === 'cloudGate' ? 0.56 + 0.12 * Math.sin(time * 0.93)
          : flame(chapter, f * 5.8) * (chapter === 0 ? (f % 4 === 2 || f === 17 ? 0.50 : 0)
            : chapter === 1 ? 0.86 : chapter === 2 ? 0.24 : 0.54);
        wall.light.value.copy(wall.pool.material.color).lerp(WHITE, 0.08).multiplyScalar(intensity);
        wall.pool.visible = intensity > 0.001;
        wall.pool.material.opacity = intensity * 0.38;
        animateHanger(slot.left, chapter, weather, weight);
        animateHanger(slot.right, chapter, weather, weight);
      }
      // 一盏跟随挂灯的点光，越过层间分界时先熄再亮，避免在两侧跳动。
      lampLight.intensity = 4.2 * lantern.intensity;
      if (lantern.intensity > 0) {
        lampLight.color.copy(lantern.color);
        tower.worldToLocal(lampLight.position.copy(lantern.position));
        lampLight.position.z += 0.68;
      }
      cap(focus);
    },
    dispose() {
      endFlight();
      tower.clear();
      art.dispose();
      scope.dispose();
    },
  };
}
