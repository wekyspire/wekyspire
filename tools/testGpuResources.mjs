// 无需浏览器的 GPU 生命周期与故障边界回归。浏览器用 testRenderBrowser / gpuSoak。
import assert from 'node:assert/strict';
import test from 'node:test';
import mitt from 'mitt';
import * as THREE from 'three';
import { StorageBufferAttribute } from 'three/webgpu';
import Info from 'three/src/renderers/common/Info.js';
import '../src/core/content/index.js';
import { createRun, enterBattle, assembleBattle } from '../src/core/run/runFlow.js';
import { createBridge, EventNames } from '../src/bridge/index.js';
import AnimationSequencer from '../src/core/anim/sequencer.js';
import { createCutscenePlayer } from '../src/shell/overlay/cutscenePlayer.js';
import { recordSave } from '../src/shell/saves.js';
import { renderCheckpoint, reloadGame, takeRenderResume } from '../src/shell/renderRecovery.js';
import { CapacityBeadsObject } from '../src/stage/objects/CapacityBeadsObject.js';
import { CardFxLayer } from '../src/stage/objects/CardFxLayer.js';
import { StageManager, renderDimensions } from '../src/stage/StageManager.js';
import { createRenderHealth } from '../src/stage/renderHealth.js';
import { waitForGpuStartup } from '../src/stage/webgpuProbe.js';
import { createRoomRenderContexts, estimateTextureBytes, pruneRetiredBindings } from '../src/stage/threeR185.js';
import { composeRoom } from '../src/stage/scenes/rooms/composeRoom.js';
import { RECIPES } from '../src/stage/scenes/rooms/presets.js';
import { M } from '../src/stage/scenes/kit/materials.js';
import { warmCharBurn } from '../src/stage/fx/charBurn.js';
import { createBloomTargetPool } from '../src/stage/post/bloomTargets.js';
import { RenderFrame } from '../src/stage/pipeline/RenderFrame.js';
import { createRenderTargets } from '../src/stage/pipeline/targets.js';
import { bloomPassFlag, createBloomDepthMaterials, renderBloomOffsetPass, setBloomWriter } from '../src/stage/fx/bloomOffset.js';
import {
  GpuResourceScope, gpuResourceStats, replaceGpuResource, disposeObject3DResources,
  releaseGpuResource, flushGpuResources, flushGpuResourcesNow, pinGpuResource,
} from '../src/stage/gpuResources.js';

function countDisposals(object) {
  let count = 0;
  object.addEventListener('dispose', () => { count++; });
  return () => count;
}

test('换件先换挂再通知，原生 dispose 不拦截，共有资源等最后一个持有者离场', () => {
  const material = new THREE.MeshBasicMaterial();
  const old = new THREE.Texture(), next = new THREE.Texture();
  const count = countDisposals(old);
  const native = countDisposals(material);
  material.map = old;
  old.addEventListener('dispose', () => assert.equal(material.map, next));
  replaceGpuResource(material, 'map', old);
  assert.equal(count(), 0);
  replaceGpuResource(material, 'map', next);
  assert.equal(count(), 1);
  releaseGpuResource(old);
  material.dispose();
  assert.equal(native(), 1);
  const a = new GpuResourceScope('a'), b = new GpuResourceScope('b');
  const shared = countDisposals(next);
  a.own(next);
  b.retain(next);
  a.disposeNow(next);
  a.disposeNow(next);
  a.dispose();
  assert.equal(shared(), 0);
  b.dispose();
  flushGpuResources();
  flushGpuResources();
  assert.equal(shared(), 0);
  flushGpuResources();
  assert.equal(shared(), 1);
  assert.equal(count(), 1);
});

