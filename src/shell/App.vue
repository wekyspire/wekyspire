<script setup>
// Vue 薄壳：三层场景的最外层编排（README「场景层级」总纲）。
// 菜单层 = 纯 Vue（StartScreen / GameMenu）；
// 大世界层（塔楼层）= MapStage（ThreeJS）+ Three 面板（prep 等，见 stage/panels/）；
// 战斗层（房间层）= BattleStage（ThreeJS）+ BattleHud 等叠加；休息阶段面板见 stage/panels/。
// dialogue / cutscene overlay 由 Vue 渲染，跨后两层（CutsceneOverlay）。
import { onMounted, onBeforeUnmount, ref, shallowRef, computed, provide, watch } from 'vue';
import gsap from 'gsap';
import { StageManager } from '../stage/StageManager.js';
import { MapStage } from '../stage/stages/MapStage.js';
import { createRunController } from './runController.js';
import { readSave } from './saves.js';
import { renderCheckpoint, takeRenderResume, renderContext, recordRenderFailure } from './renderRecovery.js';
import RenderRecovery from './components/RenderRecovery.vue';
import StartScreen from './components/StartScreen.vue';
import GameMenu from './components/GameMenu.vue';
import BattleHud from './components/BattleHud.vue';
import MenuPopup from './components/MenuPopup.vue';
import MenuDialog from './components/MenuDialog.vue';
import TooltipOverlay from './components/TooltipOverlay.vue';
import { fitGameFrame } from './frame.js';
import { createFoley, stopMusic, playWind, duckWind, stopWind, preloadAudio, mixTowerWind } from './audio.js';
import { audioPackInfo } from './audiopack.js';
import { menuDialogState } from './menuDialog.js';
import CutsceneOverlay from './overlay/CutsceneOverlay.vue';
import SceneWipeOverlay from './overlay/SceneWipeOverlay.vue';
import { createSceneWipe } from './overlay/sceneWipe.js';
import DebugOverlay from './components/DebugOverlay.vue';
import { debugUi, toggleDebugPanel } from './debugState.js';
import { settings } from './settings.js';
import { preloadAllArt } from '../stage/art/assetManifest.js';
import { startCloudNoiseBake } from '../stage/scenes/cloudNoise.js';
import { probeWebGpuAdapter } from '../stage/webgpuProbe.js';
// 内容注册表（卡牌/敌人/事件定义，随内容膨胀只会更重）切出急加载图（L2，
// handoffs/ASSET_PACK.md）：动态 import 与 GPU 探测/美术预载**并行**下载；
// 放行门 = 美术 ∧ 内容双就绪。若走静态 import，内容代码（tooltipHub 块
// 1.55MB 的主要成分）会随 modulepreload 急加载，放行时间随内容膨胀线性恶化。
const contentReady = ref(false);
let contentPromise = null;
function loadContent() {
  contentPromise = import('../core/content/index.js').then(
    (m) => { contentReady.value = true; return m; },
    (err) => {
      contentPromise = null;   // 允许重试（重 import = 重新拉取）
      console.error('[boot] 内容模块加载失败：', err);
      window.__bootShell?.failed(1);   // 复用壳的失败态 + 重试
      throw err;
    },
  );
  return contentPromise;
}
// 吞传播：失败 UI 已由 onRejected 推给壳；裸拒绝会触发全局 unhandledrejection
// （错误探针把标题改成 ERR# 的假警报）。
loadContent().catch(() => {});

const canvas = ref(null);
const frame = ref(null);
const ctrl = ref(null);
const renderFailure = shallowRef(null);
const checkpoint = shallowRef(null);
let stageManager = null;
let mapStage = null;

const phase = ref('menu');      // 'menu' | 'game'（菜单级与游戏级的最外层切换）
const menuOpen = ref(false);    // 游戏内弹出菜单（Esc）
const saves = ref({ infinite: readSave(false), story: readSave(true) }); // 两模式存档隔离

const stage = computed(() => ctrl.value?.run.gameStage ?? 'prep');

