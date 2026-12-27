// StageManager：单全屏 canvas 的 three.js 舞台总管。
// 渲染器 = WebGPURenderer（quest_prompts/WEBGPU_MIGRATION.md）。
// 不支持 WebGPU 的设备在加载门提示（App.vue 预检 probeWebGpuAdapter），本层不做回退。
// attach 因此是 async（renderer.init 是异步的）。
// 世界坐标约定：z=0 平面上屏幕高度 ≈ 100 世界单位，y 向上，x 向右。
// 布局一律用世界坐标计算；resize 只改相机视锥，不动任何场景对象。
// 相机选小 FOV PerspectiveCamera + 斜方向俯视：
//   眼高高于场景内全部水平面（地板/柱帽），透视方向全场一致——不出现"地板俯视、
//   柱顶仰视"的矛盾（眼高若夹在场景中部，眼上物露底面、眼下物露顶面，读起来像两个视角）。
//   azimuth 让相机从右侧斜看向场景（纵深/体积感更强）；
//   lookAt 压低给底部手牌栏留构图空间；z=0 平面与正交近似一致（布局/映射不变）。
// 显示假设：游玩分辨率固定 16:9（1920x1080，z=0 世界宽 ≈177.8），不做其它比例适配。

import * as THREE from 'three';
import gsap from 'gsap';
import { WebGPURenderer } from 'three/webgpu';
import { applyToneMapping, DEFAULT_TONE_MODE } from './post/passes.js';
import { tickSceneMood } from './fx/sceneMood.js';
import { RenderPipeline, configureMoonShadows, renderDimensions } from './pipeline/RenderPipeline.js';
export { renderDimensions } from './pipeline/RenderPipeline.js';
import { createParticlePool } from './fx/gpu/particlePool.js';
import { CameraDirector } from './fx/camera.js';
import { createRenderHealth } from './renderHealth.js';
import { estimateTextureBytes } from './threeR185.js';
import { waitForGpuStartup } from './webgpuProbe.js';
import { flushGpuResources, flushGpuResourcesNow } from './gpuResources.js';

import { createBaseCamera, WORLD_HEIGHT } from './baseCamera.js';
export {
  WORLD_HEIGHT, CAMERA_FOV, CAMERA_AZIMUTH, CAMERA_ELEVATION, CAMERA_LOOK_AT, CAMERA_ZOOM,
} from './baseCamera.js';
// UI 相机（牌桌覆盖层专用）：独立 OrthographicCamera 正视角。
// 透视 UI 相机让卡牌/UI 吃透视畸变——z 层不同投影缩放/偏移不同（咏唱槽 z=4 vs
// 手牌 z=20+ 位置错乱、卡牌飞行 z 变化时忽大忽小）；正交下布局坐标↔屏幕线性映射，
// 拾取/拖拽反投影也线性，一类问题全消。
export const UI_CAMERA_LOOK_AT_Y = -10; // 取景中心 y（底部留手牌构图）
export const UI_CAMERA_Z = 500;         // 正交相机位置只决定可见 z 区间，不改投影

