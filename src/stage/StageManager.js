// StageManager（§4.1）：单全屏 canvas 的 three.js 舞台总管。
// 渲染器 = WebGPURenderer（全量迁移完成，quest_prompts/WEBGPU_MIGRATION.md）。
// **不支持 WebGPU 的设备由加载门卡死**（App.vue 预检 probeWebGpuAdapter），本层不做回退。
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
import { createUiComposer } from './post/uiComposer.js';
import { moonQualityFromUrl, MOON_QUALITY_PRESETS } from './scenes/volumetricMoon.js';
import { CameraDirector } from './fx/camera.js';
import { flushGpuResources, flushGpuResourcesNow, installBindingBufferGuard, installGpuDisposeGuards } from './gpuResources.js';

export const WORLD_HEIGHT = 100;
export const CAMERA_FOV = 24;        // 小视场角（度）：≈正交的稳定比例 + 可感纵深
export const CAMERA_AZIMUTH = -34;   // 度：斜方向——相机在敌人（+x）一侧斜看向场景（右侧视角）
export const CAMERA_ELEVATION = 20;  // 度：俯视角（眼高必须高于场内一切水平面，否则水平面露底=仰视矛盾）
export const CAMERA_LOOK_AT = Object.freeze({ x: 0, y: -15, z: 0 }); // 视轴锚在牌桌上方，底部留给手牌构图
// 世界相机取景缩放（0.79 ≈ 距离 235→185）。房间 PCG 道具全面 2x+ 放大后，
// 原距离下战场空旷感强；拉近让房间/道具铺满画面。只作用于世界相机距离——worldHeight/
// UI 正交视锥/布局坐标系全部不动（UI 取景、布局、拾取反投影不受影响），代价是 z=0 平面
// 可视高 ≈79（画面外圈内容出画，由房型配方按新机位校核）。
export const CAMERA_ZOOM = 0.79;
// UI 相机（牌桌覆盖层专用）：独立 OrthographicCamera 正视角。
// 透视 UI 相机让卡牌/UI 吃透视畸变——z 层不同投影缩放/偏移不同（咏唱槽 z=4 vs
// 手牌 z=20+ 位置错乱、卡牌飞行 z 变化时忽大忽小）；正交下布局坐标↔屏幕线性映射，
// 拾取/拖拽反投影也线性，一类问题全消。
export const UI_CAMERA_LOOK_AT_Y = -10; // 取景中心 y（底部留手牌构图，与旧透视 UI 相机同框架）
export const UI_CAMERA_Z = 500;         // 正交相机位置只决定可见 z 区间，不改投影

// 世界内 z 分层（renderOrder 约定，数值即约定本身，勿散写魔法数）
export const Z_LAYERS = Object.freeze({
  BACKGROUND: 0,
  TABLE: 10,
  HAND_CARD: 20,     // 手牌在 LayoutEngine 里另有 10+i 的局部 z（挂到 HAND_CARD 层组内）
  UNIT: 30,
  PARTICLE: 40,
  EFFECT: 50,
});

