// 房型陈列页（handoffs/SCENE_TASKS 出口标准的视觉门）：全部配方 × 任意种子房间陈列，
// 相机默认取战斗机位（fov24 / azimuth +34° / elevation 20° / lookAt(0,-15,0)），
// 肉眼验收各型差异 + keepout + 密度。仅供开发与浏览器回归。
// /roomGallery.html?seed=2712&floor=7&ally=1&guide=1 检查塔楼，floor=19 起检查宫殿。
import { createBaseCamera, CAMERA_LOOK_AT, CAMERA_AZIMUTH, CAMERA_ELEVATION } from '../stage/baseCamera.js';
import { nextBossFloor, chapterOf } from '../core/run/towerLayout.js';
import { createBattleRoomPreview } from './battleRoomPreview.js';

import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { composeRoom } from '../stage/scenes/rooms/composeRoom.js';
import { RenderPipeline, configureMoonShadows, renderDimensions } from '../stage/pipeline/RenderPipeline.js';
import { RECIPES } from '../stage/scenes/rooms/presets.js';
import { flushGpuResources } from '../stage/gpuResources.js';
import { applyToneMapping, DEFAULT_TONE_MODE } from '../stage/post/passes.js';
import { LIGHTING_PRESETS } from '../stage/scenes/rooms/lighting.js';

const params = new URLSearchParams(location.search);

// ---- 布光实时调参（A/B 诊断/与用户共调）：?hemi= &moon= &fill= &ba= &bb= &glow= &glowd=
// &cf= &cfd= &fire= &fired= ——直接覆盖当前配方布光预设的对应字段，焙入 presets 前先在这找数。
function applyLightingTune() {
  const preset = LIGHTING_PRESETS[RECIPES[document.getElementById('recipe-select').value]?.lighting];
  if (!preset) return;
  const num = (k) => (params.has(k) ? Number(params.get(k)) : null);
  const apply = (v, fn) => { if (v !== null && Number.isFinite(v)) fn(v); };
  apply(num('hemi'), v => { preset.hemi[2] = v; });
  apply(num('moon'), v => { preset.moon = v; });
  apply(num('fill'), v => { preset.fill = v; });
  apply(num('ba'), v => { preset.bounce[0][0] = v; });
  apply(num('bb'), v => { preset.bounce[1][0] = v; });
  apply(num('glow'), v => { preset.battleGlow[1] = v; });
  apply(num('glowd'), v => { preset.battleGlow[2] = v; });
  apply(num('cf'), v => { preset.centerFill[1] = v; });
  apply(num('cfd'), v => { preset.centerFill[2] = v; });
  apply(num('fire'), v => { preset.fire.base = v; });
  apply(num('fired'), v => { preset.fire.dist = v; });
}

const canvas = document.createElement('canvas');
canvas.id = 'room-canvas';
document.body.appendChild(canvas);

const renderer = new WebGPURenderer({ canvas, antialias: true });
await renderer.init(); // WebGPURenderer 异步初始化（TLA，es2022）
configureMoonShadows(renderer);
const pipeline = new RenderPipeline(renderDimensions(2, 2, 1));

const scene = new THREE.Scene();
window.__scene = scene; // 调试探针：隔离渲染诊断
scene.background = new THREE.Color(0x060a14);
scene.fog = new THREE.Fog(0x060a14, 165, 310); // 战斗雾口径

// 战斗机位（StageManager 世界相机参数 + CAMERA_ZOOM 0.79；与战斗内所见一致）。
// dist 可用 ?dist= 覆盖（观评估）。
const camera = createBaseCamera();
const target = new THREE.Vector3().copy(CAMERA_LOOK_AT);
const base = {
  az: THREE.MathUtils.degToRad(-CAMERA_AZIMUTH),
  el: THREE.MathUtils.degToRad(CAMERA_ELEVATION),
  dist: camera.position.distanceTo(target),
};
const orbit = { target, ...base };
const preview = createBattleRoomPreview(params, updateUrl);

let room = null;
let renderView = null;

function disposeRoom() {
  if (!room) return;
  preview.release();
  pipeline.activate(renderer, null);
  renderView?.dispose();
  renderView = null;
  room.dispose();
  room = null;
}

