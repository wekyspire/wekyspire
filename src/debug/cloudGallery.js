// /cloudGallery.html?floor=47。复用实机的楼层外观、天气和射线步进，支持自由机位对照。
import * as THREE from 'three';
import { createGalleryFrame } from './galleryFrame.js';
import { WebGPURenderer } from 'three/webgpu';
import { TOWER_TOTAL_FLOORS } from '../core/run/towerLayout.js';
import { CAMERA_FOV } from '../stage/StageManager.js';
import {
  buildTowerWilderness, towerFacingY, towerCameraPose, towerStormLevel,
  TOWER_X, TOWER_Z, TOWER_BASE_Y, TOWER_FLOOR_HEIGHT as GAP,
} from '../stage/scenes/towerWilderness.js';
import { buildTowerFacade } from '../stage/scenes/towerFacade.js';

const params = new URLSearchParams(location.search);

const canvas = document.createElement('canvas');
canvas.id = 'cloud-canvas';
document.body.appendChild(canvas);

const renderer = new WebGPURenderer({ canvas, antialias: true });
await renderer.init(); // WebGPURenderer 异步初始化（TLA，es2022）
const drawFrame = createGalleryFrame(renderer);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
window.__scene = scene; // 调试探针：隔离渲染诊断

const tower = new THREE.Group();
tower.position.set(TOWER_X, TOWER_BASE_Y, TOWER_Z);
tower.rotation.y = towerFacingY();
scene.add(tower);
const facade = buildTowerFacade(tower, GAP);
const floorInput = document.getElementById('floor');
floorInput.max = TOWER_TOTAL_FLOORS;
let floor = 1;
const wild = buildTowerWilderness();
scene.add(wild.group);
scene.fog = wild.fog;
window.__clouds = wild.clouds; // 控制台探针：clouds.params / syncParams()
window.__wild = wild;          // 控制台探针：环境件（雾/雪盒/穹顶/灯）
window.__renderer = renderer;  // 控制台探针：像素回读复渲染用

const camera = new THREE.PerspectiveCamera(Number(params.get('fov')) || CAMERA_FOV, 1, 0.1, 2000);
window.__camera = camera; // 控制台探针：像素回读复渲染用

// ---- 自由轨道相机（roomGallery 同范式 + 高度自由：云层是"高度"的艺术）----
const orbit = { az: -0.59, el: 0.12, dist: 120, target: new THREE.Vector3(0, -20, 0) };
function applyCamera() {
  const { az, el, dist, target } = orbit;
  camera.position.set(
    target.x + Math.sin(az) * Math.cos(el) * dist,
    target.y + Math.sin(el) * dist,
    target.z + Math.cos(az) * Math.cos(el) * dist,
  );
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}
function preset(value) {
  floor = THREE.MathUtils.clamp(Math.round(value) || 1, 1, TOWER_TOTAL_FLOORS);
  floorInput.value = floor;
  document.getElementById('floor-value').textContent = String(floor);
  const pose = towerCameraPose({ towerY: TOWER_BASE_Y + (floor - 0.5) * GAP });
  const delta = pose.position.clone().sub(pose.lookAt);
  orbit.target.copy(pose.lookAt);
  orbit.dist = delta.length();
  orbit.az = Math.atan2(delta.x, delta.z);
  orbit.el = Math.asin(delta.y / orbit.dist);
  wild.setStormLevel(towerStormLevel(floor), floor);
  for (const refresh of controls) refresh();
  applyCamera();
}
floorInput.oninput = () => preset(Number(floorInput.value));
for (const [key, f] of Object.entries({ under: 1, inside: 23, mist: 47, above: 65 })) {
  document.getElementById('preset-' + key).onclick = () => preset(f);
}
document.getElementById('preset-tower').onclick = () => preset(floor);

// ---- 拖拽/滚轮 ----
let dragging = false;
let px = 0, py = 0;
canvas.addEventListener('pointerdown', (e) => { dragging = true; px = e.clientX; py = e.clientY; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', () => { dragging = false; });
canvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  orbit.az -= (e.clientX - px) * 0.005;
  orbit.el = Math.min(1.45, Math.max(-1.45, orbit.el + (e.clientY - py) * 0.005));
  px = e.clientX; py = e.clientY;
  applyCamera();
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.shiftKey) orbit.target.y += e.deltaY * 0.05; // 升降：探云板上下
  else orbit.dist = Math.min(600, Math.max(6, orbit.dist * (1 + e.deltaY * 0.001)));
  applyCamera();
}, { passive: false });