export class StageManager {
  /**
   * @param {object} options
   *   worldHeight: number = 100
   *   createRenderer: ({canvas}) => renderer   缺省 WebGPURenderer
   */
  constructor(options = {}) {
    this._worldHeight = options.worldHeight || WORLD_HEIGHT;
    this._createRenderer = options.createRenderer || (({ canvas }) =>
      new WebGPURenderer({ canvas, antialias: true }));
    this._renderer = null;
    this._disposed = false;
    this._deviceLost = null;
    this._tickErrorCount = 0;
    this._sizes = renderDimensions(2, 2, 1);
    this._pipeline = new RenderPipeline(this._sizes);
    this._onRenderFailure = options.onRenderFailure;
    this._health = createRenderHealth({
      sample: () => {
        const r = this._renderer, m = r?.info?.memory;
        const { passes, failedPass, bloomPoolBytes } = this.getPipelineInfo();
        return {
          stage: this._stage?.name, hidden: globalThis.document?.hidden,
          view: this.viewSize, canvas: [r?.domElement?.width, r?.domElement?.height],
          world: this._sizes.world, quality: this.getRenderQuality().scale, uiPost: this.uiPostProcessing,
          calls: r?.info?.render?.calls, computes: r?.info?.compute?.calls,
          targets: m?.renderTargets, bloomPoolBytes, passes, failedPass,
          textureBytes: m?.texturesSize, currentTextureBytes: this.estimateTextureBytes(),
          attributeBytes: m?.attributesSize,
          storageBytes: m?.storageAttributesSize, uniformBuffers: m?.uniformBuffers,
          ...options.diagnosticContext?.(),
        };
      },
      onFailure: report => {
        if (report.kind === 'device') this._deviceLost = { reason: report.reason, message: report.message };
        this.stop();
        // 设备可能已经损坏。离场清理本身出错也要保住最初的报告和 DOM 恢复入口。
        try { this._pipeline.dispose(); }
        catch (err) { console.error('[StageManager] 故障清理失败', err); }
        console.error('[StageManager] 渲染已停止', report.kind, report.reason, report.message);
        this._onRenderFailure?.(report);
      },
    });
    this._camera = createBaseCamera(this._worldHeight);
    // 基准机位快照：世界相机只在这里落位一次，之后由舞台各自动它（战斗受击震荡、
    // 休息房聚焦机器）。任何改过机位的舞台**结束时必须 restoreBaseCamera()**，
    // 否则塔楼/战斗层会带着变形的取景。fov 也在快照里——fx 剧本可以临时压视场角
    // （长焦对抗镜头），收尾必须连同视场角一起还原，不然下一场带着 19° 看世界。
    this._cameraBase = {
      position: this._camera.position.clone(),
      quaternion: this._camera.quaternion.clone(),
      fov: this._camera.fov,
    };
    // UI 专用相机（uiScene pass）：正交正视——卡牌/按钮/图标/资源点的布局坐标
    // 与屏幕线性映射，不吃任何透视畸变（z 只决定前后层，不改投影大小/位置）。
    // 与渲染同理，UI 对象的拾取/拖拽映射也必须走这台相机（Picker 按 space 路由）。
    this._uiCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
    this._uiCamera.position.set(0, UI_CAMERA_LOOK_AT_Y, UI_CAMERA_Z);
    this._uiCamera.lookAt(0, UI_CAMERA_LOOK_AT_Y, 0);
    this._fitUiFrustum(16 / 9); // resize 前的合法缺省（16:9 假定）
    this._raycaster = new THREE.Raycaster();
    this._stage = null;         // 当前场景包装：{ name, scene, onEnter?, onExit? }
    this._maxRenderHeight = Infinity;   // 最大渲染分辨率帽（菜单设置；Infinity = 原生）
    this._running = false;
    this._rafId = null;
    this._progressTimer = null;
    this._viewWidth = 0;
    this._viewHeight = 0;
    this._clock = null;         // start 时创建
    this._tickHandlers = new Set(); // 每帧回调（粒子系统等）：fn(dtSeconds)
    // 相机导演（fx 架构）：命名机位 + flyTo + override 栈，世界相机全局共享一台——
    // 换场时 dispose（清栈 + 还原基准机位），上一舞台的运镜覆写不漏给下一舞台
    this.cameraDirector = new CameraDirector(this);
  }

  /** 注册每帧回调，返回注销函数。 */
  onTick(fn) {
    this._tickHandlers.add(fn);
    return () => this._tickHandlers.delete(fn);
  }

  get camera() { return this._camera; }
  get uiCamera() { return this._uiCamera; }
  get stage() { return this._stage; }
  get worldHeight() { return this._worldHeight; }
  /** z=0 平面的世界宽（16:9 ≈ 177.8）。 */
  get worldWidth() { return this._viewHeight > 0 ? this._worldHeight * (this._viewWidth / this._viewHeight) : 0; }
  get viewSize() { return { width: this._viewWidth, height: this._viewHeight }; }
  get worldRenderSize() { return this._sizes.world; }
  get canvas() { return this._renderer?.domElement; }
  get maxAnisotropy() { return this._renderer.getMaxAnisotropy(); }
  getPipelineInfo() { return this._pipeline.describe(); }
  estimateTextureBytes() { return estimateTextureBytes(this._renderer); }