test('作用域退场后到达的替换和子树只回收新件，不再挂回旧舞台', t => {
  const root = new GpuResourceScope('late');
  const owner = { map: root.own(new THREE.Texture()) };
  const before = owner.map, stale = new THREE.Texture(), shared = new THREE.Texture();
  const peer = new GpuResourceScope('peer');
  peer.own(shared);
  const counts = [before, stale, shared].map(countDisposals);
  root.dispose();
  t.mock.method(console, 'warn', () => {});
  root.replace(owner, 'map', stale);
  root.retain(shared);
  const child = root.child('lateChild');
  const mesh = child.create(() => new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial()));
  const geom = countDisposals(mesh.geometry), mat = countDisposals(mesh.material);
  assert.equal(owner.map, before);
  assert.equal(root.size + child.size + root.stats().children.length, 0);
  flushGpuResourcesNow();
  assert.deepEqual(counts.map(get => get()), [1, 1, 0]);
  assert.deepEqual([geom(), mat()], [1, 1]);
  peer.dispose();
  flushGpuResourcesNow();
  assert.equal(counts[2](), 1);
});

test('容量珠只在同一舞台复用几何，换场不会由首场几何的监听器持有旧 UI', () => {
  const slots = [{ type: 'empty' }, { type: 'empty' }, { type: 'mini' }];
  const a = new CapacityBeadsObject(), b = new CapacityBeadsObject();
  a.setValue({ slots });
  b.setValue({ slots });
  const [bead, other, tick] = a.children;
  assert.equal(bead.geometry, other.geometry);
  assert.notEqual(bead.geometry, b.children[0].geometry);
  assert.notEqual(tick.geometry, b.children[2].geometry);
  const counts = [bead, tick, b.children[0]].map(o => countDisposals(o.geometry));
  a.setValue({ slots: slots.slice(0, 1) });
  a.dispose();
  a.dispose();
  flushGpuResourcesNow();
  assert.deepEqual(counts.map(f => f()), [1, 1, 0]);
  b.dispose();
  flushGpuResourcesNow();
  assert.deepEqual(counts.map(f => f()), [1, 1, 1]);
});

test('同一张卡反复开关发光与将弃效果，作用域不再保留已退场的材质和几何', () => {
  const fx = new CardFxLayer();
  const count = fx._gpu.size;
  for (let i = 0; i < 10; i++) {
    fx.setDoomed(true);
    fx.setCondGlow(true);
    fx.setEdgeGlow(true);
    fx.setEdgeGlow(false);
    fx.setCondGlow(false);
    fx.setDoomed(false);
    assert.equal(fx._gpu.size, count);
  }
  fx.dispose();
  flushGpuResourcesNow();
});

test('同一 RT 多次改尺寸都通知后端，最终离场只回收一次', () => {
  const rt = new THREE.WebGLRenderTarget(2, 2);
  const count = countDisposals(rt);
  rt.setSize(1280, 720);
  assert.equal(count(), 1);
  rt.setSize(1920, 1080);
  assert.equal(count(), 2);
  releaseGpuResource(rt);
  flushGpuResources();
  flushGpuResources();
  assert.equal(count(), 2);
  flushGpuResources();
  assert.equal(count(), 3);
  releaseGpuResource(rt);
  flushGpuResourcesNow();
  assert.equal(count(), 3);
});

test('退出释放灯光阴影，摘下灯与旧场景，共享 Sprite 保持可用', () => {
  const scene = new THREE.Scene();
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  light.shadow.map = new THREE.WebGLRenderTarget(8, 8);
  const shadow = countDisposals(light.shadow.map);
  const sprite = new THREE.Sprite();
  const shared = countDisposals(sprite.geometry);
  const mat = countDisposals(sprite.material);
  scene.add(light, light.target, sprite);
  disposeObject3DResources(scene, { detach: false });
  assert.equal(light.parent, null);
  assert.equal(light.target.parent, null);
  assert.equal(scene.children.length, 0);
  assert.equal(shadow(), 0);
  flushGpuResourcesNow();
  assert.deepEqual([shadow(), shared(), mat()], [1, 0, 1]);
});