export class StageManager {
  /**
   * @param {object} options
   *   worldHeight: number = 100
   *   createRenderer: ({canvas}) => renderer-like   缺省 WebGPURenderer；
   *     单测注入假 renderer（{ render(){}, setSize(){}, dispose(){} }）
   */
  constructor(options = {}) {
    this._worldHeight = options.worldHeight || WORLD_HEIGHT;
    this._createRenderer = options.createRenderer || (({ canvas }) =>
      new WebGPURenderer({ canvas, antialias: true }));
    this._renderer = null;
    this._deviceLost = null;
    this._tickErrorCount = 0;
    this._camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 2000);
    // 相机距离：让 z=0 平面的可视高恰好 = worldHeight（与旧正交约定无缝衔接），
    // 再乘 CAMERA_ZOOM 取景缩放（拉近出画的部分由场景内容本身兜底：夜空/雾/墙顶铁律）
    this._cameraDistance = ((this._worldHeight / 2)
      / Math.tan(THREE.MathUtils.degToRad(this._camera.fov / 2))) * CAMERA_ZOOM;
    // 斜方向俯视：lookAt + 球坐标偏移（azimuth 绕 y、elevation 俯角）。
    // 眼高高于场内一切水平面（透视方向一致性的根），视轴锚在牌桌上方
    const az = THREE.MathUtils.degToRad(CAMERA_AZIMUTH);
    const el = THREE.MathUtils.degToRad(CAMERA_ELEVATION);
    this._camera.position.set(
      CAMERA_LOOK_AT.x - Math.sin(az) * Math.cos(el) * this._cameraDistance,
      CAMERA_LOOK_AT.y + Math.sin(el) * this._cameraDistance,
      CAMERA_LOOK_AT.z + Math.cos(az) * Math.cos(el) * this._cameraDistance,
    );
    this._camera.lookAt(CAMERA_LOOK_AT.x, CAMERA_LOOK_AT.y, CAMERA_LOOK_AT.z);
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
    // 世界链（体积月光）渲染质量档：初始取 ?moonq=（排障优先），App 挂载时无 URL 档
    // 再落持久化设置（settings.renderQuality）；舞台建 composer 时经 getRenderQuality 取。
    this._marchQuality = moonQualityFromUrl();
    this._maxRenderHeight = Infinity;   // 最大渲染分辨率帽（菜单设置；Infinity = 原生）
    this._running = false;
    this._rafId = null;
    this._viewWidth = 0;
    this._viewHeight = 0;
    this._clock = null;         // start 时创建（node 无 performance 场景注入）
    this._tickHandlers = new Set(); // 每帧回调（粒子系统等）：fn(dtSeconds)
    // uiScene 后处理链（卡牌/面板 bloom；post/uiComposer.js）：懒建（首个带 uiScene
    // 的舞台渲染时），setUiPostProcessing(false) 时退回直渲（低档画质兜底）
    this._uiComposer = null;
    this._uiPostEnabled = true;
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

  /**
   * 绑定画布并初始化渲染器（async——WebGPURenderer.init 是异步的：拿 adapter/device、
   * 建管线缓存）。假 renderer（单测）无 init，直接跳过。
   */
  async attach(canvas) {
    this._renderer = this._createRenderer({ canvas });
    await this._renderer?.init?.();
    this._renderer?.setPixelRatio?.(this._devicePixelRatio());
    // 设备丢失只报一次（诊断用，不做自动降级/恢复）。项目进入稳定期后这条不会触发。
    const device = this._renderer?.backend?.device;
    device?.lost?.then((info) => {
      this._deviceLost = info;
      console.error('[StageManager] WebGPU device lost:', info?.reason, info?.message);
    });
    // 色调映射（flavor A：全帧唯一落点 = 渲染器帧末输出 blit）——所有渲染路径
    // （直渲 / 各 composer 链）终段都只出线性 HDR，tone+sRGB 由 blit 统一施加一次；
    // 选 Khronos PBR Neutral：保色相，只在接近过曝时压高光（不动既有布光配比）。
    // 纪律：全项目任何人不得再临时改 renderer.toneMapping（passes.js 头注铁律）。
    applyToneMapping(this._renderer, DEFAULT_TONE_MODE, 1.0);
    // 阴影贴图（月光穿窗投影用）：WebGPURenderer 无 renderer.shadowMap 门面
    // （节点体系里阴影随灯光声明自动处理），此分支只对旧 WebGLRenderer 假件生效
    if (this._renderer.shadowMap) {
      this._renderer.shadowMap.enabled = true;
      this._renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft 在新版 three 已弃用（自动回退 PCF）
    }
    return this;
  }

