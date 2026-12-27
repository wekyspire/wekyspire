// 无浏览器也能跑真实的场景链和 Three 对象。只替换最后的 GPU 调用，按提交顺序注入故障。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { RenderFrame } from '../src/stage/pipeline/RenderFrame.js';
import { RenderPipeline } from '../src/stage/pipeline/RenderPipeline.js';
import { createRenderTargets } from '../src/stage/pipeline/targets.js';
import { renderDimensions } from '../src/stage/StageManager.js';
import { flushGpuResourcesNow, gpuResourceStats } from '../src/stage/gpuResources.js';
import { bloomPassFlag, setBloomWriter } from '../src/stage/fx/bloomOffset.js';
import { buildTowerClouds } from '../src/stage/scenes/towerClouds.js';
import { createParticlePool } from '../src/stage/fx/gpu/particlePool.js';
import { defineParticleType, releaseParticleType } from '../src/stage/fx/gpu/particleTypes.js';

class Recorder {
  constructor() {
    this.calls = [];
    this.backend = { isWebGPUBackend: true };
    this.shadowMap = { enabled: true, autoUpdate: true };
    this.color = new THREE.Color(0x102030);
    this.alpha = 0.7;
    this.autoClear = this.autoClearDepth = this.autoClearColor = this.autoClearStencil = false;
    this.setRenderTarget('external', 2, 3);
    this.setMRT('outer');
  }

  getRenderTarget() { return this.target; }
  getActiveCubeFace() { return this.face; }
  getActiveMipmapLevel() { return this.mip; }
  setRenderTarget(rt, face = 0, mip = 0) { Object.assign(this, { target: rt, face, mip }); }
  getMRT() { return this.mrt; }
  setMRT(mrt) { this.mrt = mrt; }
  getClearColor(out) { return out.copy(this.color); }
  getClearAlpha() { return this.alpha; }
  setClearColor(c, a) { this.color.set(c); this.alpha = a; }
  compute(nodes) { this.record({ nodes }); }
  render(scene, camera) {
    this.record({
      mask: camera.layers.mask, target: this.target, mrt: this.mrt, shadow: this.shadowMap.autoUpdate,
      alpha: this.alpha, clear: this.autoClear, color: this.autoClearColor, depth: this.autoClearDepth,
      background: scene.background, flag: bloomPassFlag.value,
    });
  }
  record(call) {
    this.calls.push(call);
    if (this.calls.length === this.failAt) throw new Error('注入失败');
  }
  assertRestored() {
    assert.deepEqual([this.target, this.face, this.mip, this.mrt], ['external', 2, 3, 'outer']);
    assert.deepEqual([this.autoClear, this.autoClearColor, this.autoClearDepth, this.autoClearStencil],
      [false, false, false, false]);
    assert.deepEqual([this.color.getHex(), this.alpha, this.shadowMap.autoUpdate], [0x102030, 0.7, true]);
  }
}

const size = renderDimensions(320, 180, 1);
const camera = new THREE.PerspectiveCamera(24, 16 / 9, 0.1, 1000);
const uiCamera = new THREE.OrthographicCamera();
const dt = 1 / 60;