test('房内材质与模板隔离，焚烧只作用于当场，树和作用域不重复减引用', () => {
  const room = composeRoom('boss', 'test-burn');
  const wood = room.materialForFamily('wood');
  assert(wood && wood !== M.wood);
  warmCharBurn(room.materialForFamily);
  wood.userData._charBurn.uBurn.value = 0.4;
  const other = new GpuResourceScope();
  other.retain(wood);
  const disposed = countDisposals(wood);
  room.dispose();
  room.dispose();
  flushGpuResourcesNow();
  assert.equal(disposed(), 0);
  other.dispose();
  flushGpuResourcesNow();
  assert.equal(disposed(), 1);
  assert.equal(M.wood.userData._charBurn, undefined);
  const next = composeRoom('boss', 'test-burn');
  warmCharBurn(next.materialForFamily);
  assert.equal(next.materialForFamily('wood').userData._charBurn.uBurn.value, 0);
  next.dispose();
  flushGpuResourcesNow();
});

test('全部房间配方拆除后，私有几何、材质与阴影都只释放一次', () => {
  const active = () => { const s = gpuResourceStats(); return s.active - s.pinned; };
  const before = active();
  for (const id of Object.keys(RECIPES)) {
    const room = composeRoom(id, '2712:room:' + id);
    const shadow = room.moonlight.shadow.map = new THREE.WebGLRenderTarget(8, 8);
    const resources = new Set([shadow]);
    room.group.traverse(o => {
      if (o.geometry && !o.isSprite) resources.add(o.geometry);
      if (Array.isArray(o.material)) o.material.forEach(m => resources.add(m));
      else if (o.material) resources.add(o.material);
    });
    const counts = [...resources].map(countDisposals);
    room.update(1 / 60, null, new THREE.Vector3(-100, 60, 150));
    room.dispose();
    room.dispose();
    flushGpuResources();
    flushGpuResources();
    assert.equal(counts[0](), 0, id);
    flushGpuResources();
    assert(counts.every(n => n() === 1), id);
    assert.equal(active(), before, id);
    assert.equal(gpuResourceStats().queued, 0, id);
  }
});

test('r185 异步补图后按当前尺寸估算纹理，不改占位登记值和销毁账目', () => {
  const info = new Info();
  const renderer = { info, backend: { isWebGPUBackend: true } };
  const tex = new THREE.Texture();
  info.createTexture(tex);
  const recorded = info.memory.texturesSize;
  tex.image = { width: 2048, height: 1199 };
  tex.needsUpdate = true;
  assert.equal(estimateTextureBytes(renderer), Math.round(2048 * 1199 * 4 * 1.333));
  assert.equal(info.memory.texturesSize, recorded);
  assert.equal(info.memoryMap.get(tex), recorded);
  renderer.backend.isWebGPUBackend = false;
  assert.equal(estimateTextureBytes(renderer), recorded);
  renderer.backend.isWebGPUBackend = true;
  info.destroyTexture(tex);
  assert.equal(estimateTextureBytes(renderer), 0);
  assert.equal(info.memory.textures, 0);
  assert.equal(estimateTextureBytes(null), undefined);
});

test('r185 世界绘制上下文即使抛错也归还，常驻纹理只移除已注销的绑定组', () => {
  class Contexts {
    get() {}
    dispose() { this.disposed = true; }
  }
  const original = new Contexts(), room = createRoomRenderContexts();
  const tex = new THREE.Texture(), keep = {}, drop = {}, set = new Set([keep, drop]);
  const renderer = {
    backend: { isWebGPUBackend: true }, _renderContexts: original,
    info: { memoryMap: new Map([[tex, 4]]) },
    _textures: new Map([[tex, { bindGroups: set }]]), _bindings: new Map([[keep, {}]]),
  };
  const local = room.draw(renderer, () => renderer._renderContexts);
  assert.notEqual(local, original);
  assert.throws(() => room.draw(renderer, () => {
    assert.equal(renderer._renderContexts, local);
    throw new Error('中断');
  }), /中断/);
  assert.equal(renderer._renderContexts, original);
  room.dispose();
  assert(local.disposed && !original.disposed);
  pruneRetiredBindings(renderer);
  assert.deepEqual([...set], [keep]);
  renderer.backend.isWebGPUBackend = false;
  renderer._bindings.clear();
  pruneRetiredBindings(renderer);
  assert.equal(set.size, 1);
});