// 全量美术预载：setup 即启动（与 Vue 挂载/舞台初始化并行）。**全部成功才放行**
// （此后所有舞台首拍同步命中素材缓存，无占位闪变）。
// 加载门视觉在**静态启动壳**（index.html 内联，JS 到达前已上色）：进度/失败/GPU 门
// 经 window.__bootShell 推入；Vue 侧只留 assetsReady 状态机与揭幕时机。
// ⚠ 失败不放行：终止下载/断网会让 onerror 落定，若照常放行就成了
// "掐掉下载也能带着缺图进游戏"；失败推给壳卡住并给重试键（__bootRetry）。
const assetsReady = ref(false);
// WebGPU 兼容门：不支持的设备卡死在启动壳，不做 WebGL 回退。
// 检测在预载**之前**——不过门的设备连下载都不开始（gpuUnsupported 恒挡 assetsReady）。
const gpuUnsupported = ref(false);
function startAssetPreload() {
  assetsReady.value = false;
  // 统一重试入口：谁没就绪补谁（美术/内容任一失败都会推壳的失败态）
  window.__bootRetry = () => {
    if (!assetsReady.value) startAssetPreload();
    if (!contentReady.value) loadContent().catch(() => {});
  };
  startCloudNoiseBake(); // 云噪声 3D 纹理烘焙与美术下载并行（分片让出主线程，不占加载门）
  // UI 字体门（UI_LANGUAGE.md 字体章）：canvas 烘焙必须在 WenDaoChaoHei 就绪后发生——
  // 字体未到就烘会把系统兜底字体烙进纹理（整场游戏不刷新）。失败不拦门（兜底字体可读）。
  // 只载 Regular——文道潮黑只此一款字重，bold 会触发合成加粗把字挤成团（全线禁叠 bold）。
  const fontReady = Promise.all([
    document.fonts.load('16px "WenDaoChaoHei"', '魏启尖塔'),
    document.fonts.load('16px "SourceHanTC"', '魏启尖塔'),
  ]).catch(() => {});
  // 音频与美术并行预载、两路统计合并进同一条进度（音频失败不拦门：静音开局可玩，美术才卡死）。
  // 大下载**串行**（小水管服务器：artpack 下完才放行 audiopack——同一时刻只跑一条
  // 大流量，请求数 4×音频 → 1，进度按字节累加单调可读）
  let artS = null, audS = null;
  let audTotalHint = 0;   // manifest 提前量出的音频包字节数：音频串行在美术后，分母从第 0 秒
  // 就要含它——否则进度条先冲到美术 100%、音频开跑又跌回去（总分母没囊括音频）
  const emitProgress = () => {
    const done = (artS?.done ?? 0) + (audS?.done ?? 0);
    window.__bootShell?.progress({
      ...(artS ?? {}), loaded: done, done,
      total: (artS?.total ?? 0) + (audS?.total ?? 0),
      loadedBytes: (artS?.loadedBytes ?? 0) + (audS?.loadedBytes ?? 0),
      totalBytes: (artS?.totalBytes ?? 0) + Math.max(audS?.totalBytes ?? 0, audTotalHint),
    });
  };
  audioPackInfo().then((info) => { if (info?.total) { audTotalHint = info.total; emitProgress(); } });
  let releasePackGate;
  const packGate = new Promise((r) => { releasePackGate = r; });   // artpack 落定 → audiopack 起跑
  const audioPreload = preloadAudio({ onStats: (s) => { audS = s; emitProgress(); }, gate: packGate });
  preloadAllArt({
    onStats: (s) => { artS = s; emitProgress(); },   // stats 的计数字段叫 done——映射回 loaded（字节进度条的分母语义）
    onPackSettled: releasePackGate,
  }).then(async (r) => {
    if (r.failed > 0) { window.__bootShell?.failed(r.failed); return; }   // 卡住：只给重试
    await Promise.all([fontReady, audioPreload]);
    assetsReady.value = true;
  });
}
watch([assetsReady, contentReady], ([a, c]) => { if (a && c) window.__bootShell?.dismiss(); });
// 明确不支持才由加载门提示。请求本身无响应时仍要提供诊断和重试入口。
const adapterReady = (async () => {
  let adapter;
  try {
    adapter = await probeWebGpuAdapter();
  } catch (err) {
    onRenderFailure({
      kind: 'init', reason: err?.reason || 'adapter', at: new Date().toISOString(),
      message: String(err?.message ?? err).slice(0, 360),
    });
    return;
  }
  if (!adapter) {
    // 区分「非安全上下文」与「真不支持」（裸 IP 访问的场景）：http +
    // 非 localhost 下 navigator.gpu 根本不存在，失败页需要给出可操作的引导而非
    // 一句「设备不支持」（浏览器明明支持）。
    const insecure = typeof window !== 'undefined' && window.isSecureContext === false;
    window.__bootShell?.fatal(insecure
      ? '此设备/浏览器不支持 WebGPU，无法运行本游戏<br>检测到当前页面不在安全上下文（http + 非 localhost）——WebGPU 只在 https 或 localhost 下可用。<br>若你正在用裸 IP 地址访问，请改用 https 域名（或本机 localhost）后刷新。'
      : '此设备/浏览器不支持 WebGPU，无法运行本游戏<br>请使用较新的桌面版 Chrome / Edge / Firefox / Safari 并确保硬件加速开启');
    gpuUnsupported.value = true;
    return;
  }
  startAssetPreload();
})();

