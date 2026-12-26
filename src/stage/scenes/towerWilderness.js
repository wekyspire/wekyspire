// 塔楼层外景。近处的雨雪用 GPU 常驻实例，远处的月、云带和星河交给 towerSky，
// 中景由 towerClouds 按场景深度做体积合成。只有地面是固定的，镜头沿塔上升。

import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshLambertNodeMaterial } from 'three/webgpu';
import { CAMERA_AZIMUTH } from '../StageManager.js';
import {
  Fn, uniform, varying, uv, positionLocal, cameraPosition, cameraViewMatrix,
  modelWorldMatrix, instancedBufferAttribute, select, cross,
  vec2, vec3, vec4, float, mix, fract, floor, sin, cos, exp, length, max, clamp,
  // ⚠ 本文件已有一个 JS 侧 smoothstep（塔层插值/雪丘压平用），TSL 版取别名
  smoothstep as tslSmoothstep,
} from 'three/tsl';
import { buildTowerClouds, CLOUD_PRESETS } from './towerClouds.js';
import { buildTowerSky } from './towerSky.js';
import { GpuResourceScope } from '../gpuResources.js';

// 布景色来自雪夜、紫灰的雷雨、雾中的青灰石壁和上空冷蓝的云海。
// 云层亮面、远景、雾和照向墙面的冷光分别调色，避免一层雾抹成单色。
export const SKY_TOP = 0x1e2a43;
export const SKY_BOTTOM = 0x647488;
const FOG_DENSITY = 0.012;
const GROUND_BASE_Y = -58;
const STORM_WIND = { x: 9.5, z: 3.7 };
const PALETTES = [
  [SKY_TOP, SKY_BOTTOM, 0xb2c2da, 0x65758b, 0x25293e, 0xc5d6ef],
  [0x1d2136, 0x423953, 0xada8cc, 0x504c66, 0x201d35, 0xd9d4ef],
  [0x273843, 0x566970, 0xc1ced0, 0x6b858b, 0x263a45, 0xdaede3],
  [0x131b33, 0x344269, 0x94abdb, 0x5b74a0, 0x17203a, 0xb5d0fc],
].map(row => row.map(hex => new THREE.Color(hex)));

// 结算留在抵达的天色里。给静态章节一份独立的颜色，避免与爬升期间的插值互写。
export function chapterSkyColors(chapter) {
  const [top, bottom, cloud] = PALETTES[chapter];
  return { top: top.clone(), bottom: bottom.clone(), cloud: cloud.clone() };
}

// 只有南孚宫是雷雨。三章收声，四章完全越过雪线。
export function towerStormLevel(floor) {
  return smoothstep(17, 19, floor) * (1 - smoothstep(35.5, 37.5, floor));
}

// 塔世界位（塔环境与塔身的共享锚点：MapStage 塔组、专属机位缺省、雪原贴地都取它）。
// 定义在本件而非 MapStage：scenes 层不得反向 import stages——那条链会把 MapStage
// 的 Vite 专属依赖（import.meta.glob 等）拖进 node/headless，破坏本件的可安全构造。
export const TOWER_X = 58;             // 塔楼横向位置（右侧）
export const TOWER_Z = -10;
export const TOWER_FLOOR_HEIGHT = 7;
// 塔基轻吻雪面 0.5 单位（防贴地浮空的发丝缝）；层 f 模块中心 = 塔基 + (f-0.5)×层高，
// 即层 1 直接坐在塔基线上、只埋 0.5——公式若差半层，塔身大部分入土。
export const TOWER_BASE_Y = GROUND_BASE_Y - 0.5;

/**
 * billboard 纸片塔的水平朝向角（绕 y，朝向塔楼层专属机位）。
 * 塔楼层相机走 towerCameraPose 专属机位（非 StageManager 基准机位）且固定，
 * 一次性算角即可，无需逐帧 billboard。from 缺省与 towerCameraPose 的缺省塔位一致。
 */
export function towerFacingY(from = { x: 58, z: -10 }) {
  const cam = towerCameraPose({ towerX: from.x, towerZ: from.z }).position;
  return Math.atan2(cam.x - from.x, cam.z - from.z);
}

/**
 * 塔楼层专属机位（塔楼投影至少占屏 1/3）：
 * 沿世界相机基准方向（az/el 同角）拉近到塔前 `dist` 处，视线锚在塔中心向画面
 * 左侧偏 `lateral`——塔落在画面右侧（常驻面板在左，长期构图不挡塔）。
 * 世界相机是三舞台共享的，机位借用走「onEnter 设、onExit restoreBaseCamera」协议。
 * @returns { position: THREE.Vector3, lookAt: THREE.Vector3 }
 */