test('r185 补收遗漏的顶点和独占存储属性，跳过已删、交错、共享及 pin 属性', () => {
  const attr = () => new THREE.BufferAttribute(new Float32Array(3), 3);
  const pos = attr(), normal = attr(), shared = attr(), pinned = pinGpuResource(attr());
  const view = new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Float32Array(3), 3), 3, 0);
  const storage = new StorageBufferAttribute(new Uint32Array(1), 1);
  const alive = new THREE.BufferGeometry().setAttribute('position', shared);
  const retired = new THREE.BufferGeometry().setAttribute('position', pos)
    .setAttribute('normal', normal).setAttribute('color', shared).setAttribute('custom', pinned)
    .setAttribute('view', view);
  const uploaded = new Set([pos, normal, shared, pinned, view, storage]);
  const listeners = new Map([[alive, true], [retired, true]]);
  const renderer = {
    backend: { isWebGPUBackend: true }, _attributes: uploaded,
    _geometries: { _geometryDisposeListeners: listeners },
  };
  // 首次绘制为阴影，原生监听只删了 position。
  retired.addEventListener('dispose', () => { uploaded.delete(pos); listeners.delete(retired); });
  const a = new GpuResourceScope(), b = new GpuResourceScope();
  a.own(retired);
  a.own(storage);
  b.retain(storage);
  a.dispose();
  flushGpuResourcesNow(renderer);
  assert.deepEqual(uploaded, new Set([shared, pinned, view, storage]));
  b.dispose();
  flushGpuResourcesNow(renderer);
  assert.deepEqual(uploaded, new Set([shared, pinned, view]));
});

test('辉光临时图按尺寸复用、抛错归还、最后使用者离场后释放', () => {
  const pool = createBloomTargetPool();
  const world = pool.acquire(16, 16), ui = pool.acquire(16, 16);
  assert.equal(pool.bytes, 4096);
  const [a, b] = world.use((a, b) => [a, b]);
  const count = countDisposals(a);
  assert.equal(a.depthBuffer, false);
  assert.equal(b.depthBuffer, false);
  assert.throws(() => world.use(() => ui.use(() => {})), /不可用/);
  assert.throws(() => world.use(() => world.release()), /仍在使用/);
  assert.throws(() => world.use(() => Promise.resolve()), /await/);
  assert.equal(ui.use(x => x), a);
  assert.equal(ui.use((x, y) => y), b);
  world.release();
  flushGpuResourcesNow();
  assert.equal(count(), 0);
  ui.release();
  flushGpuResourcesNow();
  assert.equal(count(), 1);
  assert.equal(pool.bytes, 0);
  assert.deepEqual(pool.describe(), []);
  const other = pool.acquire(32, 32);
  pool.dispose();
  assert.throws(() => other.use(() => {}), /不可用/);
  assert.throws(() => pool.acquire(16, 16), /已关闭/);
  flushGpuResourcesNow();
});

test('4K 偏移连同深度一起顺序复用，原始尺寸不同或用途不同必须隔离', () => {
  const pool = createBloomTargetPool();
  const world = pool.acquireOffset(3840, 2160), ui = pool.acquireOffset(3840, 2160);
  assert.equal(pool.bytes, 3840 * 2160 * 12);
  const target = world.use(a => a);
  assert.equal(ui.use(a => a), target);
  assert.equal(target.depthBuffer, true);
  // 3839 与 3840 的半分辨率同为 1920，不能由模糊图的键推断偏移图。
  const smaller = pool.acquireOffset(3839, 2160), blur = pool.acquire(3840, 2160);
  assert.notEqual(smaller.use(a => a), target);
  assert.notEqual(blur.use(a => a), target);
  assert.equal(pool.describe().length, 4);
  const count = countDisposals(target);
  for (const lease of [world, smaller, blur]) lease.release();
  assert.equal(pool.describe().length, 1);
  assert.equal(pool.bytes, 3840 * 2160 * 12);
  pool.dispose();
  ui.release();
  flushGpuResourcesNow();
  assert.equal(count(), 1);
  assert.equal(pool.bytes, 0);
});