// 菜单级全局共享 toast：任意菜单级组件 inject('showMenuPopup') 后调用（跨 phase 可用）。
// 多条 toast 各自 3s 寿命独立消亡；新 toast 从底部进入，旧 toast 被顶起，消亡后其余平滑回落。
const menuToasts = ref([]);
let toastSeq = 0;
function showPopup(title, text = '') {
  const id = ++toastSeq;
  const list = [...menuToasts.value, { id, title, text }];
  menuToasts.value = list.slice(-4); // 并发上限 4：超出立即挤掉最旧的（转入消亡动画）
  setTimeout(() => {
    menuToasts.value = menuToasts.value.filter(t => t.id !== id);
  }, 3000);
}
provide('showMenuPopup', showPopup);

// toast 手动关闭（× 按钮）：与 3s 自然寿命同一条移除路径
function dismissMenuToast(id) {
  menuToasts.value = menuToasts.value.filter(t => t.id !== id);
}

// 菜单级切幕器：开始游戏/再来一局的「菜单 → 塔楼」转场由它走（游戏内转场仍走 ctrl.sceneWipe）
const menuWipe = createSceneWipe();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function newGame({ storyMode = false, loadSave = null, debugMode = false, route = 'body' } = {}) {
  if (renderFailure.value) return;
  ctrl.value?.dispose(); // 战斗舞台释放 + 挂起演出瞬落
  mapStage?.dispose();
  mapStage = new MapStage({ onWeather: mixTowerWind, sounds: createFoley() });
  ctrl.value = createRunController({
    stageManager, mapStage, save: loadSave, storyMode, debugMode, route,
    // 要取此刻的 run。普通局中途操作过调试面板也可能已经转成了调试局。
    onRestart: () => {
      const { storyMode, debugMode, route } = ctrl.value.run;
      onStart({ storyMode, debugMode, route });
    },
  });
  ctrl.value.debug.setToast((text) => showPopup('调试', text));   // 调试回执同时进全局 toast
  // 地图舞台与房间共用局内总线。
  mapStage.attachInput({ stageManager, bus: ctrl.value.animBus });
  mapStage.setFloor(ctrl.value.run.floor, ctrl.value.run.totalFloors);
  mapStage.snapCameraToFloor();   // 读档起跑：相机直接锚到存档层（不播"从 1 层爬上来"的假爬升）
  stageManager.setStage(mapStage);
  playWind();   // 塔楼风声床随局起跑（黑幕期淡入；已在播则不动）
  duckWind(1);  // 上一局可能停在战斗压暗态
  phase.value = 'game';
  menuOpen.value = false;
  // 调试档可能是"房内现场"（造档工具产出）：补一次进房派发（幂等：已在房内则只刷演出）
  if (ctrl.value.run.gameStage === 'room') ctrl.value.enterRoomPresentation();
  // 读档落在终局：构造尾 settleStageEffects 已单源路由进结算屏
  if (settings.debugMode) debugUi.open = true;   // 调试模式开着就默认把面板摆出来（省一次 F9）
  // 冒烟/控制台钩子
  window.__shell = { ctrl, stageManager, newGame };
}