  // 舞台只取得所需能力。场景不能自行绑定目标、清屏或在 tick 中提交计算。
  createRoomView(scene, room, options) { return this._pipeline.createRoomView(scene, room, options); }
  createParticlePool(options) { return createParticlePool(this._renderer, options); }
  warmTexture(tex) { if (!this.renderFailure) this._renderer?.initTexture?.(tex); }
  async compileScene(scene, camera = this._camera) {
    if (!this.renderFailure) await this._renderer?.compileAsync(scene, camera);
  }

  // 仅换场预载调用一次。在首批绘制之后等提交完成，普通帧不设 GPU 同步点。
  // rAF 回调可能在首次编译和上传结束之前到达，不能拿帧计数代替队列进度。
  whenSubmitted(stage) {
    if (this._stage !== stage || this.renderFailure) return;
    return this._renderer?.backend?.device?.queue?.onSubmittedWorkDone?.();
  }

  get renderFailure() { return this._health.failure; }
  /** 控制台排查画面停滞但没有设备通知的情况。只返回本地数值与短文本的副本。 */
  getRenderDiagnostics() { return this._health.snapshot(); }

  /**
   * 绑定画布并初始化渲染器（async——WebGPURenderer.init 是异步的：拿 adapter/device、
   * 建管线缓存）。
   */
  async attach(canvas) {
    if (this._disposed) return this;
    try {
      this._renderer = this._createRenderer({ canvas });
      await waitForGpuStartup(this._renderer.init(), 'renderer');
      if (!this._renderer) return this;
      const device = this._renderer.backend?.device;
      if (!device) throw new Error('WebGPU 设备初始化失败');
      this._health.observe(device);
    } catch (err) {
      this._health.fail('init', err);
      if (!this._disposed && !this._onRenderFailure) throw err;
      return this;
    }
    // 各条链都只出线性 HDR，tone+sRGB 统一由渲染器输出 blit 施加。
    // 选 Khronos PBR Neutral：保色相，只在接近过曝时压高光（不动既有布光配比）。
    // 纪律：全项目任何人不得临时改 renderer.toneMapping（passes.js 头注铁律）。
    applyToneMapping(this._renderer, DEFAULT_TONE_MODE, 1.0);
    configureMoonShadows(this._renderer);
    return this;
  }


  /**
   * 最大渲染分辨率帽（像素高度；Infinity = 原生）。运行时切换即时重挂
   * （重跑 resize 重建画布背板 / RT 尺寸），返回前保证本帧后续按新尺寸渲染。
   */
  setMaxRenderHeight(px) {
    const v = Number.isFinite(px) ? Math.max(720, Math.round(px)) : Infinity;
    if (v === this._maxRenderHeight) return;
    this._maxRenderHeight = v;
    if (this._renderer && this._viewWidth > 0) this.resize(this._viewWidth, this._viewHeight);
  }
  get maxRenderHeight() { return this._maxRenderHeight; }

  // UI 正交视锥：z=0 平面可视高恰好 = worldHeight（与世界相机同约定）。
  // 取景中心偏移只由相机位置（0, UI_CAMERA_LOOK_AT_Y）承担——视锥在视图空间
  // 必须对称，再把 top/bottom 也偏移等于把取景中心算两遍
  _fitUiFrustum(aspect) {
    const halfH = this._worldHeight / 2;
    const halfW = halfH * aspect;
    const cam = this._uiCamera;
    cam.left = -halfW;
    cam.right = halfW;
    cam.top = halfH;
    cam.bottom = -halfH;
    cam.updateProjectionMatrix();
  }