test('深度预填和辉光写入分别抛错，恢复相机、灯光、原材质和清屏状态', () => {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  const light = new THREE.PointLight();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()]);
  const original = mesh.material;
  setBloomWriter(mesh);
  scene.add(mesh, light);
  const bg = scene.background = new THREE.Color('red');
  const depthMaterials = createBloomDepthMaterials();
  const depth = depthMaterials.get(original[0]);
  const targets = createRenderTargets('test');
  const output = targets.add('offset', { depth: 'test' });
  const frame = new RenderFrame();
  const count = countDisposals(depth);
  for (const failAt of [1, 2]) {
    let calls = 0, clear = new THREE.Color('blue'), alpha = 0.25;
    const renderer = {
      shadowMap: { autoUpdate: true },
      getRenderTarget: () => null, setRenderTarget() {}, getMRT: () => null, setMRT() {},
      getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
      getClearAlpha: () => alpha, getClearColor: out => out.copy(clear),
      setClearColor: (c, a) => { clear.set(c); alpha = a; },
      render() {
        if (++calls !== failAt) return;
        if (failAt === 1) assert.equal(mesh.material[0], depth);
        if (failAt === 2) assert.equal(bloomPassFlag.value, 1);
        throw new Error('注入绘制异常');
      },
    };
    assert.throws(() => frame.run(renderer, f => {
      renderBloomOffsetPass(f, output, scene, cam, { prefix: 'test', depthMaterials });
    }), /注入绘制异常/);
    assert.equal(frame.failedPass, failAt === 1 ? 'test.depth' : 'test.offset');
    assert.equal(mesh.material, original);
    assert.equal(scene.background, bg);
    assert.equal(renderer.shadowMap.autoUpdate, true);
    assert.deepEqual([cam.layers.mask, light.layers.mask, bloomPassFlag.value, clear.getHex(), alpha], [1, 1, 0, 255, 0.25]);
  }
  depthMaterials.dispose();
  targets.dispose();
  disposeObject3DResources(scene);
  flushGpuResourcesNow();
  assert.equal(count(), 1);
});

test('设备丢失只处理当前设备一次，校验错误与显存不足分开报告', async () => {
  function fakeDevice() {
    const device = new EventTarget();
    device.lost = new Promise(resolve => { device.lose = resolve; });
    device.error = error => device.dispatchEvent(Object.assign(new Event('uncapturederror'), { error }));
    return device;
  }
  const reports = [];
  const monitor = () => createRenderHealth({ sample: () => ({ n: 1 }), onFailure: r => reports.push(r) });
  const health = monitor(), old = fakeDevice(), device = fakeDevice();
  health.observe(old);
  health.observe(device);
  old.lose({ reason: 'destroyed' });
  await Promise.resolve();
  for (let n = 0; n < 70; n++) health.frame(n * 1001);
  device.error(new Error('校验'));
  device.error(new Error('校验'));
  assert.equal(reports.length, 0);
  const live = health.snapshot();
  assert.equal(live.kind, 'live');
  live.frames.length = 0;
  device.lose({ reason: 'unknown', message: '重置' });
  await Promise.resolve();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].kind, 'device');
  assert.equal(reports[0].frames.length, 60);
  assert.equal(reports[0].errors[0].count, 2);
  assert.equal(reports[0].reason, 'unknown');
  health.fail('frames', new Error());
  const second = monitor(), next = fakeDevice();
  class GPUOutOfMemoryError extends Error {}
  second.observe(next);
  next.error(new GPUOutOfMemoryError('显存不足'));
  next.lose({ reason: 'unknown' });
  const third = monitor(), last = fakeDevice();
  third.observe(last);
  third.dispose();
  last.lose({ reason: 'destroyed' });
  await Promise.resolve();
  assert.deepEqual(reports.map(r => r.kind), ['device', 'memory']);
});