function onStart(opts = {}) {
  // 切幕进入：黑幕盖满后才换台建局，揭幕即塔楼，不闪切。
  // 菜单期没有 ctrl（其切幕层随 ctrl 渲染），故用 App 自持的 menuWipe 走完整段；
  // 覆盖期间 host 吸收一切点击，开始键天然防连点。
  menuWipe.begin();
  wait(16)                       // 屏外落位一帧后再起过渡（同 cutscenePlayer 的 wipe 节拍）
    .then(() => { menuWipe.toCover(); return wait(menuWipe.state.coverMs); })
    .then(() => {
      newGame(opts);             // 全黑中点：建局/摆层/换舞台
      menuWipe.reveal();
      return wait(menuWipe.state.revealMs + 80);
    })
    .then(() => menuWipe.end());
}

/** 调试面板的「重载局面/导入 JSON」：以给定快照重开一局（调试面板发起 → 恒为调试局）。 */
function onDebugRestart({ loadSave } = {}) {
  // 读档优先采用快照内的模式，导入正式快照也只能在调试槽续玩。
  newGame({ loadSave: loadSave ? { ...loadSave, debugMode: true } : null, debugMode: true });
}

/**
 * URL 起跑（调试用）：`?debug=1` 打开调试模式；`?save=<名>` 取 /debug-saves/<名>.json
 * （tools/saveForge.mjs 产出，dev 中间件提供）并**直接从该存档开局**——这是「快速复现
 * 任意 bug」的入口：不用逐层打过去，一次跳转就在现场，前后端链路全真实。
 * 失败不阻塞正常流程（提示后落在开始界面）。
 */