test('舞台不取渲染器，目标创建和帧提交各只有一个入口，禁止改写原型兜底', () => {
  const root = fileURLToPath(new URL('../src/stage/', import.meta.url));
  for (const entry of readdirSync(root, { recursive: true })) {
    if (!entry.endsWith('.js')) continue;
    const file = entry.replaceAll('\\', '/');
    const code = readFileSync(join(root, entry), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    assert.doesNotMatch(code, /\.prototype\.(dispose|destroy)\s*=/, file);
    if (file !== 'pipeline/targets.js') {
      assert.doesNotMatch(code, /new\s+(THREE\.)?(WebGL)?RenderTarget\s*\(/, file);
    }
    if (file !== 'pipeline/RenderFrame.js') {
      assert.doesNotMatch(code, /\.(setRenderTarget|setMRT|clearDepth)\s*\(|\b(renderer|_renderer|r)\.(render|compute)\s*\(|\.autoClear\s*=/, file);
    }
    if (file.startsWith('stages/')) assert.doesNotMatch(code, /\b(_renderer|composeScene|composeResize)\b/, file);
  }
});

test('目标只在尺寸变化时重建，拒绝跨帧偷读、采写别名、无底叠画和离场目标', () => {
  const renderer = new Recorder();
  const targets = createRenderTargets('check');
  const a = targets.add('a', { depth: 'sampled' });
  const b = targets.add('b', { depth: 'sampled' });
  assert.notEqual(a.depthTexture, b.depthTexture);
  assert.equal(targets.resize(512, 256), true);
  assert.equal(targets.resize(512, 256), false);
  const scene = new THREE.Scene();
  const frame = new RenderFrame();
  const run = submit => frame.run(renderer, submit);
  run(f => f.draw('first', a, scene, camera));
  assert.throws(() => run(f => f.draw('bad', b, scene, camera, { reads: [a] })), /尚未写入/);
  assert.throws(() => run(f => f.draw('bad', b, scene, camera, { reads: [b] })), /同时采样/);
  assert.throws(() => run(f => f.draw('bad', null, scene, camera, { load: 'depth' })), /未初始化/);
  assert.throws(() => run(f => f.draw('bad', b, scene, camera, { history: b })), /历史/);
  assert.throws(() => run(() => run(() => {})), /嵌套/);
  assert.throws(() => run(() => Promise.resolve()), /await/);
  targets.dispose();
  assert.throws(() => run(f => f.draw('bad', b, scene, camera)), /已离场/);
  assert.throws(() => targets.resize(1, 1), /已关闭/);
  assert.equal(renderer.calls.length, 1);
  renderer.assertRestored();
  flushGpuResourcesNow();
});

function makeRoom(deferred = false) {
  const r = new Recorder();
  const pipeline = new RenderPipeline(size);
  const scene = new THREE.Scene(), uiScene = new THREE.Scene();
  scene.background = new THREE.Color('red');
  const group = new THREE.Group();
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
  group.add(wall);
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  light.shadow.map = { depthTexture: new THREE.DepthTexture(4, 4) };
  const writer = new THREE.Mesh(), card = new THREE.Mesh();
  setBloomWriter(writer);
  setBloomWriter(card);
  scene.add(group, light, writer);
  uiScene.add(card);
  const material = wall.material;
  const renderView = pipeline.createRoomView(scene, { group, moonlight: light }, { deferred });
  const stage = { scene, uiScene, renderView };
  pipeline.activate(r, stage, camera, uiCamera);
  function draw(failAt) {
    r.calls.length = 0;
    r.failAt = failAt;
    pipeline.draw(dt);
    return pipeline.describe().passes;
  }
  function dispose() {
    pipeline.dispose();
    renderView.dispose();
    assert.equal(wall.material, material);
    assert.equal(wall.layers.mask, 1);
    assert.equal(light.layers.mask, 1);
    flushGpuResourcesNow();
  }
  return { r, pipeline, renderView, scene, light, writer, card, draw, dispose };
}

const roomPasses = [
  'room.march', 'room.light', 'room.depth', 'room.offset',
  'room.bright', 'room.blurX', 'room.blurY', 'room.composite',
];
const uiPasses = ['ui.color', 'ui.offset', 'ui.bright', 'ui.blurX', 'ui.blurY', 'ui.composite'];

for (const deferred of [false, true]) {
  test((deferred ? '延迟' : '前向') + '房间逐步抛错，恢复渲染状态，整帧成功才提交时域历史', () => {
    const base = gpuResourceStats().active;
    const { r, pipeline, renderView, scene, light, writer, draw, dispose } = makeRoom(deferred);
    const world = renderView.world;
    const passes = [
      ...(deferred ? ['deferred.gbuffer', 'deferred.cull', 'deferred.light', 'deferred.forward'] : ['room.color']),
      ...roomPasses, ...uiPasses,
    ];
    const background = scene.background, material = writer.material, lightMask = light.layers.mask;
    assert.deepEqual(draw(), passes);
    const call = name => r.calls[passes.indexOf(name)];
    const depth = call('room.depth'), offset = call('room.offset');
    assert.equal(offset.target.texture.format, THREE.RGBAFormat);
    assert.equal(call('ui.offset').target, offset.target);
    assert.equal(call('ui.offset').depth, true);
    assert.equal(depth.target, offset.target);
    assert.equal(depth.mask, deferred ? 1 | call('deferred.gbuffer').mask : 1);
    assert.deepEqual([depth.clear, depth.depth, depth.alpha, offset.clear, offset.depth, offset.flag],
      [true, true, 0, false, false, 1]);
    assert.equal(offset.background, null);
    assert.equal(offset.shadow, false);
    assert.equal(call('room.bright').target, call('ui.bright').target);
    assert.equal(call('ui.composite').clear, false);
    if (deferred) {
      assert.ok(call('deferred.gbuffer').mrt);
      assert.equal(call('deferred.cull').nodes.count, 20 * 12);
      assert.equal(call('deferred.light').mrt, null);
      assert.equal(call('deferred.forward').clear, false);
    }

    const { historyRead, historyWrite } = world.debugRts();
    for (let i = 0; i < passes.length; i++) {
      assert.throws(() => draw(i + 1), /注入失败/);
      const info = pipeline.describe();
      assert.equal(info.failedPass, passes[i]);
      assert.deepEqual(info.passes, passes.slice(0, i));
      assert.equal(world.debugRts().historyRead, historyRead);
      r.assertRestored();
      assert.equal(writer.material, material);
      assert.equal(scene.background, background);
      assert.deepEqual([light.layers.mask, camera.layers.mask, uiCamera.layers.mask, bloomPassFlag.value],
        [lightMask, 1, 1, 0]);
    }
    assert.deepEqual(draw(), passes);
    assert.equal(world.debugRts().historyRead, historyWrite);
    assert.equal(world._uniforms.tHistory.value, historyRead.texture);
    assert.equal(world._uniforms.frame.value, 2);
    pipeline.resize(renderDimensions(960, 540, 2, 720));
    pipeline.setQuality('low');
    draw();
    assert.equal(world._uniforms.emaAlpha.value, 1);
    assert.equal(world.debugRts().historyRead.width, 360);
    assert.equal(pipeline.describe().targets.find(t => t.name === 'ui.color').width, 1280);
    if (deferred) {
      pipeline.resize(renderDimensions(7680, 4320, 1));
      draw();
      const find = name => pipeline.describe().targets.find(t => t.name === name);
      assert.equal(call('deferred.cull').nodes.count, 256 * 144);
      assert.equal(find('room.color').width, 4096);
      assert.equal(find('deferred.gbuffer').width, 4096);
      assert.equal(find('room.lit').height, 2304);
      assert.equal(find('ui.color').width, 7680);
    }
    dispose();
    assert.equal(gpuResourceStats().active, base);
  });
}

test('延迟房间首次缺少阴影图时保留场景色，阴影就绪后开始积累月光', () => {
  const { renderView, light, draw, dispose } = makeRoom(true);
  const shadow = light.shadow.map;
  light.shadow.map = null;
  const first = draw();
  assert(first.includes('deferred.light') && first.includes('room.composite'));
  assert(!first.includes('room.march') && !first.includes('room.direct'));
  light.shadow.map = shadow;
  assert(draw().includes('room.march'));
  assert.equal(renderView.world._uniforms.emaAlpha.value, 1);
  dispose();
});

test('无辉光写入件时不绘制偏移，阴影关闭走直绘，UI 开关回收临时图', () => {
  const { r, pipeline, writer, card, light, draw, dispose } = makeRoom();
  writer.visible = false;
  card.geometry.setDrawRange(0, 0);
  assert.equal(draw().some(p => p.endsWith('.offset') || p.endsWith('.depth')), false);
  light.castShadow = false;
  pipeline.setUiPost(false);
  assert.deepEqual(draw(), ['room.direct', 'ui.direct']);
  assert.deepEqual([r.calls[1].clear, r.calls[1].color, r.calls[1].depth], [true, false, true]);
  pipeline.setUiPost(true);
  card.geometry.setDrawRange(0, Infinity);
  assert.deepEqual(draw(), ['room.direct', ...uiPasses]);
  dispose();
  assert.equal(pipeline.describe().bloomPoolBytes, 0);
});

test('地图云层、透视层牌、正交 UI 顺序固定，退回菜单清空屏幕链', () => {
  const base = gpuResourceStats().active;
  const r = new Recorder(), pipeline = new RenderPipeline(size);
  const released = [];
  r._renderLists = { lists: { delete: pair => released.push(pair) } };
  const world = buildTowerClouds();
  const stage = {
    scene: new THREE.Scene(), uiScene: new THREE.Scene(),
    renderView: { kind: 'tower', world, overlay: new THREE.Scene() },
  };
  pipeline.activate(r, stage, camera, uiCamera);
  pipeline.draw(dt);
  const info = pipeline.describe();
  assert.deepEqual(info.passes, [
    'tower.color', 'tower.march', 'tower.blurX', 'tower.blurY', 'tower.composite', 'tower.markers',
    'ui.color', 'ui.bright', 'ui.blurX', 'ui.blurY', 'ui.composite',
  ]);
  const marker = r.calls[5];
  assert.deepEqual([marker.target, marker.color, marker.depth], [null, false, true]);
  assert.equal(info.targets.find(t => t.name === 'tower.cloud').width, 80);
  pipeline.activate(r, null);
  assert.deepEqual(released, [[stage.scene, camera], [stage.renderView.overlay, camera], [stage.uiScene, uiCamera]]);
  const before = r.calls.length;
  pipeline.draw(dt);
  assert.equal(r.calls.length, before);
  assert.deepEqual(pipeline.describe().targets, []);
  world.dispose();
  pipeline.dispose();
  flushGpuResourcesNow();
  assert.equal(gpuResourceStats().active, base);
});

test('从未分配的粒子池不提交，首次发射在场景绘制前计算，尾钩子不能被空池短路', () => {
  const base = gpuResourceStats().active;
  const r = new Recorder(), pipeline = new RenderPipeline(size);
  const pool = createParticlePool(r);
  const stage = { scene: new THREE.Scene(), renderView: { particles: [pool] } };
  stage.scene.add(pool.points);
  pipeline.activate(r, stage, camera, uiCamera);
  const draw = () => {
    pipeline.draw(dt);
    return pipeline.describe().passes;
  };
  assert.deepEqual(draw(), ['world.direct']);
  assert.equal(pool.points.visible, false);
  const id = defineParticleType({ name: 'test', cap: 8 });
  pool.burst(id, 3);
  assert.deepEqual(draw(), ['particles.world', 'world.direct']);
  assert.equal(pool.points.visible, true);
  pool.reset();
  let tails = 0;
  pool.registerTail(() => { tails++; return null; });
  assert.deepEqual(draw(), ['particles.world', 'world.direct']);
  assert.equal(tails, 1);
  releaseParticleType(id);
  pool.dispose();
  pipeline.dispose();
  flushGpuResourcesNow();
  assert.equal(gpuResourceStats().active, base);
});