function withGlobals(t, globals) {
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
}

test('故障恢复只读有效层首档，标记只用一次，换档和禁用存储均不自动续局', t => {
  const disk = new Map();
  let reloads = 0;
  withGlobals(t, {
    localStorage: { getItem: k => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, v) },
    location: { href: 'http://localhost/?save=old&moonq=low', reload() { reloads++; } },
    history: { state: { keep: true }, replaceState(s, _, url) {
      this.state = structuredClone(s);
      if (url) location.href = url.href;
    } },
  });
  const run = createRun({ seed: 2712 });
  run.debugMode = true;
  recordSave(run);
  const checkpoint = renderCheckpoint(run);
  assert.equal(checkpoint.mode, 'debug');
  reloadGame(checkpoint);
  assert.equal(reloads, 1);
  const params = new URL(location.href).searchParams;
  assert(!params.has('save') && params.get('debug') === '1' && params.get('moonq') === 'low');
  assert.equal(takeRenderResume().seed, run.seed);
  assert.equal(takeRenderResume(), undefined);
  assert.deepEqual(history.state, { keep: true });
  reloadGame(checkpoint);
  const key = 'wekyspire:save:debug', save = JSON.parse(disk.get(key));
  disk.set(key, JSON.stringify({ ...save, savedAt: save.savedAt + 1 }));
  assert.equal(takeRenderResume(), null);
  assert.equal(takeRenderResume(), undefined);
  localStorage.getItem = () => { throw new Error('存储受限'); };
  assert.equal(renderCheckpoint(run), null);
});