function build(recipeId, seed, override) {
  disposeRoom();
  applyLightingTune();
  room = composeRoom(recipeId, seed, override);
  preview.show(room);
  const fires = room.placements.filter(p => p.tags.some(t => t === 'lightSource' || t === 'fire'));
  document.getElementById('room-info').textContent =
    `摆位 ${room.placements.length}　火源 ${fires.length}　点光 ${countLights(room.group)}　｜　拖拽旋转 · 滚轮缩放`;
  scene.add(room.group);
  // 特殊色调（grading 契约）：曝光倍率恒生效；tint 走 composer 合成
  // 色调映射：?tm=none|neutral|aces|reinhard 覆盖、?exp= 再乘一档（A/B 用）
  const grading = room.grading;
  const tmMode = params.get('tm') || DEFAULT_TONE_MODE;
  const tmExp = (grading?.exposure ?? 1) * (Number(params.get('exp')) || 1);
  // 雾：配方处方优先（BattleStage 缺省 165/310，火把章需远推），否则战斗缺省
  const fogDef = room.recipe?.fog;
  scene.fog = fogDef
    ? new THREE.Fog(fogDef.color, fogDef.near, fogDef.far)
    : new THREE.Fog(0x060a14, 165, 310);
  if (!params.has('nocomposer')) {
    renderView = pipeline.createRoomView(scene, room, { deferred: params.get('deferred') === '1' });
    if (grading?.tint) renderView.setSceneTint?.(grading.tint);
  }
  pipeline.activate(renderer, { scene, renderView }, camera);
  applyToneMapping(renderer, tmMode, tmExp);
  // bloom 旋钮：?bloom=强度 &bthr=阈值 &bknee=软膝 &brad=半径（缺省不动 = 用烘焙值）
  const knob = (k) => (params.has(k) ? Number(params.get(k)) : undefined);
  renderView?.world?.setBloom({ strength: knob('bloom'), threshold: knob('bthr'), knee: knob('bknee'), radius: knob('brad') });
  window.__ready = false;
}

function countLights(group) {
  let n = 0;
  group.traverse(o => { if (o.isPointLight) n++; });
  return n;
}

function applyCamera() {
  const ce = Math.cos(orbit.el), se = Math.sin(orbit.el);
  camera.position.set(
    orbit.target.x + orbit.dist * ce * Math.sin(orbit.az),
    orbit.target.y + orbit.dist * se,
    orbit.target.z + orbit.dist * ce * Math.cos(orbit.az),
  );
  camera.lookAt(orbit.target);
}

function resize() {
  const limit = renderer.backend?.device?.limits?.maxTextureDimension2D;
  const sizes = renderDimensions(window.innerWidth, window.innerHeight, window.devicePixelRatio, Infinity, limit);
  renderer.setPixelRatio(sizes.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  pipeline.resize(sizes);
}
window.addEventListener('resize', resize);

// ---- 交互：拖拽旋转 + 滚轮缩放 ----
let dragging = false, lastX = 0, lastY = 0;
canvas.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', e => {
  if (!dragging) return;
  preview.orbit();
  orbit.az -= (e.clientX - lastX) * 0.004;
  orbit.el = THREE.MathUtils.clamp(orbit.el + (e.clientY - lastY) * 0.003, 0.1, 1.4);
  lastX = e.clientX; lastY = e.clientY;
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  preview.orbit();
  orbit.dist = THREE.MathUtils.clamp(orbit.dist * (1 + Math.sign(e.deltaY) * 0.08), 60, 520);
}, { passive: false });

// ---- 配方/种子选择 ----
const recipeSelect = document.getElementById('recipe-select');
for (const name of Object.keys(RECIPES)) {
  const opt = document.createElement('option');
  opt.value = name; opt.textContent = name;
  recipeSelect.appendChild(opt);
}
const seedInput = document.getElementById('seed-input');
const requested = params.get('recipe');
const initialFloor = Number(params.get('floor'));
recipeSelect.value = Object.hasOwn(RECIPES, requested) ? requested
  : chapterOf(initialFloor) === 1 ? 'palace' : initialFloor === nextBossFloor(1) ? 'boss' : 'fortress';
seedInput.value = params.get('seed') || '2712';

function updateUrl() {
  const url = new URL(location.href);
  url.searchParams.set('recipe', recipeSelect.value);
  url.searchParams.set('seed', seedInput.value);
  preview.sync(url);
  history.replaceState(null, '', url);
}
function reset() {
  Object.assign(orbit, base);
  if (room) preview.show(room);
  updateUrl();
}
function rebuild(recipe = recipeSelect.value, floor = preview.floor()) {
  recipeSelect.value = recipe;
  const text = seedInput.value.trim() || '2712';
  seedInput.value = text;
  const { seed, override } = preview.prepare(recipe, text, floor);
  build(recipe, seed, override);
  if (document.getElementById('guide-toggle').checked) Object.assign(orbit, base);
  updateUrl();
}
recipeSelect.addEventListener('change', () => rebuild());
document.getElementById('rebuild').addEventListener('click', () => rebuild());
document.getElementById('next-seed').addEventListener('click', () => {
  const current = Number(seedInput.value);
  seedInput.value = String(Number.isSafeInteger(current) ? (current + 1) >>> 0 : 2712);
  rebuild();
});
document.getElementById('camera-reset').addEventListener('click', reset);
seedInput.addEventListener('keydown', e => { if (e.key === 'Enter') rebuild(); });
preview.bind({ rebuild, reset });
resize();
rebuild(recipeSelect.value, initialFloor);
if (Number(params.get('dist'))) {
  preview.orbit();
  orbit.dist = Number(params.get('dist'));
}
window.__gallery = { scene, renderer, camera }; // 调试句柄（Playwright 诊断用）

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  room?.update(dt, null, camera.position);
  applyCamera();
  try { pipeline.draw(dt); }
  finally { flushGpuResources(renderer); }
  window.__ready = true;
});

// 调试探针：隔离渲染诊断（声明全部完成之后）
window.__camera = camera;
window.__THREE = THREE;
window.__roomRef = () => room; // 调试探针：摆位表