  resize(width, height) {
    if (this._disposed || this.renderFailure || width < 1 || height < 1) return;
    this._viewWidth = width;
    this._viewHeight = height;
    this._camera.aspect = width / height;
    this._camera.updateProjectionMatrix();
    this._fitUiFrustum(width / height);
    const maxTextureSize = this._renderer?.backend?.device?.limits?.maxTextureDimension2D;
    this._sizes = renderDimensions(width, height, window.devicePixelRatio, this._maxRenderHeight, maxTextureSize);
    const { pixelRatio } = this._sizes;
    if (this._renderer) {
      // 一次更新逻辑尺寸和 DPR，避免跨屏时先按旧窗口、新 DPR 分配超大背板。
      this._renderer.setDrawingBufferSize(width, height, pixelRatio);
      const { style } = this._renderer.domElement;
      style.width = width + 'px';
      style.height = height + 'px';
    }
    this._pipeline.resize(this._sizes);
  }

  setUiPostProcessing(on) { this._pipeline.setUiPost(on); }
  get uiPostProcessing() { return this._pipeline.uiPost; }
  getRenderQuality() { return this._pipeline.quality; }
  setRenderQuality(tier) { this._pipeline.setQuality(tier); }

  /** 世界相机的基准机位（只读快照；相机不在场景图内，直接拷 position/quaternion）。 */
  get cameraBase() { return this._cameraBase; }

  /** 还原世界相机到基准机位（借用过机位的舞台退出时调；含视场角）。 */
  restoreBaseCamera() {
    if (!this._cameraBase) return;
    this._camera.position.copy(this._cameraBase.position);
    this._camera.quaternion.copy(this._cameraBase.quaternion);
    if (this._cameraBase.fov != null && this._camera.fov !== this._cameraBase.fov) {
      this._camera.fov = this._cameraBase.fov;
      this._camera.updateProjectionMatrix();
    }
  }

  /** 屏幕像素 → 指定 z 平面上的世界坐标（射线与 z=planeZ 平面求交，任意相机通用）。
   *  cam 缺省世界相机；牌桌 UI 空间传 this.uiCamera。 */
  screenToWorld(px, py, planeZ = 0, cam = this._camera) {
    cam.updateMatrixWorld(); // 相机不在场景图内，matrixWorld 需手动刷新
    const ndc = new THREE.Vector2(
      (px / this._viewWidth) * 2 - 1,
      -((py / this._viewHeight) * 2 - 1),
    );
    this._raycaster.setFromCamera(ndc, cam);
    const ray = this._raycaster.ray;
    const t = (planeZ - ray.origin.z) / ray.direction.z;
    const p = ray.at(t, new THREE.Vector3());
    return { x: p.x, y: p.y };
  }

  /**
   * 世界坐标 → **UI 空间坐标**（uiCamera 的 z=uiZ 平面）：把 UI 元素锚到世界物体上的
   * 唯一换算（单位头顶的读数文字、对话泡泡都走它）。
   */
  worldToUI(wx, wy, wz = 0, uiZ = 70) {
    const px = this.worldToScreen(wx, wy, wz, this._camera);
    return this.screenToWorld(px.x, px.y, uiZ, this._uiCamera);
  }

  /** 世界坐标 → 屏幕像素（测试/调试逆映射）。cam 缺省世界相机；UI 空间传 uiCamera。 */
  worldToScreen(wx, wy, wz = 0, cam = this._camera) {
    cam.updateMatrixWorld();
    const v = new THREE.Vector3(wx, wy, wz).project(cam);
    return {
      x: ((v.x + 1) / 2) * this._viewWidth,
      y: ((1 - v.y) / 2) * this._viewHeight,
    };
  }

  /**
   * 场景切换。stage: { name, scene: THREE.Scene, uiScene?: THREE.Scene,
   *   renderView?: { world?, overlay?, particles? }, onEnter?(manager), onExit?(manager) }
   * 先激活舞台，再由 RenderPipeline 统一安排计算、世界、层牌和前景 UI。
   */
  setStage(stage) {
    if (this._disposed || this.renderFailure || this._stage === stage) return;
    this._stage?.onExit?.(this);
    this.cameraDirector.dispose(); // 上一舞台的机位覆写到此为止（栈清空 + 回基准机位）
    this._stage = stage;
    this._stage?.onEnter?.(this);
    this._pipeline.activate(this._renderer, stage, this._camera, this._uiCamera);
  }