// 用可控时钟让秒级定时器正常运行，同时完全不派发新动画帧。
function renderClock(t) {
  let ms = 0, focused = true;
  const intervals = new Set();
  t.mock.method(performance, 'now', () => ms);
  t.mock.method(globalThis, 'setInterval', fn => { intervals.add(fn); return fn; });
  t.mock.method(globalThis, 'clearInterval', fn => intervals.delete(fn));
  withGlobals(t, {
    document: { hidden: false, visibilityState: 'visible', hasFocus: () => focused },
    location: { search: '' }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  return {
    intervals,
    focus(value) { focused = value; },
    advance(seconds, step = 1) {
      for (let i = 0; i < seconds; i += step) {
        ms += step * 1000;
        for (const fn of intervals) fn();
      }
    },
  };
}

test('启动等待仅计算连续前台时间，适配器或渲染器无响应都有重试出口', async t => {
  const clock = renderClock(t);
  assert.equal(await waitForGpuStartup(Promise.resolve(1), 'adapter'), 1);
  assert.equal(clock.intervals.size, 0);
  const waiting = waitForGpuStartup(new Promise(() => {}), 'adapter');
  clock.focus(false);
  clock.advance(45);
  clock.focus(true);
  clock.advance(29);
  clock.advance(240, 240);
  clock.advance(29);
  await Promise.resolve();
  assert.equal(clock.intervals.size, 1);
  clock.advance(1);
  await assert.rejects(waiting, { reason: 'adapter-timeout' });
  assert.equal(clock.intervals.size, 0);
  const reports = [];
  t.mock.method(console, 'error', () => {});
  const manager = new StageManager({
    createRenderer: () => ({ init: () => new Promise(() => {}), dispose() {} }),
    onRenderFailure: report => reports.push(report),
  });
  const ready = manager.attach({});
  clock.advance(30);
  await ready;
  manager.start();
  assert.equal(manager._running, false);
  assert.equal(clock.intervals.size, 0);
  assert.equal(reports[0].kind, 'init');
  assert.equal(reports[0].reason, 'renderer-timeout');
  manager.dispose();
});

test('故障清理抛错也要报告原始故障，卸载后预热回调不能重新挂台', async t => {
  renderClock(t);
  const check = progressTest(), reports = [];
  t.mock.method(console, 'error', () => {});
  let disposed = 0;
  const manager = new StageManager({
    createRenderer: () => ({ init: async () => {}, backend: { device: check.device }, dispose() { disposed++; } }),
    onRenderFailure: report => reports.push(report),
  });
  await manager.attach({});
  manager.setStage({ name: 'warm', renderView: { dispose() { throw new Error('清理失败'); } } });
  manager.start();
  manager._health.fail('device', { reason: 'unknown', message: '设备异常' });
  assert.equal(reports.length, 1);
  assert.equal(reports[0].message, '设备异常');
  assert.equal(manager._running, false);
  check.health.dispose();
  manager.dispose();
  manager.dispose();
  assert.equal(disposed, 1);
  const late = new StageManager();
  late.dispose();
  late.setStage({ name: 'boot-warmup' });
  assert.equal(late.stage, null);
  assert.equal(late.getPipelineInfo().kind, 'idle');
});

test('舞台独立检查前台停顿，停止、标题页与失焦期间不查 GPU，故障后不再计时', async t => {
  const clock = renderClock(t);
  const check = progressTest();
  const reports = [];
  t.mock.method(console, 'error', () => {});
  const manager = new StageManager({
    createRenderer: () => ({ init: async () => {}, backend: { device: check.device }, dispose() {} }),
    onRenderFailure: report => reports.push(report),
  });
  await manager.attach({});
  manager.start();
  clock.advance(50);
  manager.setStage({ name: 'battle' });
  clock.focus(false);
  clock.advance(50);
  manager.stop();
  clock.focus(true);
  clock.advance(20);
  assert.equal(check.probes(), 0);
  assert.equal(clock.intervals.size, 0);
  manager.start();
  clock.advance(16);
  assert.equal(reports[0].kind, 'stall');
  assert.equal(reports[0].frames.at(-1).stage, 'battle');
  assert.equal(check.probes(), 1);
  assert.equal(clock.intervals.size, 0);
  assert.equal(manager._running, false);
  check.health.dispose();
  manager.dispose();
});

function progressTest() {
  let probes = 0, resolve, reject;
  const device = Object.assign(new EventTarget(), {
    lost: new Promise(() => {}),
    queue: { onSubmittedWorkDone() {
      probes++;
      return new Promise((ok, fail) => { resolve = ok; reject = fail; });
    } },
  });
  const reports = [];
  const health = createRenderHealth({ sample: () => ({}), onFailure: report => reports.push(report) });
  health.observe(device);
  function poll(from, to, foreground = true) {
    for (let i = from; i <= to; i++) health.checkProgress(i * 1000, foreground);
  }
  return { health, poll, reports, device, probes: () => probes, ack: () => resolve(), abort: err => reject(err) };
}

test('正常绘制不查询队列，只有持续前台无帧且探测也挂起才报告一次停顿', async () => {
  const t = progressTest();
  for (let i = 0; i < 30; i++) { t.health.frame(i * 1000); t.poll(i, i); }
  assert.equal(t.probes(), 0);
  t.poll(30, 43);
  assert.equal(t.probes(), 1);
  assert.equal(t.reports.length, 0);
  assert.equal(t.health.snapshot().stall.queue, 'pending');
  t.poll(44, 60);
  t.ack();
  await Promise.resolve();
  assert.equal(t.reports.length, 1);
  assert.equal(t.reports[0].kind, 'stall');
  assert.equal(t.reports[0].lastGoodFrame, 29000);
  assert.deepEqual(t.reports[0].stall, { noFrameMs: 15000, probeMs: 12000, queue: 'pending' });
});

test('后台、休眠、长任务和恢复出帧打断观察，未完成的探测不会堆积', async () => {
  const t = progressTest();
  t.poll(0, 60, false);
  assert.equal(t.probes(), 0);
  t.poll(61, 74);
  t.poll(75, 80, false);
  t.poll(81, 94);
  t.poll(400, 413);
  t.health.frame(413010);
  t.poll(414, 427);
  assert.equal(t.probes(), 1);
  t.ack();
  await Promise.resolve();
  t.poll(428, 500);
  assert.equal(t.reports.length, 0);
  assert.equal(t.probes(), 1);
  assert.equal(t.health.snapshot().stall.queue, 'complete');
  t.health.frame(501000);
  assert.equal(t.health.snapshot().stall, undefined);
  t.poll(502, 506);
  t.abort(new Error('模拟 GPU 调用被拒绝'));
  await Promise.resolve();
  t.poll(507, 530);
  assert.equal(t.health.snapshot().errors.at(-1).type, 'queue');
  assert.equal(t.reports.length, 0);
  t.health.dispose();
});

test('偶发异常不停止，连续三帧异常才进入恢复', () => {
  const health = createRenderHealth({ sample: () => ({}), onFailure() {} });
  const err = new Error('渲染失败');
  health.frame(1, err);
  health.frame(2);
  health.frame(3, err);
  health.frame(4, err);
  assert.equal(health.failure, null);
  health.frame(5, err);
  assert.equal(health.failure.kind, 'frames');
  assert.equal(health.failure.frameErrors, 4);
  assert.equal(health.failure.lastGoodFrame, 2);
});

test('世界链不超过 CSS 与画布实际像素，UI 仍保留高 DPI', () => {
  const big = renderDimensions(3840, 2160, 1, 1080);
  assert.deepEqual([big.drawWidth, big.drawHeight, big.world.width, big.world.height], [1920, 1080, 1920, 1080]);
  const small = renderDimensions(1280, 720, 2);
  assert.deepEqual([small.drawWidth, small.drawHeight, small.world.width, small.world.height], [2560, 1440, 1280, 720]);
  const odd = renderDimensions(1365, 768, 1.25);
  assert.equal(odd.drawWidth, 1706);
  const limited = renderDimensions(5120, 2880, 2, Infinity, 8192);
  assert.deepEqual([limited.drawWidth, limited.drawHeight], [8192, 4608]);
});

test('切幕中途清队列，过期的计时器不能换台或关闭下一场的黑幕', async () => {
  const seq = new AnimationSequencer({ bus: mitt(), finishedEvent: 'finished' });
  const resumes = [];
  const player = createCutscenePlayer({
    sequencer: seq,
    sleep: () => new Promise(resolve => resumes.push(resolve)),
  });
  const advance = async () => { resumes.shift()(); await Promise.resolve(); };
  const cancel = () => { seq.cancelAll(); player.resetAfterCancel(); };
  let swaps = 0;
  void player.sceneTransition(() => { swaps++; });
  await advance();
  assert.equal(player.wipe.state.phase, 'cover');
  cancel();
  assert.equal(player.state.mode, 'idle');
  assert.equal(player.wipe.state.active, false);
  void player.sceneTransition();
  await advance(); // 第一次切幕的旧计时器
  assert.equal(swaps, 0);
  assert.equal(player.wipe.state.phase, 'enter');
  cancel();
  await advance();
  assert.equal(player.wipe.state.active, false);
  assert.equal(player.wipe.state.phase, null);
  assert.equal(seq.pendingCount, 0);
});

test('同一战斗总线跨场复用，离场只移除本场同步监听', () => {
  const bus = mitt(), event = EventNames.ANIMATION_INSTRUCTION_FINISHED;
  const sequencer = new AnimationSequencer({ bus, finishedEvent: event });
  const before = bus.all.get(event).length;
  for (let i = 1; i <= 3; i++) {
    const run = createRun({ seed: i });
    enterBattle(run);
    const bridge = createBridge({ runState: run, ...assembleBattle(run), frontendBus: bus, sequencer });
    assert.equal(bus.all.get(event).length, before + 1);
    bridge.dispose();
    bridge.dispose();
    assert.equal(bus.all.get(event).length, before);
  }
});