// ---- 调参 knob（直接落 clouds.params + syncParams / 雪花 uniforms）----
const KNOBS = [
  ['coverage', '覆盖度', 0, 1, 0.01],
  ['density', '消光密度', 0, 0.4, 0.001],
  ['opacity', '云层不透明度', 0, 1, 0.01],
  ['scale', 'worley单元尺度', 20, 140, 1],
  ['stepSize', '步长', 2, 20, 0.5],
  ['steps', '步数上限', 8, 64, 1],
  ['haze', '云雾等效密度', 0, 0.012, 0.0002],
  ['underShade', '云下压暗', 0.3, 1, 0.02],
  ['sun', '银边强度', 0, 2, 0.05],
  ['windX', '风x', -20, 20, 0.5],
  ['windZ', '风z', -20, 20, 0.5],
  ['detailAmt', '细节侵蚀', 0, 1, 0.05],
  ['detailFreq', '侵蚀频率', 0.02, 0.4, 0.01],
  ['warpAmt', '域扭曲幅度', 0, 40, 1],
  ['warpFreq', '扭曲频率', 0.005, 0.12, 0.001],
  ['gustBoost', '云内阵风', 1, 5, 0.1],
  ['innerStep', '云内步长倍率', 0.2, 1, 0.05],
  ['lanternIntensity', '测试灯强度', 0, 150, 5],
  ['lanternDist', '测试灯距离', 5, 80, 1],
  ['nearFadeStart', '近机减淡起点', 0, 30, 1],
  ['nearFadeEnd', '近机减淡终点', 10, 120, 5],
  ['nearFadeAmt', '近场残余密度', 0, 1, 0.05],
  ['timeScale', '时间倍率', 0, 6, 0.1],
];
const knobs = document.getElementById('cloud-knobs');
const state = { timeScale: 1 };
const controls = [];
function knob([key, label, min, max, step], get, set) {
  const row = document.createElement('label');
  const val = document.createElement('span');
  val.className = 'val';
  row.append(label + ' ');
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min, max, step });
  controls.push(() => { input.value = get(key); val.textContent = ' ' + input.value; });
  input.oninput = () => {
    set(key, Number(input.value));
    val.textContent = ' ' + input.value;
  };
  row.append(input, val);
  knobs.append(row);
}
for (const spec of KNOBS) {
  knob(spec, key => wild.clouds.params[key] ?? state[key], (key, v) => {
    if (key === 'timeScale') state.timeScale = v;
    else { wild.clouds.params[key] = v; wild.clouds.syncParams(); }
  });
}
for (const spec of [
  ['uOpacity', '雨雪浓度', 0, 1, 0.01],
  ['uFall', '下落速度', 0, 40, 0.1],
  ['uSize', '雨雪宽度', 0, 0.24, 0.001],
  ['uStormAmt', '雨雪拉伸', 0, 1, 0.05],
]) {
  knob(spec, key => wild.precipitation[key].value,
    (key, v) => { wild.precipitation[key].value = v; });
}

// ---- 主循环 ----
let last = performance.now();
let fpsAcc = 0, fpsN = 0, fpsTimer = 0;
const info = document.getElementById('cloud-info');
function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  wild.setAnchorY(orbit.target.y, camera);
  wild.update(dt * state.timeScale);
  facade.update(dt * state.timeScale, floor, TOWER_TOTAL_FLOORS, wild.weather);
  const lantern = wild.clouds.params.lanternIntensity > 0 ? null : facade.lantern;
  drawFrame({ scene, camera, world: wild.clouds, lantern });
  window.__ready = true;
  fpsAcc += dt; fpsN += 1; fpsTimer += dt;
  if (fpsTimer > 0.5) {
    info.textContent = `fps ${Math.round(fpsN / fpsAcc)} ｜ RT ${(renderer.getDrawingBufferSize(new THREE.Vector2()).x / 4) | 0}×${(renderer.getDrawingBufferSize(new THREE.Vector2()).y / 4) | 0}`;
    fpsAcc = 0; fpsN = 0; fpsTimer = 0;
  }
  requestAnimationFrame(tick);
}

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  wild.clouds.resize(size.x, size.y);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
preset(Number(params.get('floor')) || 1);
requestAnimationFrame(tick);
