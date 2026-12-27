// 混合 deferred 着色（实验路径，?deferred=1，战斗舞台先行）：
//   pass A 房间 opaque → G-buffer 三附件（albedo / 视空间法线 / rough-metal 常量槽）；
//   pass B 全屏光照 → 写回月光 composer 的场景色 RT（线性 HDR）：点光表（DataTexture）
//           + 月光平行光（shadow map 硬件比较，march 同式）+ 副平行光 + 半球环境 + 线性 fog；
//   pass C 层 0 forward 余量（单位立牌/粒子/法术/玻璃）autoClear=false 叠画，不写深度。
//   unlit 件（skydome/自发光族）经 G-buffer 的 mat 槽 r<0 标记在光照段直通。
// 铁律承接：MRT 槽位节点在材质上下文求值（materialRoughness/Metalness 属性节点读每材质
//   常量，twin 上同名属性赋值）；动态循环上界 = 固定 MAX + Break（towerClouds 同款）；
//   灯表走 DataTexture（TSL uniform 数组不可用）；光强 = color×intensity（无 4π 因子，
//   AnalyticLightNode 同式）；雾 = FogNode 的 smoothstep(near, far, 视距)。
// 透明件 G-buffer 深度比较（立牌 alphaTestNode 硬 discard / 世界粒子 soft fade，
//   见 post/gbufDepth.js）。每个 16×16 图块在一个计算步骤中读取深度、剔除并写入灯表。
// 已知缺口：alphaTest 切割件进 G-buffer（rough 槽与 alpha 冲突须四槽或另案）；多次散射
//   LUT 补偿（当前 TS 单次散射，spec 略保守）；RoomStage 接入。
import * as THREE from 'three';
import { MeshBasicNodeMaterial, StorageBufferAttribute } from 'three/webgpu';
import {
  Fn, If, Loop, Break, uniform, texture, textureLoad, uv, storage,
  vec2, vec3, vec4, ivec2, float, int, uint, max, min, dot, mix, pow, sqrt, abs, cross, normalize, length,
  clamp, smoothstep, oneMinus, instanceIndex, screenCoordinate,
  mrt, normalView, materialRoughness, materialMetalness, output,
} from 'three/tsl';
import { passUV, makeFullScreenPass, disposeFullScreenPass } from './passes.js';
import { createGbufDepth } from './gbufDepth.js';
import { createRenderTargets } from '../pipeline/targets.js';
import { GpuResourceScope } from '../gpuResources.js';

const GBUF_LAYER = 6;                      // BLOOM_LAYER=7 之外的未占用层位
const GBUF_MASK = 1 << GBUF_LAYER;
const MAX_LIGHTS = 64;                    // 灯表容量（百盏低亮度小灯是既定路线，容量随之）
const TILE = 16;                          // 图块边长（像素）
const TILE_CAP = 32;                      // 每 tile 灯上限（clamp）
const MAX_TX = 256, MAX_TY = 144;         // tile 网格容量帽（4K/16 = 240×135）
const MAX_TILES = MAX_TX * MAX_TY;
const TILE_STRIDE = TILE_CAP + 1;
const LIST_CAP = MAX_TILES * TILE_STRIDE;
// 灯半径钳制（?dlr=N，调试/演示用）：culling 收益取决于灯的有效半径——火把 cutoff=145
// 盖满全屏时圆测试不剔；钳到真实照亮半径可即时看到逐像素灯数下降。0 = 不钳
const debugParams = new URLSearchParams(globalThis.location?.search);
const DLR = Number(debugParams.get('dlr')) || 0;
// 功率推导的紧致剔除半径：irr(R) = I/R^decay = ε 处截尾（ε = 不可见辐照度阈值，
// 终值半步量化 0.5/255 ÷ 暗墙 albedo/π ≈ 0.1~0.16 的口径，?deps= 可调）。超出部分的
// 贡献按构造低于可见半步——同时充当剔除半径与视觉窗都安全（窗在 R 处归零）。
// I=0 的空闲灯 R=0 整灯剔除；小灯自动收紧（I=5/decay1.8 → R≈27）。
const CULL_EPS = Number(debugParams.get('deps')) || 0.03;
const RECIP_PI = 0.3183098861837907;      // 1/π（BRDF_Lambert，与 forward 生成码同值）

