// 月光体积光 composer：真 ray marching（非贴面片）+ temporal 累积——TSL 版。
//   pass 1：世界场景渲进带深度纹理的 RT（同时触发 three 渲染 shadow map）；
//   pass 2（march + EMA）：全屏 quad 重建每像素视线，向场景深度行进 N 步，逐步把采样点
//           变换进月光 shadow 空间做硬件比较采样，累计"在光中"的散射量；
//           每帧 jitter 相位轮转（frame seed % 30），光量写入**历史 RT（ping-pong）**：
//           ema = mix(history, current, 1/30)——30 帧收敛，jitter 条纹被时间域抹平；
//   pass 3（composite）：屏幕 = 场景色 + EMA 光量（只 EMA 光项，不 EMA 场景色——
//           全场 EMA 会让火焰闪烁/单位呼吸/卡牌动画全部拖影）。
// 效果：光柱被窗洞/柱列真实切碎（柱影在空气中拉出资讯量）。
//
// RenderPipeline 为战斗和房间创建世界链。尺寸变化会使历史失效，
//   成功画完整帧后才交换读写目标并推进抖动相位。
//
// WebGPU 约束：
//   · **NDC 深度不翻倍**：WebGPU 坐标系投影矩阵把 z 映到 [0,1]（renderer 会给相机换坐标系），
//     重建 NDC 时 depth 直接喂；
//   · 硬件阴影比较 = texture(depthTex, uv).compare(z)（TSL 内建），纹理的
//     compareFunction 由 shadow 系统备好；越界仍按"完全阴影"处理（乘掩码不累积）；
//   · 终段只出线性 HDR，tone map + sRGB 统一由渲染器输出 blit 施加
//     （flavor A，passes.js 头注「输出变换铁律」——本 composer 不碰 renderer.toneMapping）；
//   · bloom/终段与 uiComposer 共享 post/ 一份实现（唯一事实源）。
import * as THREE from 'three';
import {
  Fn, If, Loop, uniform, texture, uv, screenCoordinate,
  vec2, vec3, vec4, float, mix, max, min, length, exp, fract, dot, step, oneMinus,
} from 'three/tsl';
import {
  tslFinalWorld, passUV,
  makeFullScreenPass, disposeFullScreenPass,
} from '../post/passes.js';
import { uSceneGrade } from '../fx/sceneMood.js';
import { createBloomChain } from '../post/bloomChain.js';
import { createBloomDepthMaterials } from '../fx/bloomOffset.js';
import { createRenderTargets } from '../pipeline/targets.js';
import { releaseGpuResource } from '../gpuResources.js';
import { createRoomRenderContexts } from '../threeR185.js';

const EMA_ALPHA = 1 / 30; // temporal EMA 新帧权重（≈1s 收敛 @30fps）
const STEPS = 26;

export const MOON_QUALITY_PRESETS = Object.freeze({
  high: { scale: 1, steps: STEPS },
  mid: { scale: 0.5, steps: STEPS },
  low: { scale: 0.375, steps: STEPS },
});

/** 月光链质量档（?moonq=high|mid|half|low，缺省 high）——iGPU 救命档。
 *  march 每像素 = STEPS 步 × LinearFilter 深度比较采样（自带 4-tap 软化）≈ 百次
 *  深度纹理采样/像素，在共享内存 iGPU（~34GB/s）上是带宽怪兽。mid = 0.5 分辨率
 *  （带宽 ÷4）；low = 0.375（÷7）。**步数不砍**：12 步会让光柱能量腰斩——窗棂
 *  切碎的窄光带宽小于 2×步长，稀疏采样点跨过光带 = 欠采样丢能量（结构级劣化
 *  非柔和度）；分辨率与步数无关，只降分辨率无此风险
 *  （EMA 本就在抹噪）。菜单「渲染性能」三档同源（settings → StageManager →
 *  舞台建 composer 时取），URL 档优先（排障口径）。 */