  // HiDPI：渲染缓冲按设备像素比放大（cap 2 防 4K+ 高倍屏填充率浪费）。
  // 缺了这步，DPR>1 的屏上 canvas 以 CSS 像素渲染再被浏览器拉伸——整屏发糊
  // （烘焙分辨率再高也救不回来）。node 单测无 window → 1。
  // 叠加「最大渲染分辨率」帽（setMaxRenderHeight，菜单设置）：背板高度超过
  // 帽值时按比例压 DPR——canvas 以低分辨率渲染、元素仍撑满取景框，由浏览器
  // 合成器双线性放大到物理分辨率（4K/高倍屏的填充率救命档）。
  _devicePixelRatio() {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    let eff = Math.min(dpr, 2);
    if (Number.isFinite(this._maxRenderHeight) && this._viewHeight > 0) {
      eff = Math.min(eff, Math.max(0.75, this._maxRenderHeight / this._viewHeight));
    }
    return eff;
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
    this._viewWidth = width;
    this._viewHeight = height;
    this._camera.aspect = width / height;
    this._camera.updateProjectionMatrix();
    this._fitUiFrustum(width / height);
    // setSize 前重申像素比：窗口跨屏拖动时 DPR 可能变化
    this._renderer?.setPixelRatio?.(this._devicePixelRatio());
    this._renderer?.setSize?.(width, height);
    this._stage?.composeResize?.(width, height); // 后处理链 RT 跟随（如体积光 composer）
    this._uiComposer?.resize(width, height, this._devicePixelRatio());
  }

  /**
   * uiScene 后处理开关（卡牌/UI 辉光链，settings.fxPost 下行）：开 = uiScene 走
   * composer（RT + bloom），关 = 维持旧直渲（低档设备兜底）。运行时切换即时生效
   * （composer 实例保留，不重建）；假 renderer（单测）下渲染分支自动退化直渲。
   */
  setUiPostProcessing(on) { this._uiPostEnabled = !!on; }
  get uiPostProcessing() { return this._uiPostEnabled; }

  /** 世界链（体积月光）质量档读取：舞台建 composer 时取当前档（拷贝防外改）。 */
  getRenderQuality() { return { ...this._marchQuality }; }

  /** 菜单「渲染性能」改档：tier = 'high'|'mid'|'low'。存值供下场进房生效；
   *  在场舞台带 composer 即时下发（setQuality 内部做 resize 重收敛，无黑闪）。 */
  setRenderQuality(tier) {
    const p = MOON_QUALITY_PRESETS[tier];
    if (!p) return;
    this._marchQuality = { ...p };
    this._stage?._composer?.setQuality?.(this._marchQuality);
  }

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
   * 唯一换算（单位头顶的读数文字、对话泡泡都走它）。视口未就绪时退化为原坐标（headless）。
   */
  worldToUI(wx, wy, wz = 0, uiZ = 70) {
    if (!this._viewWidth || !this._viewHeight) return { x: wx, y: wy };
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
   *   onEnter?(manager), onExit?(manager) }
   * uiScene 存在时走双 pass：先渲染 scene（3D 世界），清深度后再渲染 uiScene（前景 UI）。
   */
  setStage(stage) {
    if (this._stage === stage) return;
    this._stage?.onExit?.(this);
    this.cameraDirector.dispose(); // 上一舞台的机位覆写到此为止（栈清空 + 回基准机位）
    this._stage = stage;
    this._stage?.onEnter?.(this);
  }