// G-buffer 槽位（'output' 槽 = 材质自己的输出 → 附件 0，albedo twin 的 colorNode；
// 额外槽为全局节点表达式，在每个材质的片元上下文里求值）
const GBUF_MRT = mrt({
  output,
  normal: vec4(normalView, float(1.0)),
  mat: vec4(materialRoughness, materialMetalness, float(0.0), float(0.0)),
});

/**
 * 材质的 G-buffer twin：统一降为 MeshBasic（无光照），albedo = color×顶点色；
 * roughness 槽语义：标准材质 → 源 roughness；unlit 源 → -1（光照段直通标记）。
 * @param {THREE.Material} src 房间 mesh 的原材质（kit 族材质/克隆/特例）
 */
function makeGBufferTwin(src) {
  const std = src.isMeshStandardNodeMaterial || src.isMeshStandardMaterial;
  const m = new MeshBasicNodeMaterial({
    vertexColors: !!src.vertexColors,
    side: src.side,
    fog: false,
    transparent: false,
  });
  m.flatShading = std ? src.flatShading !== false : true;   // 法线槽走片元导数（flat 族观感同源）
  m.color.copy(src.color);
  m.roughness = std ? (Number.isFinite(src.roughness) ? src.roughness : 1) : -1;
  m.metalness = std && Number.isFinite(src.metalness) ? src.metalness : 0;
  return m;
}

/**
 * 全屏光照 pass：读 G-buffer + 深度重建视空间片元，逐灯累计（单次散射 GGX，
 * 多次散射 LUT 补偿暂缺——parity A/B 定差距）→ 线性 HDR 场景色。
 * u：uniform 包（单参数传入，Fn 参数上限约束）；debug 0=正常 1=albedo 2=normal 3=mat。
 */