export function moonQualityFromUrl() {
  let q = null;
  if (typeof location !== 'undefined') q = new URLSearchParams(location.search).get('moonq');
  if (q === 'mid' || q === 'half') return { ...MOON_QUALITY_PRESETS.mid };
  if (q === 'low') return { ...MOON_QUALITY_PRESETS.low };
  return { ...MOON_QUALITY_PRESETS.high };
}

const vmHash12 = Fn(([p]) => {
  const p3 = fract(vec3(p.xyx).mul(0.1031));
  p3.addAssign(dot(p3, p3.yzx.add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
});

// march + EMA：输出线性光量（不写屏幕，写历史 RT）
// 体积区域 = 房间 AABB 外扩少许：view ray 先与盒求交，t start/t end
// clamp 在 [tEnter, tExit]——盒外像素（天空盒/远景）零光量直出，天空渲染不被污染；
// tfar 不按 nearZ/固定值硬截（相机拉远时硬截会让全场偏暗）。
const vmMarch = Fn(([u, steps]) => {
  const depth = texture(u.tDepth, passUV).x; // RT 纹理读 → passUV（V 翻转，passes.js 头注）
  // 重建世界空间视线端点（WebGPU 坐标系：NDC z ∈ [0,1]，depth 直喂——勿乘 2 减 1；
  // NDC 重建用 uv() 本体——它跟随片元 NDC 朝向，与后端无关）
  const ndc = vec4(uv().mul(2.0).sub(1.0), depth, 1.0);
  const vpos = u.camProjInv.mul(ndc);
  const wpos = u.camWorld.mul(vpos.div(vpos.w)).xyz;
  const ray = wpos.sub(u.camPos);
  const sceneDist = length(ray);
  const rd = ray.div(sceneDist);
  // 视线 × 房间体积盒：盒外像素（天空盒/远景）零光量，天空正常渲染
  const invD = vec3(1.0).div(rd);
  const tA = u.boxMin.sub(u.camPos).mul(invD);
  const tB = u.boxMax.sub(u.camPos).mul(invD);
  const tSm = min(tA, tB);
  const tBg = max(tA, tB);
  const tEnter = max(max(tSm.x, tSm.y), max(tSm.z, 0.0));
  const tExit = min(min(tBg.x, tBg.y), tBg.z);
  const current = vec3(0.0).toVar();
  const trans = float(1.0).toVar(); // 透射率：盒内空气对视线方向的吸收（天空也要乘）
  If(tExit.greaterThan(tEnter), () => {
    const t0 = tEnter;
    const maxT = min(min(sceneDist, tExit), u.maxDist);
    If(maxT.greaterThan(t0), () => {
      const stepLen = maxT.sub(t0).div(float(STEPS));
      const jitter = fract(vmHash12(screenCoordinate.xy).add(u.frame.mul(u.framePct)));
      const acc = float(0.0).toVar();
      Loop(steps, ({ i }) => {
        const t = t0.add(float(i).add(jitter).mul(stepLen));
        const p = u.camPos.add(rd.mul(t));
        const sp = u.shadowMatrix.mul(vec4(p, 1.0));
        const spz = sp.xyz.div(sp.w);
        // 飞出 shadow 覆盖范围一律按"完全阴影"处理（不累积）——sp.z 还要卡下界：
        // 负 z（比 shadow 相机近面更近）拿去比较会恒亮。
        // 越界用乘掩码表达（无分支等价：越界贡献 = 0）
        const inb = step(0.001, spz.x).mul(step(spz.x, 0.999))
          .mul(step(0.001, spz.y)).mul(step(spz.y, 0.999))
          .mul(step(0.0, spz.z)).mul(step(spz.z, 1.0));
        // 硬件阴影比较（与 three PCF getShadow 同约定：比较值 = shadowCoord.z + bias；
        // **y 坐标要 oneMinus**——shadowMatrix 的 [0,1] 映射两后端同构，但 WebGPU 帧缓冲
        // 原点左上，官方 ShadowNode 同样以 oneMinus 翻转（"follow webgpu standards"）。
        // LinearFilter 的深度贴图采样自带 4-tap 软化）
        acc.addAssign(texture(u.tShadow, vec2(spz.x, oneMinus(spz.y))).compare(spz.z.add(u.shadowBias)).mul(inb));
      });
      current.assign(u.lightColor.mul(acc).mul(u.density).mul(stepLen));
      trans.assign(exp(u.density.negate().mul(maxT.sub(t0)))); // 单次散射近似
    });
  });
  // temporal EMA：mix(历史, 当前帧, 1/30)——jitter 噪声在时间域收敛成稳定柔光
  // alpha 通道同步 EMA 透射率（与光量同节拍收敛）
  const history = texture(u.tHistory, passUV);
  return vec4(
    mix(history.rgb, current, u.emaAlpha),
    mix(history.a, trans, u.emaAlpha));
});

// composite：场景色 + EMA 光量 + 配方 tint → **线性、未映射**的合成色（写进 rtColor）。
// 色调映射/曝光/sRGB 全部移到终段——bloom 必须在线性、映射之前的色上做
// （映射后再提亮会连同高光压缩一起被放大，光晕会发灰发脏）。
const vmComposite = Fn(([tDiffuse, tLight, uTint]) => {
  const sceneCol = texture(tDiffuse, passUV).rgb;
  const light = texture(tLight, passUV).rgb;
  return vec4(sceneCol.add(light).mul(uTint), 1.0);
});

/**
 * 建体积月光 composer。
 * @param {object} options
 *   light: THREE.DirectionalLight（castShadow，唯一体积光源）
 *   box: { min:[x,y,z], max:[x,y,z] } 房间体积盒（比房间内稍大；view ray 与之求交框定
 *        march 区间，盒外像素零光量——天空盒/远景正常渲染）
 *   maxDist/density/lightBoost: 参数（density 单位：每世界单位散射量；maxDist 仅安全后闸）
 * @returns { render(frame, scene, camera), resize(w, h), dispose() }
 */
export function createVolumetricMoonlight({
  light,
  bloomTargets,
  box = { min: [-95, -35, -92], max: [148, 95, 112] }, // 缺省 = 房型房间外扩（walls.js 常量 + 边距）
  maxDist = 800,   // 安全后闸：盒交才是体积边界（固定值硬截会在相机拉远时偏暗）
  density = 0.01,   // 光束要 prominent（过低只剩"空气感"）
  lightBoost = 0.9,
  tint = null,       // 配方场景调色 [r,g,b]（composeRoom grading.tint 下发；缺省白）
  march = null,      // { scale, steps }（缺省 ?moonq= 档，moonQualityFromUrl）
  scenePass = null,  // 实验路径（?deferred=1）：接管 pass 1（G-buffer+光照+forward 余量），
                     // 并以 scenePass.depthTarget 供 march（延迟链的场景深度在 G-buffer RT）
} = {}) {
  const q = march ?? moonQualityFromUrl();
  let marchScale = Math.min(1, Math.max(0.25, +q.scale || 1));   // march/EMA 链分辨率系数
  let marchSteps = Math.max(4, Math.min(64, Math.round(+q.steps || STEPS)));
  const targets = createRenderTargets('room');
  const rt = targets.add('color', { depth: scenePass ? 'test' : 'sampled' });
  const depthTarget = scenePass?.depthTarget ?? rt;
  // 偏移通道用独立深度做预填，不采样，也不与场景共享附件。
  const depthMaterials = createBloomDepthMaterials();
  const rtColor = targets.add('lit');
  const scale = () => marchScale;
  let historyRead = targets.add('historyA', { scale });
  let historyWrite = targets.add('historyB', { scale });
  let historyValid = false;
  let phase = 0;

  const blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blackTex.needsUpdate = true;

  const u = {
    tDepth: texture(depthTarget.depthTexture),
    tShadow: texture(blackTex),          // 首帧 shadow map 未生成时兜底（那时走直渲分支）
    tHistory: texture(blackTex),
    camProjInv: uniform(new THREE.Matrix4()),
    camWorld: uniform(new THREE.Matrix4()),
    shadowMatrix: uniform(new THREE.Matrix4()),
    camPos: uniform(new THREE.Vector3()),
    lightColor: uniform(light.color.clone().multiplyScalar(lightBoost)),
    density: uniform(density),
    maxDist: uniform(maxDist),
    frame: uniform(0),
    framePct: uniform(1 / 30), // 30 帧抖动轮转（与 EMA 速率同周期）
    emaAlpha: uniform(EMA_ALPHA),
    boxMin: uniform(new THREE.Vector3(...box.min)),
    boxMax: uniform(new THREE.Vector3(...box.max)),
    shadowBias: uniform(0.002),
  };
  const tDiffuse = texture(rt.texture);
  const tLight = texture(blackTex);
  const uTint = uniform(tint ? new THREE.Color(...tint) : new THREE.Color(1, 1, 1));
  // ---- bloom（给整条渲染管线加 bloom，让彩灯/屏幕真的"发光"）----
  // 链：线性合成 → 半分辨率 bright（软膝阈值）→ H/V 两次分离高斯 → 终段加算直出线性。
  const bloomParams = { threshold: 1.45, knee: 0.35, strength: 0.42, radius: 1.4 };
  const tFinalColor = texture(blackTex);
  const tFinalBloom = texture(blackTex);
  const uBloomStr = uniform(bloomParams.strength);
  const contexts = createRoomRenderContexts();
  const bloom = createBloomChain({
    prefix: 'room', input: rtColor, pool: bloomTargets, ...bloomParams,
    contexts, depthMaterials, scenePass,
  });
  let marchScene = makeFullScreenPass(vmMarch(u, marchSteps));
  const compositeScene = makeFullScreenPass(vmComposite(tDiffuse, tLight, uTint));
  const finalScene = makeFullScreenPass(tslFinalWorld(tFinalColor, tFinalBloom, uBloomStr, uSceneGrade));
  let lastW = 2, lastH = 2;   // setQuality 重缩放用

  function resize(w, h) {
    lastW = Math.max(1, w);
    lastH = Math.max(1, h);
    const size = scenePass?.resize(lastW, lastH);
    const rw = size?.width ?? lastW, rh = size?.height ?? lastH;
    if (targets.resize(rw, rh)) historyValid = false;
    bloom.resize();
  }

  function commitHistory() {
    const tmp = historyRead;
    historyRead = historyWrite;
    historyWrite = tmp;
    historyValid = true;
    phase = u.frame.value;
  }

  function renderRoom(frame, scene, camera) {
    if (scenePass) scenePass.renderScenePass(frame, scene, camera, rt);
    else frame.draw('room.color', rt, scene, camera);
    if (!frame.shadowsEnabled || !light.castShadow || !light.shadow.map?.depthTexture) {
      // 延迟房间的墙体只在 G-buffer 层。无阴影时保留光照结果，跳过体积光。
      historyValid = false;
      tLight.value = blackTex;
      frame.fullscreen('room.light', rtColor, compositeScene, { reads: [rt] });
      return;
    }
    camera.updateMatrixWorld();
    u.camProjInv.value.copy(camera.projectionMatrixInverse);
    u.camWorld.value.copy(camera.matrixWorld);
    u.camPos.value.setFromMatrixPosition(camera.matrixWorld);
    u.shadowMatrix.value.copy(light.shadow.matrix);
    u.frame.value = (phase + 1) % 30;
    const shadowDepth = light.shadow.map.depthTexture;
    // 硬件比较采样需要比较函数（WebGPU comparison sampler；three 阴影系统若已设则不动）
    if (shadowDepth.compareFunction === null) shadowDepth.compareFunction = THREE.LessEqualCompare;
    u.tShadow.value = shadowDepth; // 深度在 depthTexture（color 纹理是未用的垃圾）
    u.emaAlpha.value = historyValid ? EMA_ALPHA : 1;

    // 时域历史仅在整帧成功后交换。第一次与 resize 后用黑图，避免采样未初始化的附件。
    u.tHistory.value = historyValid ? historyRead.texture : blackTex;
    frame.fullscreen('room.march', historyWrite, marchScene, {
      reads: [depthTarget], history: historyValid ? historyRead : null,
    });
    frame.onCommit(commitHistory);
    tDiffuse.value = rt.texture;
    tLight.value = historyWrite.texture;
    frame.fullscreen('room.light', rtColor, compositeScene, { reads: [rt, historyWrite] });
  }

  function render(frame, scene, camera) {
    // 房间的灯光上下文仅用于场景和辉光偏移，模糊和输出不带场景灯光。
    if (!scenePass && (!frame.shadowsEnabled || !light.castShadow)) {
      historyValid = false;
      frame.draw('room.direct', null, scene, camera);
      return;
    }
    frame.inRoom(contexts, () => renderRoom(frame, scene, camera));
    bloom.render(frame, scene, camera, result => {
      tFinalColor.value = rtColor.texture;
      tFinalBloom.value = result.texture;
      frame.fullscreen('room.composite', null, finalScene, { reads: [rtColor, result] });
    });
  }

  function dispose() {
    contexts.dispose();
    depthMaterials.dispose();
    targets.dispose();
    bloom.dispose();
    releaseGpuResource(blackTex);
    for (const s of [marchScene, compositeScene, finalScene]) disposeFullScreenPass(s);
  }

  /** 实时改 bloom（调试/调参用）：threshold 门槛、knee 软膝、strength 强度、radius 半径。 */
  function setBloom({ threshold, knee, strength, radius } = {}) {
    if (Number.isFinite(threshold)) bloomParams.threshold = threshold;
    if (Number.isFinite(knee)) bloomParams.knee = knee;
    if (Number.isFinite(radius)) bloomParams.radius = radius;
    bloom.setBloom({ threshold, knee, radius }); // 链内自判非法值，undefined 跳过
    if (Number.isFinite(strength)) { bloomParams.strength = strength; uBloomStr.value = strength; }
  }

  /** 实时改 march 质量（低性能自动降档的落点）：scale = march/EMA 链分辨率系数
   *  （0.25~1，改走 resize 重缩放 + 历史重收敛）；steps = 步数（重建 pass，一次性）。 */
  function setQuality({ scale, steps } = {}) {
    let resized = false;
    if (Number.isFinite(scale)) {
      const s = Math.min(1, Math.max(0.25, scale));
      if (s !== marchScale) { marchScale = s; resized = true; }
    }
    if (Number.isFinite(steps)) {
      const n = Math.max(4, Math.min(64, Math.round(steps)));
      if (n !== marchSteps) {
        marchSteps = n;
        historyValid = false;
        disposeFullScreenPass(marchScene);
        marchScene = makeFullScreenPass(vmMarch(u, marchSteps));
      }
    }
    if (resized) resize(lastW, lastH);
  }

  return {
    render, resize, dispose, setBloom, bloomParams, setQuality,
    describe: targets.describe,
    get marchQuality() { return { scale: marchScale, steps: marchSteps }; },
    /** 场景调色（composite 段 uTint，线性域乘算）：运行期推氛围（咏唱场景暖调等）。
     *  纯 uniform 直推——零管线重建；r/g/b 缺省 1（白 = 不调）。 */
    setSceneTint(rgb) { uTint.value.setRGB(rgb[0] ?? 1, rgb[1] ?? 1, rgb[2] ?? 1); },
    _uniforms: u,                    // 调试/调参口（页面内实时改 density 等；.value 直推）
    _compositeUniforms: { tDiffuse, tLight, uTint },
    /** 调试探针口：RT 现场只读暴露（排障用；别在渲染逻辑里消费）。 */
    debugRts: () => ({ rt, rtColor, historyRead, historyWrite }),
  };
}