  start() {
    if (this._running || !this._renderer) return;
    this._running = true;
    installBindingBufferGuard(); // uniform UBO 延迟销毁垫片（WebGPU bindingBuffer 病灶，见 gpuResources.js 注释）
    installGpuDisposeGuards();   // 存量 dispose 调用点统一接管：入队 + 三帧后销毁
    this._clock = new THREE.Timer(); // Clock 在 webgpu 包已弃用（Console 刷警告）
    // 时间流速开关（测试加速用）：`?tickScale=k` 同步缩放 dt 与 gsap 时间轴——
    // 演出补间/物理一并 k 倍速，协议时序（节拍顺序/finish 链）不变。默认 1 与
    // 常规游玩逐字节等价。掉帧保护同步放宽（clamp 本义是防偶发掉帧跳变，持续
    // 放大 dt 属测试预期）。⚠ 持续大 dt 对二阶弹簧/阻力积分是大步长，测试场景
    // 推荐配帧率解锁（--disable-frame-rate-limit）拉高真帧率、用小倍率（2-4）。
    const tickScale = (typeof location !== 'undefined'
      && Number(new URLSearchParams(location.search).get('tickScale')) > 0)
      ? Number(new URLSearchParams(location.search).get('tickScale')) : 1;
    if (tickScale !== 1 && typeof gsap !== 'undefined') {
      gsap.globalTimeline.timeScale(tickScale);
      gsap.ticker.lagSmoothing(0); // 时间轴拉快后关防跳变补偿（它会按墙钟往回补时间）
    }
    const tick = () => {
      if (!this._running) return;
      try {
        this._clock.update();
        const dt = Math.min(this._clock.getDelta() * tickScale, 0.1 * tickScale); // 掉帧保护：单帧最多推进 100ms×k
        this.cameraDirector.tick(dt); // 相机 override 栈顶控制器的逐帧钩子
        for (const fn of this._tickHandlers) fn(dt);
        // 场景级缓变（sceneMood：曝光/冷暖/压暗/相机微移/FOV 偏移——modifier 栈
        // 异步 lerp）——在相机落笔与渲染前推进，写 grade uniform 与偏移通道
        tickSceneMood(dt, this.cameraDirector);
        // 相机位姿唯一的落笔点：运镜写 pose、震荡等写偏移通道，这里渲染前一次性合成
        // （各路写入者不再各自直写相机，因此互不覆盖、可自然叠加）
        this.cameraDirector.commit();
        if (this._stage) {
          // 世界 pass：stage 可带 composeScene 钩子接管渲染（如体积光 composer 的
          // RT+后处理链），缺省直接渲染
          if (this._stage.composeScene) {
            this._stage.composeScene({ renderer: this._renderer, scene: this._stage.scene, camera: this._camera });
          } else {
            this._renderer.render(this._stage.scene, this._camera);
          }
          // UI 独立 pass（stage.uiScene，如卡牌/按钮/图标）：清深度后二次渲染——
          // 牌桌 UI 的世界坐标在地板平面之下（y<-30），同 pass 会被地板 z-test 裁掉；
          // UI 本质是前景覆盖层，与 3D 世界不做深度交互。
          // 后处理开：uiScene → RT + bloom 链，premultiplied 盖回屏幕（post/uiComposer）；
          // 后处理关 / 假 renderer（单测无 setRenderTarget）：直渲。
          const ui = this._stage.uiScene;
          if (ui) {
            const r = this._renderer;
            const prevAutoClear = r.autoClear;
            r.autoClear = false;
            if (this._uiPostEnabled && typeof r.setRenderTarget === 'function') {
              if (!this._uiComposer) {
                this._uiComposer = createUiComposer();
                this._uiComposer.resize(this._viewWidth || 2, this._viewHeight || 2, this._devicePixelRatio());
              }
              this._uiComposer.render(r, ui, this._uiCamera);
            } else {
              r.clearDepth?.(); // 假 renderer（单测）无此方法，跳过即可
              r.render(ui, this._uiCamera); // UI 用专用正交相机：卡牌/按钮永远正对观者、无透视畸变
            }
            r.autoClear = prevAutoClear;
          }
        }
        flushGpuResources(); // GPU 资源延迟销毁：到期资源在此落刀（渲染完成后，在飞 submit 已出队）
      } catch (err) {
        // 唯一一处兜底：渲染循环不是业务逻辑，异常只应影响当前帧，不能让 rAF 断掉
        // 把整页定格。日志本身是诊断入口，稳定期不会触发。
        this._tickErrorCount += 1;
        if (this._tickErrorCount <= 5) {
          console.error(`[StageManager] tick 异常（第 ${this._tickErrorCount} 次）：`, err);
          if (typeof window !== 'undefined') window.__errs?.push('TICK:' + (err?.stack || err));
        }
      } finally {
        this._rafId = requestAnimationFrame(tick);
      }
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stop() {
    this._running = false;
    if (this._rafId != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._rafId);
    this._rafId = null;
  }

  dispose() {
    this.stop();
    this._uiComposer?.dispose();
    this._uiComposer = null;
    flushGpuResourcesNow(); // 循环已停：队列里剩余的资源立即落刀（renderer.dispose 之前）
    this._renderer?.dispose();
    this._renderer = null;
  }
}