async function autoStartFromUrl() {
  const resume = takeRenderResume();
  if (resume !== undefined) {
    if (!resume) {
      showPopup('存档已变更', '请在标题界面选择要继续的游戏。');
      return;
    }
    if (resume.debugMode) settings.debugMode = true;
    await contentPromise?.catch(() => {});
    if (contentReady.value) newGame({ loadSave: resume });
    return;
  }
  const params = new URLSearchParams(location.search);
  const wantDebug = params.get('debug') === '1';
  const saveName = params.get('save');
  if (!wantDebug && !saveName) return;
  if (wantDebug) settings.debugMode = true;
  debugUi.open = true;
  if (!saveName) return;
  // 内容注册表可能仍在路上（L2 内容切分：不随主包急加载）——等它落定才开局，
  // 否则战斗装配查注册表直接抛「未注册的技能」。
  await loadContent().catch(() => {});
  if (!contentReady.value) return;   // 内容失败：壳已挂失败态+重试，不开局
  try {
    const res = await fetch(`./debug-saves/${saveName}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const save = await res.json();
    if (!save?.player?.deck) throw new Error('不是一份合法存档');
    console.log('[debug] 从存档起跑：', saveName, save);
    newGame({ loadSave: { ...save, debugMode: true }, debugMode: true });
  } catch (err) {
    console.error('[debug] 存档起跑失败：', err); // toast 会消失，异常本体必须留 error 级日志
    showPopup('调试起跑失败', `${saveName}：${err?.message ?? err}（先跑 tools/saveForge.mjs --out ${saveName}）`);
  }
}

function toTitle() {
  stopMusic(); // 无尽模式回主菜单没有标题曲兜底，战斗 BGM 在此收掉（故事模式由 StartScreen 换轨）
  stopWind();  // 风声床只随局存在
  ctrl.value?.dispose(); // 战斗舞台释放 + 挂起演出瞬落
  stageManager?.setStage(null); // 主菜单是 DOM，停止提交旧场景，回收 UI 后处理附件
  mapStage?.dispose();
  mapStage = null;
  ctrl.value = null;
  menuOpen.value = false;
  saves.value = { infinite: readSave(false), story: readSave(true) }; // 回主菜单刷新存档信息
  phase.value = 'menu';
}

// 当前接受指针输入的舞台：战斗层 = BattleStage（**战后奖励也还在这里** —— 奖励 overlay
// 画在战斗舞台的 uiScene 上，背景保持战斗房间，直到领奖后的切幕中点才换回塔楼）；
// 休息房 = 场景式 RoomStage（仅赌厅这类有休息房配方的房间才有，占位房间回退 MapStage）；
// 其余阶段（prep/ascension/end）都是地图舞台上的 Three 面板。
// ⚠ 房内进阶期间 gameStage 是 'ascension' 但 RoomStage 仍存活
// 且仍是**渲染中的舞台**——种子包等阶段模态面板画在它的 uiScene 上。此时指针必须继续
// 喂 RoomStage，否则会喂给不可见的 MapStage（它也建了同一份面板：tooltip 走全局总线
// 照常弹、点击却在操作看不见的副本）。
// 离房路径的 ascension（completeRoom 已拆 roomStage）不满足 roomStage 存活条件，自然回地图。
// 路由本体在 stageDirector（runController 持有，一处派生）；此处只做 ctrl 就绪前的回落。
function activeStage() {
  if (renderFailure.value) return null;
  const c = ctrl.value;
  if (!c) return null;
  return c.director.inputStage(c.run.gameStage);
}

function onPointer(type) {
  return (e) => {
    const stage = activeStage();
    if (!stage?.[type]) return;
    // 画布在 16:9 取景框内，窗口坐标需减去取景框偏移
    const rect = e.currentTarget.getBoundingClientRect();
    stage[type](e.clientX - rect.left, e.clientY - rect.top);
  };
}

// 预生成指针 handler：模板里直接写 onPointer('x') 只会调工厂丢弃闭包，$event 传不进去
const onPointerMove = onPointer('handlePointerMove');
// 滚轮专用：通用 onPointer 传的是指针坐标，而 handleWheel 要的是 **e.deltaY**
// （不是指针坐标）。
// 方向保持浏览器原生语义（向下滚 deltaY > 0 = 内容上移/看后面的卡）。
function onWheel(e) {
  const stage = activeStage();
  if (!stage?.handleWheel) return;
  e.preventDefault();
  stage.handleWheel(e.deltaY);
}
const onPointerDown = onPointer('handlePointerDown');
const onPointerUp = onPointer('handlePointerUp');
const onPointerCancel = () => activeStage()?.handlePointerCancel?.();
watch(menuOpen, open => { if (open) onPointerCancel(); });

// 16:9 取景框（尺寸计算抽到 frame.js，观战页共用；框带 translateZ，内部一切
// position:fixed 的 UI（面板/菜单/toast）以框为包含块，编排只依赖 16:9 画布）
const fitFrame = () => fitGameFrame({ frame: frame.value, stageManager });

function onRenderFailure(report) {
  // 停止本次局面，保持独立 DOM 可操作。绝不在故障时把半结算的战斗写回检查点。
  renderFailure.value = recordRenderFailure(report);
  checkpoint.value = renderCheckpoint(ctrl.value?.run);
  gsap.globalTimeline.pause();
  ctrl.value?.dispose();
  stopMusic({ fadeOut: 0 });
  stopWind({ fadeOut: 0.15 });
}

let keyHandler = null;
onMounted(async () => {
  // 预检失败时由加载门或恢复对话框接管。
  await adapterReady;
  if (gpuUnsupported.value || renderFailure.value || !canvas.value) return;
  stageManager = new StageManager({ onRenderFailure, diagnosticContext: () => renderContext(ctrl.value) });
  await stageManager.attach(canvas.value); // async：WebGPURenderer.init 是异步的
  if (renderFailure.value || !canvas.value) return;
  // 卡牌/UI 后处理链（辉光）：settings 下行 + 运行时热切换；?uipost=0 强制关（排障/低档机）
  if (new URLSearchParams(location.search).get('uipost') === '0') settings.fxPost = false;
  stageManager.setUiPostProcessing(settings.fxPost);
  watch(() => settings.fxPost, (on) => stageManager?.setUiPostProcessing(on));
  // 渲染性能档（体积月光链分辨率）：?moonq= 在场优先（排障口径），否则落持久化设置；
  // 菜单改动经 watch 即时下发（在场舞台带 composer 立刻重收敛，下场进房按新档建）
  if (!new URLSearchParams(location.search).has('moonq')) {
    stageManager.setRenderQuality(settings.renderQuality);
  }
  watch(() => settings.renderQuality, (q) => stageManager?.setRenderQuality(q));
  // 最大渲染分辨率帽：画布背板超过帽值压 DPR，浏览器双线性放大到物理分辨率
  const RES_H = { native: Infinity, qhd: 1440, fhd: 1080 };
  stageManager.setMaxRenderHeight(RES_H[settings.maxRenderRes] ?? Infinity);
  watch(() => settings.maxRenderRes, (t) => stageManager?.setMaxRenderHeight(RES_H[t] ?? Infinity));
  fitFrame();
  window.addEventListener('resize', fitFrame);
  window.addEventListener('blur', onPointerCancel);
  stageManager.start();
  // 开屏预热样卡与施术面片，房间在幕间切换时首绘。?warmup=0 可关闭开屏预热。
  import('../stage/warmup.js').then(
    ({ runBootWarmup }) => runBootWarmup(stageManager, {
      whenContent: () => contentPromise ?? loadContent(),
    }),
  ).catch(() => {});
  void autoStartFromUrl();
  // Esc 先退房间特写，再开菜单。菜单和全局对话框优先接管自己的退出。
  // F9 = 调试面板开关（仅调试模式开着时响应——面板本身在同一条件下才渲染）
  keyHandler = (e) => {
    if (renderFailure.value) return;
    if (e.key === 'Escape' && phase.value === 'game' && !menuDialogState().open) {
      if (e.repeat) return;
      if (!menuOpen.value && ctrl.value?.cutscene.state.mode === 'idle' && !ctrl.value?.sceneWipe.state.active
        && activeStage()?.handleRoomEscape?.()) return;
      menuOpen.value = !menuOpen.value;
      return;
    }
    if (e.key === 'F9' && settings.debugMode && phase.value === 'game') {
      e.preventDefault();
      toggleDebugPanel();
    }
  };
  window.addEventListener('keydown', keyHandler);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', fitFrame);
  window.removeEventListener('blur', onPointerCancel);
  window.removeEventListener('keydown', keyHandler);
  ctrl.value?.dispose();
  mapStage?.dispose();
  stageManager?.dispose();
});
</script>

<template>
  <!-- 16:9 取景框：JS 定尺寸（fitFrame），所有游戏 UI 都框在内部编排 -->
  <RenderRecovery v-if="renderFailure" :report="renderFailure" :checkpoint="checkpoint" />
  <div id="game-frame" ref="frame" :inert="renderFailure ? '' : null">
    <canvas
      id="stage-canvas" ref="canvas"
      @pointermove="onPointerMove"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @pointerleave="onPointerCancel"
      @wheel="onWheel"
    ></canvas>
    <!-- 加载门 = index.html 静态启动壳（assetsReady 时已揭幕退场）；
         菜单级：开始界面（含 changelog 弹层） -->
    <StartScreen v-if="assetsReady && contentReady && phase === 'menu'" :saves="saves" @start="onStart" />
    <template v-else-if="ctrl">
      <!-- 玩家常驻状态：战斗内/地图背景均由 three.js PlayerStatusObject 绘（左下角） -->
      <!-- prep / reward 面板由 Three 绘制（舞台的 PanelObject；数据经 core/run/panelSnapshot 下行） -->
      <BattleHud v-if="stage === 'battle'" :ctrl="ctrl" />
      <!-- 终局结算屏是 Three 层（EndStage，切幕进入），没有 Vue 弹窗 -->
      <!-- 游戏内弹出菜单：Esc 呼出（存档/设置/回主菜单） -->
      <button class="menu-fab" @click="menuOpen = true">菜单</button>
      <!-- 调试面板入口（仅调试模式）：F9 或点这里开合；面板 z 压过幕间层，卡住时也能用 -->
      <button v-if="settings.debugMode" class="menu-fab debug-fab" @click="toggleDebugPanel()">
        调试<template v-if="ctrl.run.debugMode">*</template>
      </button>
      <DebugOverlay v-if="settings.debugMode && debugUi.open" :ctrl="ctrl"
        @close="debugUi.open = false" @restart="onDebugRestart" />
      <GameMenu v-if="menuOpen" :ctrl="ctrl" @close="menuOpen = false" @toTitle="toTitle" />
      <!-- cutscene 内容层：对话/CG/渐变剧本，激活时阻塞一切流程（游戏流程手动驱动） -->
      <CutsceneOverlay v-if="ctrl.cutscene.state.mode !== 'idle'" :player="ctrl.cutscene" />
      <!-- 幕间切幕层（独立于内容层）：黑幕的**目的地**可以是 3D 舞台、也可以是
           一段 cutscene——所以它自占一层、盖在内容之上（切幕开始 → 目的地就位 → 切幕结束） -->
      <SceneWipeOverlay :wipe="ctrl.sceneWipe" />
    </template>
    <!-- 菜单级切幕层：开始游戏/再来一局的进塔转场（与 ctrl.sceneWipe 永不同期激活） -->
    <SceneWipeOverlay :wipe="menuWipe" />
    <!-- 菜单级全局 toast 提示（两 phase 均可用，无阻塞，3s 自然消亡 / × 手动关闭） -->
    <MenuPopup :toasts="menuToasts" @close="dismissMenuToast" />
    <!-- 菜单级全局模态弹窗（确认 + 取消，语义见 menuDialog.js） -->
    <MenuDialog />
    <!-- tooltip 唯一渲染宿主：塔楼/房间两层共享（状态机见 tooltipHub.js） -->
    <TooltipOverlay />
  </div>
</template>

<style>
:root {
  /* 展示字族（标题/按钮/大数字）：与 stage/richtext/uiFont.js 的 UI_FONT 同源 */
  --font-display: 'WenDaoChaoHei', 'Microsoft YaHei', sans-serif;
}
html, body { margin: 0; padding: 0; overflow: hidden; background: #000; }
body {
  /* 正文字族（与 uiFont.js 的 UI_FONT_BODY 同源） */
  font-family: 'SourceHanTC', 'Microsoft YaHei', Arial, sans-serif;
}
#game-frame {
  /* transform 使本框成为内部 position:fixed 后代的包含块：全部 UI 锁定 16:9 编排 */
  position: absolute; background: #000;
  transform: translateZ(0);
}
#stage-canvas { display: block; position: absolute; inset: 0; }
.menu-fab {
  position: fixed; top: 14px; right: 14px; z-index: 25;
  padding: 5px 16px; font-size: 13px; cursor: pointer; border-radius: 0;
  font-family: var(--font-display);
  background: rgba(20, 20, 20, .9); color: #f2f2f2; border: 2px solid #8a8a8a;
  transition: filter .15s;
}
.menu-fab:hover { filter: brightness(.72); }
/* 调试入口与「菜单」并排（menu-fab 是 right:14px，这里让到它左边） */
.debug-fab { right: 84px; color: #ffd479; border-color: #8c7a3f; }
.debug-fab:hover { border-color: #ffd479; }
</style>