const CAMERA_ELEVATION_TOWER = 9;  // 度：俯视角（眼高必须高于场内一切水平面，否则水平面露底=仰视矛盾）
export function towerCameraPose({
  towerX = TOWER_X, towerY = TOWER_BASE_Y, towerZ = TOWER_Z, dist = 30, lateral = 5, yOffset = -2
} = {}) {
  const az = THREE.MathUtils.degToRad(CAMERA_AZIMUTH);
  const el = THREE.MathUtils.degToRad(CAMERA_ELEVATION_TOWER);
  // 视线方向（相机 → 场景），与 StageManager 基准机位同角
  const dir = new THREE.Vector3(
    -Math.sin(az) * Math.cos(el),
    -Math.sin(el),
    -Math.cos(az) * Math.cos(el),
  );
  // 画面右向（水平）：dir × up 的水平归一化
  const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
  const tower = new THREE.Vector3(towerX, towerY, towerZ);
  const lookAt = tower.clone().addScaledVector(right, -lateral);
  const position = lookAt.clone().addScaledVector(dir, -dist);
  position.y += yOffset; // 轻微下移，塔底露出更多雪原
  return { position, lookAt };
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// 非负取模（x - y*floor(x/y)，y>0 时结果恒非负）。⚠ TSL 的 mod 在 WGSL
// 侧生成原生 `%`（取余，符号随被除数）——回绕量随时间为负会把雪片甩出盒外，
// 必须用本 Fn（与 moonDust.js 的 modPos 同式，两处就地定义）。
const modPos = Fn(([x, y]) => x.sub(y.mul(floor(x.div(y)))));

// ---- 雪花（GPU 常驻实例化四边形）----
// 雪云阶段：急迫斜向纷飞 + 湍流扭曲 +
// 沿飞行方向拉伸（速度感）。Points 无法拉伸 → 实例化四边形（每粒一实例，4 顶点）。
// 结构性口径：顶点合成在**局部系**做——模型矩阵仅平移（setAnchorY 抬盒），
// 世界系的 billboard 偏移量在局部系逐分量相等，positionNode（局部）+ modelWorldMatrix
// 取世界位两路并行。
function buildSnowfall({ count = 6200 } = {}) {
  // 近场体积盒贴视锥走廊：相机在 (≈37, 锚点y, 11) 向塔 (58, -10) 及远处雪原看——
  // 盒子罩住「相机→塔→塔后远处」这条走廊即可。全盒均匀撒点，盒体远大于视锥时粒子
  // 都撒到画外。盒随 setAnchorY 平移（相机爬升跟随）。
  const VOL_MIN = new THREE.Vector3(-43, -15, -40);
  const VOL_MAX = new THREE.Vector3(75, 40, 20);
  const span = VOL_MAX.clone().sub(VOL_MIN);
  const seeds = new Float32Array(count * 3); // 实例属性：三路独立随机流
  for (let i = 0; i < count; i++) {
    seeds[i * 3] = Math.random() * 1000;
    seeds[i * 3 + 1] = Math.random() * 1000;
    seeds[i * 3 + 2] = Math.random() * 1000;
  }
  const quad = new THREE.PlaneGeometry(1, 1); // 单位四边形（x,y ∈ [-0.5,0.5]）
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('uv', quad.attributes.uv);
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
  geometry.instanceCount = count;

  // ---- uniforms：TSL uniform() 节点（经 `.value` 推值）----
  const uTime = uniform(0);
  const uSize = uniform(0.105);
  const uFall = uniform(1.4);
  const uStorm = uniform(new THREE.Vector2());
  const uTravel = uniform(new THREE.Vector3());
  const uStormAmt = uniform(0);    // 配方混合（MapStage 按层驱动；0=一章平静雪）
  const uVolMin = uniform(VOL_MIN);
  const uVolSpan = uniform(span);
  const uOpacity = uniform(0.8);
  const uFogDensity = uniform(FOG_DENSITY);

  // ---- 顶点侧（无控制流 = 纯表达式；select 兜底共线，不进 Fn）----
  const aSeed = instancedBufferAttribute(geometry.attributes.aSeed, 'vec3');
  const sA = aSeed.x, sB = aSeed.y, sC = aSeed.z;

  // 逐粒出生点（实例无位置属性，从 seed 派生——否则全体挤在原点靠位移扩散）
  const origin = uVolMin.add(uVolSpan.mul(vec3(
    fract(sA.mul(0.731)), fract(sB.mul(0.517)), fract(sC.mul(0.913)))));
  // 同一粒子的振幅和频率不随天气突变。速度积分由宿主推进，越过雪线没有位移跳切。
  const ampX = float(0.78).add(fract(sB.mul(7.7)).mul(1.1));
  const wX = float(0.65).add(fract(sA.mul(3.1)).mul(0.51));
  const pX = sA.mul(41.0);
  const ampZ = float(0.5).add(fract(sC.mul(5.9)).mul(0.86));
  const wZ = float(0.49).add(fract(sB.mul(5.3)).mul(0.43));
  const pZ = sB.mul(23.0);
  const weight = fract(sA.mul(17.31)).mul(0.9).add(0.7);
  const fall = uFall.mul(weight);
  const wind = uStorm;
  const vel = vec3(
    wind.x.add(ampX.mul(sin(wX.mul(uTime).add(pX)))),
    fall.negate(),
    wind.y.add(ampZ.mul(sin(wZ.mul(uTime).add(pZ)))));
  const disp = vec3(
    uTravel.x.add(ampX.div(wX).mul(float(1.0).sub(cos(wX.mul(uTime).add(pX))))),
    uTravel.y.mul(weight).negate(),
    uTravel.z.add(ampZ.div(wZ).mul(float(1.0).sub(cos(wZ.mul(uTime).add(pZ))))));
  // 盒内回绕（出生点 + 位移后取模；斜风下三轴都回绕；非负取模见 modPos 注）
  const unwrapped = origin.add(disp);
  const base = vec3(
    uVolMin.x.add(modPos(unwrapped.x.sub(uVolMin.x), uVolSpan.x)),
    uVolMin.y.add(modPos(unwrapped.y.sub(uVolMin.y), uVolSpan.y)),
    uVolMin.z.add(modPos(unwrapped.z.sub(uVolMin.z), uVolSpan.z)));
  // 世界位中心（模型矩阵仅平移——billboard 偏移在局部/世界逐分量相等，见头注口径）
  const wp = modelWorldMatrix.mul(vec4(base, 1.0)).xyz;
  // 实例四边形：长轴沿飞行方向（storm 拉伸；calm stretch=1 即圆片），宽度轴 = 飞行 × 视线
  const speed = length(vel);
  const vdir = vel.div(max(speed, 1e-3));
  const viewDir = cameraPosition.sub(wp).normalize();
  const sideRaw = cross(vdir, viewDir);
  const sideLen = length(sideRaw);
  // 逆光共线兜底（normalize(0) 的 NaN 分支被 select 舍弃）
  const side = select(sideLen.lessThan(1e-4), vec3(0.0, 1.0, 0.0), sideRaw.normalize());
  const r = fract(sC.mul(11.3)).mul(0.9).add(0.6);
  const halfW = uSize.mul(r).mul(0.5);
  const stretch = mix(1.0, clamp(speed.mul(0.84), 1.0, 22.0), uStormAmt);
  const vDepth = varying(cameraViewMatrix.mul(vec4(wp, 1.0)).z.negate(), 'vDepth'); // 视深（片元雾衰减）
  const vWorldY = varying(wp.y, 'vWorldY');   // 世界高度（片元近地面衰减：雪片落近雪原变暗变透明）

  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    // NodeMaterial 内建输出链：toneMapped 缺省 true，渲进 RT 时 three 按目标判定
    // 跳过输出变换
  });
  // 位置节点（局部系）：长轴沿飞行方向、宽度轴 = 飞行 × 视线，角点展开成四边形
  material.positionNode = base
    .add(side.mul(positionLocal.x.mul(2.0).mul(halfW)))
    .add(vdir.mul(positionLocal.y.mul(2.0).mul(halfW).mul(stretch)));

  // ---- 片元侧：沿飞行方向拉伸的软条 + 距离雾衰减 ----
  {
    // vUv（0..1，y 沿飞行方向）还原截面圆——拉伸只体现在形状上
    const p = uv().sub(0.5);
    const d = length(p);
    // WGSL 正向边改写：GLSL smoothstep(0.5, 0.12, x) ≡ 1 - smoothstep(0.12, 0.5, x)
    let a = tslSmoothstep(0.12, 0.5, d).oneMinus().mul(uOpacity);
    // uFogDensity 与场景 FogExp2 同值同公式（squared exp）——远处雪片自然融雾淡出
    a = a.mul(exp(uFogDensity.mul(uFogDensity).mul(vDepth).mul(vDepth).negate()));
    // 近机淡出：盒随相机锚点平移（相机在盒内），贴脸雪片按屏幕比例放大到巨幅
    // 且可能跨近裁剪面拉花（"泼水"）——5~14 单位内平滑隐去
    a = a.mul(tslSmoothstep(5.0, 14.0, vDepth));
    // 近地面衰减：雪片落近雪原（GROUND_BASE_Y）变暗变透明——亮雪片压在暗雪原上
    // 会糊成一片白噪，落地带 0.8→7 单位内渐隐、色彩同步压暗
    const gFade = tslSmoothstep(float(GROUND_BASE_Y + 0.8), float(GROUND_BASE_Y + 7.0), vWorldY);
    const dim = mix(0.3, 1.0, gFade);
    material.colorNode = vec4(vec3(0.75, 0.77, 0.8).mul(dim), a.mul(gFade));
  }

  const object = new THREE.Mesh(geometry, material);
  object.name = 'snowfall';
  object.frustumCulled = false; // 盒内回绕，包围球没意义
  object.renderOrder = 80;
  return {
    object,
    uniforms: {
      uTime, uSize, uTravel, uFall, uStorm, uStormAmt,
      uVolMin, uVolSpan, uOpacity, uFogDensity,
    },
  };
}