const dlLighting = Fn(([u]) => {
  const gAlb = texture(u.tGAlbedo, passUV);
  const gNrm = texture(u.tGNormal, passUV);
  const gMat = texture(u.tGMat, passUV);

  const outgoing = vec3(0.0).toVar();

  // 深度 → 视空间片元（projInv × NDC；与 march 同 WebGPU z∈[0,1] 约定）；光照与 fog 共用
  const depth = texture(u.tDepth, passUV).x;
  const ndc = vec4(uv().mul(2.0).sub(1.0), depth, 1.0);
  const vposH = u.camProjInv.mul(ndc);
  const vpos = vposH.xyz.div(vposH.w);
  If(gMat.r.greaterThanEqual(0.0), () => {
    const albedo = gAlb.rgb;
    const rough = clamp(gMat.r, 0.05, 1.0);
    const metal = gMat.g;
    const N = normalize(gNrm.rgb);

    const V = normalize(vpos.negate());
    const NdotV = clamp(dot(N, V), 1e-4, 1.0);

    const a = rough.mul(rough);
    const a2 = a.mul(a);
    const oneMinusA2 = oneMinus(a2);
    const diffuseColor = albedo.mul(oneMinus(metal));
    const F0 = mix(vec3(0.04), albedo, metal);

    const directDiffuse = vec3(0.0).toVar();
    const directSpecular = vec3(0.0).toVar();

    // ---- 点光走 tile 灯表（compute 剔除建表，见 cullNode）：每像素只遍历本 tile 的
    // 灯列表。着色为本件自有 Torrance-Sparrow 族 D_GGX·V_SmithCorrelated·F_Schlick ----
    const px = screenCoordinate.xy.div(float(TILE)).floor();
    const baseIndex = uint(px.y.mul(u.tilesX).add(px.x)).mul(uint(TILE_STRIDE));
    const listCount = u.listRO.element(baseIndex).toVar();
    Loop(TILE_CAP, ({ i }) => {
      If(uint(i).greaterThanEqual(listCount), () => { Break(); });
      const li = u.listRO.element(baseIndex.add(uint(1)).add(uint(i))).toVar();
      const t0 = textureLoad(u.tLight, ivec2(0, int(li)));
      const t1 = textureLoad(u.tLight, ivec2(1, int(li)));
      const lv = t0.xyz.sub(vpos);
      const dist = max(length(lv), 1e-4);
      const L = lv.div(dist);
      // 距离衰减（LightUtils.getDistanceAttenuation 同式：1/max(d^decay,0.01) × 窗函数）；
      // 窗函数无分支化：CPU 侧把 distance=0（不截止）预写为大半径
      const base = max(pow(dist, max(t1.w, 1e-3)), 0.01);
      const q = clamp(dist.div(t0.w), 0.0, 1.0);
      const w = oneMinus(pow(q, 4.0));
      const irrad = t1.xyz.mul(base.reciprocal().mul(w).mul(w));
      const NdotL = clamp(dot(N, L), 0.0, 1.0);
      If(NdotL.greaterThan(0.0), () => {
        directDiffuse.addAssign(irrad.mul(NdotL));
        const H = normalize(L.add(V));
        const NdotH = clamp(dot(N, H), 0.0, 1.0);
        const VdotH = clamp(dot(V, H), 0.0, 1.0);
        const dDen = pow(NdotH.mul(NdotH).mul(oneMinusA2).add(1.0), 2.0);
        const D = a2.div(dDen.mul(3.141592653589793)).max(0.0);
        const Vis = float(0.5).div(
          NdotL.mul(sqrt(NdotV.mul(NdotV).mul(oneMinusA2).add(a2)))
            .add(NdotV.mul(sqrt(NdotL.mul(NdotL).mul(oneMinusA2).add(a2)))),
        ).max(0.0);
        const F = F0.add(oneMinus(F0).mul(pow(oneMinus(VdotH), 5.0)));
        directSpecular.addAssign(irrad.mul(NdotL).mul(D).mul(Vis).mul(F));
      });
    });

    // ---- 月光平行光（含 shadow map 硬件比较；march 同式含越界掩码与 y 翻转）----
    const mNdotL = clamp(dot(N, u.moonDir), 0.0, 1.0);
    If(mNdotL.greaterThan(0.0), () => {
      const shadow = float(1.0).toVar();
      If(u.shadowOn.greaterThan(0.5), () => {
        const wpos = u.camWorld.mul(vec4(vpos, 1.0));
        const sp = u.shadowMatrix.mul(wpos);
        const spz = sp.xyz.div(sp.w);
        const inb = smoothstep(0.001, 0.01, spz.x).mul(oneMinus(smoothstep(0.99, 0.999, spz.x)))
          .mul(smoothstep(0.001, 0.01, spz.y)).mul(oneMinus(smoothstep(0.99, 0.999, spz.y)))
          .mul(smoothstep(0.0, 0.01, spz.z)).mul(oneMinus(smoothstep(0.99, 0.999, spz.z)));
        const s = texture(u.tShadow, vec2(spz.x, oneMinus(spz.y))).compare(spz.z.add(u.shadowBias));
        shadow.assign(s.mul(inb));
      });
      const mIr = u.moonColor.mul(mNdotL).mul(shadow);
      directDiffuse.addAssign(mIr);
      const H = normalize(u.moonDir.add(V));
      const NdotH = clamp(dot(N, H), 0.0, 1.0);
      const VdotH = clamp(dot(V, H), 0.0, 1.0);
      const dDen = pow(NdotH.mul(NdotH).mul(oneMinusA2).add(1.0), 2.0);
      const D = a2.div(dDen.mul(3.141592653589793)).max(0.0);
      const Vis = float(0.5).div(
        mNdotL.mul(sqrt(NdotV.mul(NdotV).mul(oneMinusA2).add(a2)))
          .add(NdotV.mul(sqrt(mNdotL.mul(mNdotL).mul(oneMinusA2).add(a2)))),
      ).max(0.0);
      const F = F0.add(oneMinus(F0).mul(pow(oneMinus(VdotH), 5.0)));
      directSpecular.addAssign(u.moonColor.mul(mNdotL).mul(shadow).mul(D).mul(Vis).mul(F));
    });

    // ---- 副平行光（无阴影）----
    const d1NdotL = clamp(dot(N, u.dir1), 0.0, 1.0);
    If(d1NdotL.greaterThan(0.0), () => {
      directDiffuse.addAssign(u.dir1Color.mul(d1NdotL));
    });

    // ---- 半球环境（HemisphereLightNode 同式：mix(ground, sky, N_world·up×0.5+0.5)）----
    const Nw = normalize(u.camWorld.mul(vec4(N, 0.0)).xyz);
    const hemiW = clamp(dot(Nw, u.hemiUp), -1.0, 1.0).mul(0.5).add(0.5);
    const hemiIrr = mix(u.hemiGround, u.hemiSky, hemiW);

    outgoing.assign(
      diffuseColor.mul(RECIP_PI).mul(directDiffuse.add(hemiIrr)).add(directSpecular),
    );
  }).Else(() => {
    outgoing.assign(gAlb.rgb);   // unlit 直通
  });

  // ---- 线性 fog（FogNode 同式：smoothstep(near, far, -viewZ)；three 用视向 Z 非径向距离）----
  const fogF = smoothstep(u.fogNear, u.fogFar, vpos.z.negate());
  outgoing.assign(mix(outgoing, u.fogColor, fogF));

  // debug 直通
  If(u.debug.equal(1.0), () => { outgoing.assign(gAlb.rgb); });
  If(u.debug.equal(2.0), () => { outgoing.assign(abs(gNrm.rgb)); });
  If(u.debug.equal(3.0), () => { outgoing.assign(vec3(gMat.r, gMat.g, 0.0)); });

  return vec4(outgoing, 1.0);
});