  start() {
    if (this._running || !this._renderer || this.renderFailure) return;
    this._running = true;
    this._progressTimer = setInterval(() => {
      const foreground = !!this._stage && document.visibilityState === 'visible' && document.hasFocus();
      this._health.checkProgress(performance.now(), foreground);
    }, 1000);
    this._clock = new THREE.Timer(); // Clock 在 webgpu 包已弃用（Console 刷警告）
    // 时间流速开关（测试加速用）：`?tickScale=k` 同步缩放 dt 与 gsap 时间轴——
    // 演出补间/物理一并 k 倍速，协议时序（节拍顺序/finish 链）不变。默认 1 与
    // 常规游玩逐字节等价。掉帧保护同步放宽（clamp 本义是防偶发掉帧跳变，持续
    // 放大 dt 属测试预期）。⚠ 持续大 dt 对二阶弹簧/阻力积分是大步长，测试场景
    // 推荐配帧率解锁（--disable-frame-rate-limit）拉高真帧率、用小倍率（2-4）。
    const tickScaleParam = Number(new URLSearchParams(location.search).get('tickScale'));
    const tickScale = tickScaleParam > 0 ? tickScaleParam : 1;
    if (tickScale !== 1) {
      gsap.globalTimeline.timeScale(tickScale);
      gsap.ticker.lagSmoothing(0); // 时间轴拉快后关防跳变补偿（它会按墙钟往回补时间）
    }
    const tick = (time) => {
      if (!this._running) return;
      let error;
      let step = 'tick';
      try {
        this._clock.update();
        const dt = Math.min(this._clock.getDelta() * tickScale, 0.1 * tickScale); // 掉帧保护：单帧最多推进 100ms×k
        this.cameraDirector.tick(dt); // 相机 override 栈顶控制器的逐帧钩子
        for (const fn of this._tickHandlers) fn(dt);
        // 场景级缓变（sceneMood：曝光/冷暖/压暗/相机微移/FOV 偏移——modifier 栈
        // 异步 lerp）——在相机落笔与渲染前推进，写 grade uniform 与偏移通道
        tickSceneMood(dt, this.cameraDirector);
        // 相机位姿唯一的落笔点：运镜写 pose、震荡等写偏移通道，这里渲染前一次性合成
        // （各路写入者不各自直写相机，因此互不覆盖、可自然叠加）
        this.cameraDirector.commit();
        if (this._stage) {
          step = 'frame';
          this._pipeline.draw(dt);
        }
        step = 'release';
      } catch (err) {
        error = err;
      }
      // 一帧绘制失败也要推进离场回收。保留最早的异常，避免后面的清理错误覆盖现场。
      try { flushGpuResources(this._renderer); } catch (err) { error ??= err; }
      if (error) {
        this._tickErrorCount++;
        if (this._tickErrorCount <= 5) console.error('[StageManager] tick 异常', error);
      }
      if (error && step === 'frame') step = this._pipeline.frame.failedPass ?? step;
      this._health.frame(time, error, step);
      if (this._running) this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stop() {
    this._running = false;
    clearInterval(this._progressTimer);
    this._progressTimer = null;
    this._health.checkProgress(0, false);
    if (this._rafId != null) cancelAnimationFrame(this._rafId);
    this._rafId = null;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._health.dispose();
    this.stop();
    this._stage = null;
    this._tickHandlers.clear();
    this.cameraDirector.dispose();
    const renderer = this._renderer;
    this._renderer = null;
    try {
      this._pipeline.dispose();
      flushGpuResourcesNow(renderer); // 循环已停：在 renderer.dispose 前释放剩余资源。
    } finally {
      renderer?.dispose();
    }
  }
}