/**
 * 建塔楼层荒原环境。
 * @returns { group, fog, setAnchorY(y), update(dt), dispose() }
 *   fog 挂宿主 scene（scene.fog = fog）；setAnchorY 同步「随相机爬升」的环境件
 *   （雪盒 + 中心填充光）到当前层锚点高度。
 */
export function buildTowerWilderness({ towerX = TOWER_X, towerZ = TOWER_Z } = {}) {
  const group = new THREE.Group();
  group.name = 'towerWilderness';
  const scope = new GpuResourceScope('towerWilderness');
  const fog = new THREE.FogExp2(SKY_BOTTOM, FOG_DENSITY);
  const weather = {
    floor: 1, snow: 1, storm: 0, mist: 0, stars: 0,
    flash: 0, gust: 0, meteor: 0, boltColor: new THREE.Color(0xc4dfff),
  };
  const colors = { top: new THREE.Color(), bottom: fog.color, cloud: new THREE.Color() };
  // 无头验算不触碰 canvas，地形和云层仍可独立构造。
  const sky = typeof document !== 'undefined'
    ? buildTowerSky(towerCameraPose({ towerX, towerZ }), weather) : null;
  if (sky) group.add(sky.group);

  // ---- 雪云体积层（towerClouds.js）：mesh pass → 云 march（读场景深度）→ 合成。
  // 接入 = StageManager 的 composeScene 钩子（本件产出 clouds，MapStage 委托
  // composeFrame；gallery 主循环直接调同一条管线）。
  const clouds = buildTowerClouds({
    sunDir: new THREE.Vector3(-60, 90, -40), // 与 rim 平行光同向（月光透云）
  });
  clouds.uniforms.uSkyTop.value.setHex(SKY_TOP);
  clouds.uniforms.uSkyBottom.value.setHex(SKY_BOTTOM);
  clouds.uniforms.uFogColor.value = fog.color;   // 共享 Color 实例：远云融雾 = 地平线暗雾带

  // ---- 光照：雪夜，两半球环境光（上灰蓝天空 / 下偏白雪地反光）+ 弱冷平行光做雪丘体积 ----
  const hemi = new THREE.HemisphereLight(0x848b96, 0x9aa0a8, 1.08);
  group.add(hemi);
  const rim = new THREE.DirectionalLight(0xc7cad0, 0.09);
  rim.position.set(-60, 90, -40);
  group.add(rim);

  // 中心静态光（central）：一层/塔基专属——固定不打光到高层，塔底的「门厅灯」。
  // 位置与强度是调参位，别在 setAnchorY 里动它。
  const central = new THREE.PointLight(0xe9ebed, 0.8, 300, 0.5);
  central.name = 'centralLight';
  central.position.set(towerX - 9, TOWER_BASE_Y + 5, towerZ + 7);
  group.add(central);

  // 当前层补光随镜头上移，雷光掠过时朝塔身反照。
  const track = new THREE.PointLight(0xe9ebed, 42, 300, 2);
  track.name = 'floorTrackLight';
  track.position.set(towerX - 2, TOWER_BASE_Y + 3, towerZ + 3);
  group.add(track);

  // ---- 雪原：起伏地面（三组错频正弦缓丘 + 塔基周围压平），受半球光与指数雾 ----
  const fieldGeo = new THREE.PlaneGeometry(56, 56, 36, 36);
  fieldGeo.rotateX(-Math.PI / 2);
  {
    const pos = fieldGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      let h = Math.sin(x * 0.021 + z * 0.013) * 2.2
        + Math.sin(x * 0.043 - z * 0.031 + 1.7) * 1.4
        + Math.sin(z * 0.061 + x * 0.052 + 4.1) * 0.8;
      h *= 0.27 * smoothstep(4, 21, Math.hypot(x, z));
      pos.setY(i, h);
    }
    fieldGeo.computeVertexNormals();
  }
  // 只在塔脚铺一圈受光实地，往远处融进画出的雪丘。
  const fieldMat = new MeshLambertNodeMaterial({ color: 0x8794b1, transparent: true, alphaTest: 0.015 });
  fieldMat.opacityNode = tslSmoothstep(3, 22, length(positionLocal.xz)).oneMinus();
  const field = new THREE.Mesh(fieldGeo, fieldMat);
  field.name = 'snowfield';
  field.position.set(towerX, GROUND_BASE_Y, towerZ);
  field.renderOrder = -5;
  group.add(field);
  scope.own(fieldGeo);
  scope.own(fieldMat);

  // ---- 雪花 ----
  const snow = buildSnowfall();
  group.add(snow.object);
  scope.own(snow.object.geometry);
  scope.own(snow.object.material);

  const palette = [colors.top, colors.bottom, colors.cloud, clouds.uniforms.uSkyTop.value,
    clouds.uniforms.uSkyBottom.value, new THREE.Color()];
  const { ch1, ch2, ch3, ch4 } = CLOUD_PRESETS;
  const u = snow.uniforms;
  function setStormLevel(v, floor = null) {
    const rain = Math.min(1, Math.max(0, v));
    const clear = floor == null ? 0 : smoothstep(53, 55, floor);
    const white = floor == null ? 1 - rain : 1 - smoothstep(17, 19, floor);
    const mist = Math.max(0, 1 - white - rain - clear);
    Object.assign(weather, { floor: floor ?? 1, snow: white, storm: rain, mist, stars: clear });
    for (const k in ch1) {
      clouds.params[k] = ch1[k] * white + ch2[k] * rain + ch3[k] * mist + ch4[k] * clear;
    }
    for (let i = 0; i < palette.length; i++) {
      const a = PALETTES[0][i], b = PALETTES[1][i], c = PALETTES[2][i], d = PALETTES[3][i];
      palette[i].setRGB(
        a.r * white + b.r * rain + c.r * mist + d.r * clear,
        a.g * white + b.g * rain + c.g * mist + d.g * clear,
        a.b * white + b.b * rain + c.b * mist + d.b * clear,
      );
    }
    fog.density = FOG_DENSITY * white + 0.009 * rain + 0.016 * mist + 0.003 * clear;
    u.uFogDensity.value = fog.density;
    u.uStormAmt.value = rain;
    u.uSize.value = 0.105 * white + 0.029 * rain + 0.068 * mist;
    u.uFall.value = 1.40 * white + 17.5 * rain + 0.73 * mist;
    u.uOpacity.value = 0.82 * white + 0.48 * rain + 0.33 * mist;
    snow.object.visible = u.uOpacity.value > 0.001;
    field.visible = floor == null || floor < 3;
    clouds.syncParams();
  }
  function update(dt) {
    sky?.update(dt, colors);
    const { storm, mist, gust, flash, boltColor } = weather;
    const wind = storm * (1 + gust * 0.3);
    u.uStorm.value.set(STORM_WIND.x * wind, STORM_WIND.z * wind);
    u.uTravel.value.x += u.uStorm.value.x * dt;
    u.uTravel.value.y += u.uFall.value * dt;
    u.uTravel.value.z += u.uStorm.value.y * dt;
    u.uTime.value += dt;
    track.color.copy(palette[5]).lerp(boltColor, flash * 0.8);
    track.intensity = 42 + mist * 8 + flash * 41;
    hemi.intensity = 1.08 + flash * 0.40;
    clouds.uniforms.uFlash.value.copy(boltColor).multiplyScalar(flash * 0.23);
    clouds.update(dt);
  }
  setStormLevel(0, 1);
  update(0);

  return {
    group, fog, clouds, weather,
    precipitation: u,
    setAnchorY(y, camera = null) {
      snow.object.position.y = y;
      track.position.y = y + 1.75;
      sky?.setAnchorY(y, camera);
    },
    setStormLevel,
    get stormLevel() { return weather.storm; },
    update,
    dispose() {
      sky?.dispose();
      clouds.dispose();
      group.removeFromParent();
      scope.dispose();
    },
  };
}