/**
 * 建 deferred 着色控制器（BattleStage ?deferred=1 时注入月光 composer 的 scenePass）。
 * @param {object} options
 *   scene: THREE.Scene（战斗世界场景；灯表/层位从这里收集）
 *   roomGroup: THREE.Group 房间 PCG 子树（twin 替换与 GBUF 层只作用于它）
 *   moonlight: THREE.DirectionalLight（唯一投影平行光）
 * @returns { renderScenePass(frame, scene, camera, targetRT), resize(w,h), dispose() }
 */
export function createDeferredShading({ scene, roomGroup, moonlight }) {
  const gpu = new GpuResourceScope('deferred');
  const targets = createRenderTargets('deferred', gpu);
  const gbufferRT = targets.add('gbuffer', { depth: 'sampled', channels: ['output', 'normal', 'mat'] });

  // 灯表（DataTexture 上传：TSL uniform 数组不可用；NEAREST 逐纹素取值）。
  // 每灯两个纹素，分别保存视空间位置和半径、线性光色和衰减指数。
  const lightData = new Float32Array(2 * 4 * MAX_LIGHTS);
  const lightTex = gpu.own(new THREE.DataTexture(lightData, 2, MAX_LIGHTS, THREE.RGBAFormat, THREE.FloatType));
  lightTex.magFilter = THREE.NearestFilter;
  lightTex.minFilter = THREE.NearestFilter;

  // 首帧有的房间要到 G-buffer 绘制期间才创建阴影。即使在无影配置下编译，
  // 比较采样器的占位也必须是深度纹理，不能把普通颜色图换成 ShadowDepthTexture。
  const noShadow = gpu.own(new THREE.DepthTexture(1, 1));
  noShadow.compareFunction = THREE.LessEqualCompare;
  noShadow.needsUpdate = true;
  const u = {
    tGAlbedo: texture(gbufferRT.textures[0]),
    tGNormal: texture(gbufferRT.textures[1]),
    tGMat: texture(gbufferRT.textures[2]),
    tDepth: texture(gbufferRT.depthTexture),
    tLight: texture(lightTex),
    tShadow: texture(noShadow),
    lightCount: uniform(0.0),
    camProjInv: uniform(new THREE.Matrix4()),
    camWorld: uniform(new THREE.Matrix4()),
    moonDir: uniform(new THREE.Vector3(0, 1, 0)),
    moonColor: uniform(new THREE.Vector3()),
    dir1: uniform(new THREE.Vector3(0, 1, 0)),
    dir1Color: uniform(new THREE.Vector3()),
    hemiSky: uniform(new THREE.Vector3()),
    hemiGround: uniform(new THREE.Vector3()),
    hemiUp: uniform(new THREE.Vector3(0, 1, 0)),
    fogColor: uniform(new THREE.Vector3(0x06 / 255, 0x0a / 255, 0x14 / 255)),
    fogNear: uniform(165.0),
    fogFar: uniform(310.0),
    shadowMatrix: uniform(new THREE.Matrix4()),
    shadowBias: uniform(0.002),
    shadowOn: uniform(0.0),
    debug: uniform(0.0),
    // tile 网格（compute 剔除 <-> 光照查表共用）
    tilesX: uniform(1.0), tilesY: uniform(1.0),
    viewW: uniform(2.0), viewH: uniform(2.0),
    camNear: uniform(0.1), camFar: uniform(2000.0),
    listRO: null,   // 创建后回填（storage 只读节点）
  };
  const lightScene = makeFullScreenPass(dlLighting(u));

  // 每个图块独占一个固定段，首项写数量，其余写灯号。此前已按最坏情况分配，
  // 无须全局原子分配器、清零 pass、第二遍逐灯判断或跨 pass 的深度范围表。
  const listAttr = gpu.own(new StorageBufferAttribute(new Uint32Array(LIST_CAP), 1));
  const list = storage(listAttr, 'uint', LIST_CAP);
  u.listRO = storage(listAttr, 'uint', LIST_CAP).toReadOnly();

  const cullNode = gpu.own(Fn(() => {
    const total = u.tilesX.mul(u.tilesY);
    If(float(instanceIndex).lessThan(total), () => {
      const offset = instanceIndex.mul(uint(TILE_STRIDE)).toVar();
      const x = float(instanceIndex).mod(u.tilesX).mul(TILE).toVar();
      const y = float(instanceIndex).div(u.tilesX).floor().mul(TILE).toVar();
      const zmin = float(1.0).toVar();
      const zmax = float(0.0).toVar();
      // textureLoad 取整数像素。末行、末列不满 16 时重复边缘，避免越界值污染范围。
      Loop(TILE, ({ i: yy }) => {
        Loop(TILE, ({ i: xx }) => {
          const px = min(x.add(float(xx)), u.viewW.sub(1));
          const py = min(y.add(float(yy)), u.viewH.sub(1));
          const d = textureLoad(gbufferRT.depthTexture, ivec2(px, py)).x.toVar();
          zmin.assign(min(zmin, d));
          zmax.assign(max(zmax, d));
        });
      });

      // 屏幕坐标从左上开始，NDC 的 Y 朝上。四个法向都朝图块内部。
      const x0 = x.mul(2).div(u.viewW).sub(1);
      const x1 = x.add(TILE).mul(2).div(u.viewW).sub(1);
      const y0 = oneMinus(y.mul(2).div(u.viewH));
      const y1 = oneMinus(y.add(TILE).mul(2).div(u.viewH));
      const ray = (xx, yy) => u.camProjInv.mul(vec4(xx, yy, 1, 1)).xyz;
      const tl = ray(x0, y0), tr = ray(x1, y0), bl = ray(x0, y1), br = ray(x1, y1);
      const left = normalize(cross(bl, tl)).toVar(), right = normalize(cross(tr, br)).toVar();
      const top = normalize(cross(tl, tr)).toVar(), bottom = normalize(cross(br, bl)).toVar();
      // 投影深度还原的是 -viewZ。灯球在侧面内侧时，即使不接触该面也必须保留。
      const distance = z => u.camNear.mul(u.camFar).div(u.camFar.sub(z.mul(u.camFar.sub(u.camNear))));
      const near = distance(zmin).toVar(), far = distance(zmax).toVar();
      const count = uint(0).toVar();
      Loop(MAX_LIGHTS, ({ i }) => {
        If(float(i).greaterThanEqual(u.lightCount).or(count.greaterThanEqual(uint(TILE_CAP))), () => { Break(); });
        const light = textureLoad(lightTex, ivec2(0, i)).toVar();
        const p = light.xyz, radius = light.w, z = p.z.negate();
        const inside = n => dot(p, n).greaterThanEqual(radius.negate());
        If(radius.greaterThan(0).and(inside(left)).and(inside(right)).and(inside(top)).and(inside(bottom))
          .and(z.add(radius).greaterThanEqual(near)).and(z.sub(radius).lessThanEqual(far)), () => {
          count.addAssign(uint(1));
          list.element(offset.add(count)).assign(uint(i));
        });
      });
      list.element(offset).assign(count);
    });
  })().compute(MAX_TILES, [64]));

  // ---- 安装：房间子树 twin 替换 + GBUF 层；灯与阴影相机挂 GBUF 位（两 pass 灯集恒定，
  // 防管线 churn；阴影相机须看见 GBUF-only 的房间 mesh）----
  const swaps = [];
  const twinCache = new Map();
  roomGroup.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    if (o.material.transparent) return;             // 玻璃类留 forward 原材质
    let twin = twinCache.get(o.material);
    if (!twin) { twin = gpu.own(makeGBufferTwin(o.material)); twinCache.set(o.material, twin); }
    swaps.push({ mesh: o, orig: o.material, mask: o.layers.mask });
    o.material = twin;
    o.layers.set(GBUF_LAYER);
  });
  const enabled = [];
  function enableGBuffer(layers) {
    if (layers.isEnabled(GBUF_LAYER)) return;
    enabled.push(layers);
    layers.enable(GBUF_LAYER);
  }
  scene.traverse((o) => { if (o.isLight) enableGBuffer(o.layers); });
  enableGBuffer(moonlight.shadow.camera.layers);

  // ---- CPU 灯表/全局灯采样（每帧；视空间量在此预乘）----
  const _v = new THREE.Vector3();
  const _target = new THREE.Vector3();
  const _view = new THREE.Matrix4();
  function updateLights(camera, shadows) {
    camera.updateMatrixWorld();
    _view.copy(camera.matrixWorld).invert();
    u.camProjInv.value.copy(camera.projectionMatrixInverse);
    u.camWorld.value.copy(camera.matrixWorld);

    let count = 0;
    let dir1Set = false;
    u.dir1Color.value.setScalar(0);
    u.hemiSky.value.setScalar(0);
    u.hemiGround.value.setScalar(0);
    scene.traverseVisible((o) => {
      if (!o.isLight) return;
      if (o.isPointLight && o.intensity > 0 && count < MAX_LIGHTS) {
        o.getWorldPosition(_v).applyMatrix4(_view);
        const i4 = count * 8;
        lightData[i4] = _v.x; lightData[i4 + 1] = _v.y; lightData[i4 + 2] = _v.z;
        const rawCut = o.distance > 0 ? o.distance : 1e6;
        // 紧致半径：R = (I/ε)^(1/decay)，I 取 color×intensity 的最大通道；
        // 与手写窗取 min（物理尾短于窗 = 白赚，长于窗 = 窗说了算），dlr 手动钳最后套
        const lum = Math.max(o.color.r, o.color.g, o.color.b) * o.intensity;
        const decay = Math.max(o.decay, 0.5);
        const rTight = lum > 0 ? Math.pow(lum / CULL_EPS, 1 / decay) : 0;
        lightData[i4 + 3] = Math.min(rawCut, rTight, DLR > 0 ? DLR : 1e6);
        lightData[i4 + 4] = o.color.r * o.intensity;
        lightData[i4 + 5] = o.color.g * o.intensity;
        lightData[i4 + 6] = o.color.b * o.intensity;
        lightData[i4 + 7] = o.decay;
        count += 1;
      } else if (o.isDirectionalLight && o !== moonlight) {
        o.getWorldPosition(_v);
        _v.sub(o.target.getWorldPosition(_target)).transformDirection(_view);
        if (!dir1Set) {
          u.dir1.value.copy(_v);
          u.dir1Color.value.set(o.color.r * o.intensity, o.color.g * o.intensity, o.color.b * o.intensity);
          dir1Set = true;
        }
      } else if (o.isHemisphereLight) {
        u.hemiSky.value.set(o.color.r * o.intensity, o.color.g * o.intensity, o.color.b * o.intensity);
        u.hemiGround.value.set(o.groundColor.r * o.intensity, o.groundColor.g * o.intensity, o.groundColor.b * o.intensity);
        u.hemiUp.value.copy(o.position).normalize();
      }
    });
    u.lightCount.value = count;
    lightTex.needsUpdate = true;

    // 月光（视空间方向 + shadow）
    moonlight.getWorldPosition(_v);
    _v.sub(moonlight.target.getWorldPosition(_target)).transformDirection(_view);
    u.moonDir.value.copy(_v);
    u.moonColor.value.set(
      moonlight.color.r * moonlight.intensity,
      moonlight.color.g * moonlight.intensity,
      moonlight.color.b * moonlight.intensity,
    );
    const sd = shadows && moonlight.castShadow && moonlight.shadow.map?.depthTexture;
    u.shadowOn.value = sd ? 1 : 0;
    u.tShadow.value = sd || noShadow;
    if (sd) {
      u.shadowMatrix.value.copy(moonlight.shadow.matrix);
      u.shadowBias.value = moonlight.shadow.bias ?? 0;   // 材质侧阴影用灯自己的 bias（非 march 的 0.002）
      if (sd.compareFunction === null) sd.compareFunction = THREE.LessEqualCompare;
    }

    u.camNear.value = camera.near;
    u.camFar.value = camera.far;

    // fog（线性 Fog；场景无雾时保持远置缺省 = 不生效）
    const fog = scene.fog;
    if (fog && fog.isFog) {
      u.fogColor.value.set(fog.color.r, fog.color.g, fog.color.b);
      u.fogNear.value = fog.near;
      u.fogFar.value = fog.far;
    }
  }

  let freezeLights = false;   // 调试口：冻结 updateLights，页面内拨 uniform 做 A/B

  function renderScenePass(frame, scene, camera, targetRT) {
    frame.draw('deferred.gbuffer', gbufferRT, scene, camera, { mrt: GBUF_MRT, layerMask: GBUF_MASK });
    if (!freezeLights) updateLights(camera, frame.shadowsEnabled);
    frame.compute('deferred.cull', cullNode, [gbufferRT]);
    u.tGAlbedo.value = gbufferRT.textures[0];
    u.tGNormal.value = gbufferRT.textures[1];
    u.tGMat.value = gbufferRT.textures[2];
    u.tDepth.value = gbufferRT.depthTexture;
    frame.fullscreen('deferred.light', targetRT, lightScene, { reads: [gbufferRT] });
    frame.draw('deferred.forward', targetRT, scene, camera, { layerMask: 1, load: 'load', reads: [gbufferRT] });
  }

  function resize(w, h) {
    // 固定灯表最多覆盖 256×144 个图块。超过容量时等比缩放整条世界链，
    // 防止光照按全尺寸索引，而计算只填充前一部分图块。
    const scale = Math.min(1, MAX_TX * TILE / w, MAX_TY * TILE / h);
    targets.resize(w * scale, h * scale);
    const { width, height } = gbufferRT;
    u.viewW.value = width;
    u.viewH.value = height;
    u.tilesX.value = Math.ceil(width / TILE);
    u.tilesY.value = Math.ceil(height / TILE);
    cullNode.count = u.tilesX.value * u.tilesY.value;
    return { width, height };
  }

  function dispose() {
    for (const { mesh, orig, mask } of swaps) { mesh.material = orig; mesh.layers.mask = mask; }
    for (const layers of enabled) layers.disable(GBUF_LAYER);
    gpu.dispose();
    disposeFullScreenPass(lightScene);
  }

  return {
    renderScenePass, resize, dispose,
    depthTest: createGbufDepth(u),
    describe: targets.describe,
    depthTarget: gbufferRT,
    depthMask: GBUF_MASK,
    set freeze(v) { freezeLights = !!v; },   // 调试：冻结灯采样，供页面内 A/B 拨 uniform
    _uniforms: u,                 // 调试口（页面内推 debug=1/2/3 看 G-buffer 槽位）
  };
}
