import { reactive } from 'vue';

// 设置（菜单级）：localStorage 持久化，无浏览器存储时退化为内存（可测试）。
// 音效开关与音量由 audio.js 订阅（控制 master 增益）。

const KEY = 'wekyspire:settings';

const memory = new Map(); // 无 localStorage 环境（vitest node）的回退存储

function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    const raw = memory.get(key);
    return raw ? JSON.parse(raw) : null;
  }
}
function writeJson(key, value) {
  const raw = JSON.stringify(value);
  try { localStorage.setItem(key, raw); } catch { memory.set(key, raw); }
}

const saved = readJson(KEY) ?? {};

// 调试/故事两个开关只活在线下开发（import.meta.env.DEV 构建期常量，部署版恒 false）：
// 部署版不渲染这两个复选框，持久化里的旧勾选也一律不落回（默认关闭）。
// 线上排障仍可用 ?debug=1 显式打开（运行时赋值，不受此门控）。
const IS_DEV = import.meta.env?.DEV ?? false;   // 可选链：node 冒烟可直接 import shell 模块（无 env = 等价部署版 false）

export const settings = reactive({
  soundOn: saved.soundOn !== false, // 默认开启
  // 主音量 0..1（菜单滑条；默认 50%）
  volume: typeof saved.volume === 'number' ? Math.min(1, Math.max(0, saved.volume)) : 0.5,
  // 卡牌/UI 后处理链（辉光 bloom；stage/post/uiComposer）——默认开；
  // 低档设备关掉退回直渲（画面少一层辉光，功能无损）。
  fxPost: saved.fxPost !== false,
  // 渲染性能档（体积月光链分辨率）：high/mid/low → march 链 1/0.5/0.375 分辨率
  // （带宽 ÷1/÷4/÷7；档位映射 = volumetricMoon 的 MOON_QUALITY_PRESETS）。
  // 低档设备（iGPU 共享内存带宽）降档提帧；档位语义只影响月光链，游戏逻辑无关。
  renderQuality: ['high', 'mid', 'low'].includes(saved.renderQuality) ? saved.renderQuality : 'high',
  // 最大渲染分辨率帽（像素高度；'native' = 不限）：窗口物理分辨率超过帽值时画布
  // 以帽值渲染、浏览器双线性放大到物理分辨率——4K/高倍屏的填充率救命档。
  maxRenderRes: ['native', 'qhd', 'fhd'].includes(saved.maxRenderRes) ? saved.maxRenderRes : 'native',
  menuStoryMode: IS_DEV && saved.menuStoryMode === true, // 开始界面模式选择（默认肉鸽：故事模式未开放），回主菜单后保持
  // 开始界面开局路线（body/fire）：回主菜单后保持上次选择，取值合法性由开始界面按 ROUTE_IDS 核对
  menuRoute: typeof saved.menuRoute === 'string' ? saved.menuRoute : 'body',
  // 调试模式（仅调试用）：开 = 新开局进调试会话（F9 面板 / 存档写 debug 槽）。
  // 持久化只是开发期省事（每次手勾很烦）；调试会话**永不写真实存档槽**，
  // 所以「忘关」也不会污染正常局。
  debugMode: IS_DEV && saved.debugMode === true,
  // 一次性教学：生涯首次把老虎机喂到张嘴（吞噬就绪）时弹过指引对话。
  // 与上面的开关不同，这是"看过就不再弹"的记录位，全构建有效（非 dev 专属）。
  slotDevourTutored: saved.slotDevourTutored === true,
  // 恶魔 roll 解说（同上）：生涯首次挂起恶魔 roll 时讲完整规则，之后每次只一句
  // 「你知道该干什么。」——面板不摆指引文本。
  demonRollTutored: saved.demonRollTutored === true,
});

export function persistSettings() {
  writeJson(KEY, {
    soundOn: settings.soundOn, volume: settings.volume, fxPost: settings.fxPost, renderQuality: settings.renderQuality, maxRenderRes: settings.maxRenderRes,
    menuStoryMode: settings.menuStoryMode, menuRoute: settings.menuRoute, debugMode: settings.debugMode,
    slotDevourTutored: settings.slotDevourTutored,
    demonRollTutored: settings.demonRollTutored,
  });
}

export function toggleSound() {
  settings.soundOn = !settings.soundOn;
  persistSettings();
}

/** 主音量（0..1，越界收拢）。 */
export function setVolume(v) {
  settings.volume = Math.min(1, Math.max(0, +v || 0));
  persistSettings();
}

export function toggleFxPost() {
  settings.fxPost = !settings.fxPost;
  persistSettings();
}

/** 渲染性能档（'high'|'mid'|'low'）；非法值静默忽略。 */
export function setRenderQuality(tier) {
  if (!['high', 'mid', 'low'].includes(tier)) return;
  settings.renderQuality = tier;
  persistSettings();
}

/** 最大渲染分辨率档（'native'|'qhd'|'fhd'）；非法值静默忽略。 */
export function setMaxRenderRes(tier) {
  if (!['native', 'qhd', 'fhd'].includes(tier)) return;
  settings.maxRenderRes = tier;
  persistSettings();
}

export function setDebugMode(on) {
  settings.debugMode = !!on;
  persistSettings();
}
