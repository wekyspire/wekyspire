// 独立 Chromium 上下文，调试起点在内存中生成。只销毁本测试页自己的 WebGPU 设备。
// npm run dev 后运行 node tools/testRenderBrowser.mjs，可通过 WEKY_URL 指向本地构建预览。
import assert from 'node:assert/strict';
import { launch } from './browserHarness.mjs';
import '../src/core/content/index.js';
import { createRun, deriveBattleSeed } from '../src/core/run/runFlow.js';
import { snapshotRun } from '../src/shell/saves.js';

const h = await launch({ deviceScaleFactor: 2 });
const page = h.page;
page.on('pageerror', err => console.error(err.stack));
const panel = page.locator('dialog.render-recovery');
const slots = () => h.eval(() => ['infinite', 'story', 'debug'].map(m => localStorage.getItem('wekyspire:save:' + m)));
const deviceLost = () => h.eval(() => window.__shell.stageManager._renderer.backend.device.destroy());
const debugUrl = '?debug=1&save=gpu-incident&tickScale=2';

async function check(kind) {
  await panel.waitFor({ state: 'visible', timeout: 45000 });
  const report = await h.eval(() => JSON.parse(sessionStorage.getItem('wekyspire:lastRenderFailure')));
  assert.equal(report.kind, kind);
  if (await h.eval(() => !!window.__shell)) {
    assert.equal(await h.eval(() => window.__shell.stageManager._running), false);
    assert.equal(await h.eval(() => window.__shell.ctrl.value.sequencer.pendingCount), 0);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('F9');
  assert(await panel.isVisible());
  return report;
}

async function reload(name) {
  await Promise.all([
    page.waitForEvent('domcontentloaded', { timeout: 60000 }),
    panel.getByRole('button', { name }).click(),
  ]);
}

async function enterTest(query = '') {
  await h.goto(debugUrl + query);
  await h.waitInGame();
  await h.waitStage('prep');
  await h.togglePanel(false);
}

async function enterBattle() {
  await h.eval(() => window.__shell.ctrl.value.startBattle());
  await h.waitFor(() => {
    const c = window.__shell.ctrl.value;
    return c.getBattleStage()?._snapshot?.turn?.side === 'player' && c.getBattleBridge()?.sequencer.pendingCount === 0;
  });
  assert.equal(await h.eval(() => window.__shell.ctrl.value.getBattleBridge().sequencer.timeoutCount), 0);
}

// 每章取一个战斗房，再进顶层。硬重置后只检查本次离场，地图贴图随楼层变化。
async function verifyChapters(deferred = false) {
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const floor of [7, 19, 37, 56, 67]) {
      const result = await h.dbgCall('setFloor', floor);
      assert.equal(result.ret, 'true');
      await page.waitForFunction(f => {
        const run = window.__shell.ctrl.value.run;
        return run.floor === f && run.gameStage === 'prep' && run.encounter?.length && window.__quiescence.sample();
      }, floor);
      await enterBattle();
      await h.waitCutsceneEnd();
      await h.waitIdleFrames(8);
      assert.equal(await h.eval(() => window.__shell.stageManager.getPipelineInfo().passes
        .includes('deferred.light')), deferred);
      await h.eval(() => {
        window.oldBattle = new WeakRef(window.__shell.ctrl.value.getBattleStage());
      });
      await h.dbgCall('hardResetBattle');
      await h.waitStage('prep');
      await h.waitFor(() => window.__quiescence.sample());
      await h.waitIdleFrames(16);
      await cdp.send('HeapProfiler.collectGarbage');
      await h.waitIdleFrames(4);
      await cdp.send('HeapProfiler.collectGarbage');
      assert.deepEqual(await h.eval(() => {
        const { stageManager, ctrl } = window.__shell;
        const d = stageManager.getRenderDiagnostics();
        return [stageManager.getPipelineInfo().kind, d.gpuErrors, d.frameErrors, !!window.oldBattle.deref(),
          ctrl.value.sequencer.timeoutCount, window.__quiescence.state.violations];
      }), ['tower', 0, 0, false, 0, 0], '第 ' + floor + ' 层换场');
    }
  } finally {
    await cdp.detach();
  }
  console.log('通过四章及顶层的入战、硬重置、返回地图和旧舞台回收', deferred ? '延迟' : '前向');
}

async function verifyDimensions() {
  for (const [w, height, cap, ui, expected, world] of [
    [1280, 720, Infinity, true, [2560, 1440], [1280, 720]],
    [3840, 2160, 1080, true, [1920, 1080], [1920, 1080]],
    [3840, 2160, 1080, false, [1920, 1080], [1920, 1080]],
    [1280, 720, 1080, true, [1920, 1080], [1280, 720]],
  ]) {
    // 放大窗口前先落帽，避免短暂申请超高分辨率的附件。
    await h.eval(([cap, ui]) => {
      const m = window.__shell.stageManager;
      m.setMaxRenderHeight(cap);
      m.setUiPostProcessing(ui);
      m.setRenderQuality(ui ? 'high' : 'low');
    }, [cap, ui]);
    await page.setViewportSize({ width: w, height });
    await page.waitForFunction(height => window.__shell.stageManager.viewSize.height === height, height);
    await h.waitIdleFrames(10);
    const data = await h.eval(() => {
      const m = window.__shell.stageManager, info = m.getPipelineInfo();
      const dims = t => [t.width, t.height];
      const find = name => info.targets.find(t => t.name === name);
      return [dims(m.canvas), dims(find('room.color')), info.ui, find('room.historyA').depth, m._tickErrorCount,
        info.passes.at(-1)];
    });
    assert.deepEqual(data, [expected, world, ui, 'none', 0, ui ? 'ui.composite' : 'ui.direct']);
  }
  console.log('通过 DPR 2、跨尺寸、FHD 上限和辉光热切换');
}

async function verifyMapDimensions() {
  // 小幅缩放时，四分之一大小的云层保持同一尺寸，全分辨率的颜色和深度仍须更新。
  for (const w of [1280, 1279, 1280]) {
    await page.setViewportSize({ width: w, height: 720 });
    await page.waitForFunction(width => window.__shell.stageManager.viewSize.width === width, w);
    await h.waitIdleFrames(5);
    const dims = await h.eval(() => {
      const m = window.__shell.stageManager;
      const { targets } = m.getPipelineInfo();
      const find = name => targets.find(t => t.name === name);
      return [find('tower.color').width, find('tower.color').depthWidth, find('tower.cloud').width, find('ui.color').width];
    });
    assert.deepEqual(dims, [w, w, 320, 2 * w]);
  }
  console.log('通过高 DPI 地图、云层、深度附件及单像素缩放');
}

try {
  const save = snapshotRun(createRun({ seed: 2712 }));
  await page.route('**/debug-saves/gpu-incident.json', route => route.fulfill({ json: save }));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(t) { if (window.blockCopy) throw new Error('禁用复制'); window.copied = t; },
    } });
    if (location.search.includes('bootIdle')) {
      // 首次启动还没有 __shell。只在这个测试页观察画布真正取得的背板。
      const getTexture = GPUCanvasContext.prototype.getCurrentTexture;
      window.presentations = 0;
      GPUCanvasContext.prototype.getCurrentTexture = function () {
        window.presentations++;
        return getTexture.call(this);
      };
    }
    if (location.search.includes('failInit')) {
      GPUAdapter.prototype.requestDevice = async () => { throw new Error('模拟设备初始化失败'); };
    }
    if (location.search.includes('stallAdapter')) {
      Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: () => new Promise(() => {}) } });
    }
  });
  const warmup = page.waitForEvent('console', {
    predicate: msg => msg.text().includes('[warmup] 完成'), timeout: 45000,
  });
  await Promise.all([h.goto('?bootIdle=1'), warmup]);
  await h.waitIdleFrames(5);
  const presented = await h.eval(() => window.presentations);
  assert(presented > 0);
  await h.waitIdleFrames(10);
  assert.equal(await h.eval(() => window.presentations), presented);
  assert.deepEqual(h.errors, []);
  console.log('通过首次启动预热样片并停止标题画布绘制');

  await enterTest();
  await verifyMapDimensions();
  await verifyChapters();
  await h.dbgCall('setFloor', 8);
  await h.waitFor(() => window.__shell.ctrl.value.run.floor === 8 && window.__quiescence.sample());
  const before = await slots();
  assert.equal(JSON.parse(before[2]).floor, 8);
  await enterBattle();
  await verifyDimensions();
  await deviceLost();
  const diag = await check('device');
  assert.equal(diag.frames.at(-1).floor, 8);
  assert.equal(diag.gpuErrors, 0);
  await h.shot('webgpu-recovery-device');
  await panel.getByRole('button', { name: '复制诊断信息' }).click();
  assert.equal(await h.eval(() => JSON.parse(window.copied).reason), 'destroyed');
  assert.deepEqual(await slots(), before);
  await reload('从第 8 层继续');
  await h.waitInGame();
  await h.waitStage('prep');
  const recovered = await h.state();
  assert.equal(recovered.floor, 8);
  assert.equal(recovered.debugMode, true);
  assert(!page.url().includes('save='));
  assert.equal(await h.eval(() => !!history.state?.wekyRenderResume), false);
  console.log('通过战斗中销毁设备、诊断复制、存档保护及调试档恢复');

  await h.togglePanel(false);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '回到主菜单' }).click();
  await page.locator('.start-screen').waitFor();
  const calls = await h.eval(() => window.__shell.stageManager._renderer.info.render.calls);
  await h.waitIdleFrames(8);
  assert.deepEqual(await h.eval(() => {
    const m = window.__shell.stageManager;
    const info = m.getPipelineInfo();
    return [m.stage, info.ui, info.bloomPoolBytes, m._renderer.info.render.calls];
  }), [null, false, 0, calls]);
  console.log('通过退回主菜单后停止绘制和释放临时目标');

  // 普通局和故事局使用各自槽位，恢复不能串档。
  for (const storyMode of [false, true]) {
    await h.eval(story => window.__shell.newGame({ storyMode: story }), storyMode);
    await h.waitStage('prep');
    const original = await slots();
    await h.eval(() => {
      const device = window.__shell.stageManager._renderer.backend.device;
      window.blockCopy = true;
      device.dispatchEvent(new GPUUncapturedErrorEvent('uncapturederror', { error: new GPUOutOfMemoryError('测试') }));
    });
    await check('memory');
    await panel.getByRole('button', { name: '复制诊断信息' }).click();
    await panel.locator('textarea').waitFor({ state: 'visible' });
    assert.deepEqual(await slots(), original);
    await reload('从第 1 层继续');
    await h.waitInGame();
    await h.waitStage('prep');
    const run = await h.eval(() => {
      const r = window.__shell.ctrl.value.run;
      return [r.storyMode, r.debugMode, r.seed];
    });
    assert.deepEqual(run, [storyMode, false, JSON.parse(original[storyMode ? 1 : 0]).seed]);
    const restored = await slots();
    assert.equal(restored[2], original[2]);
    assert.equal(restored[storyMode ? 0 : 1], original[storyMode ? 0 : 1]);
  }
  console.log('通过显存故障、剪贴板受限、故事和肉鸽槽位隔离');

  // 在恢复弹窗出现后模拟另一标签页更新存档。
  await deviceLost();
  await check('device');
  await h.eval(() => {
    const key = 'wekyspire:save:story', save = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...save, savedAt: save.savedAt + 10 }));
  });
  const changed = await slots();
  await reload('从第 1 层继续');
  await page.locator('.start-screen').waitFor();
  assert.equal(await h.eval(() => !!window.__shell), false);
  assert.deepEqual(await slots(), changed);
  console.log('通过过期恢复标记回到标题');

  await enterTest('&deferred=1');
  // 第 37 层首次绘制 G-buffer 时才会生成阴影图，检查没有提前绑定普通颜色采样器。
  await verifyChapters(true);
  await h.dbgCall('setFloor', 1);
  await h.waitFor(() => window.__shell.ctrl.value.run.floor === 1 && window.__quiescence.sample());
  // 硬重置必须在揭幕完成前也有效。直接在首个已换台的回调内重置，避免靠墙钟碰运气。
  await h.eval(() => {
    const c = window.__shell.ctrl.value;
    c.startBattle();
    function interrupt() {
      if (!c.getBattleStage()) return requestAnimationFrame(interrupt);
      window.__midWipe = c.cutscene.wipe.state.active;
      window.__firstBeat = c.getBattleBridge().sequencer.findPending(i => i.status === 'running')?.meta?.event;
      c.debug.hardResetBattle();
    }
    requestAnimationFrame(interrupt);
  });
  await h.waitFor(() => window.__midWipe != null && window.__quiescence.sample());
  assert.equal(await h.eval(() => window.__midWipe), true);
  assert.equal(await h.eval(() => window.__firstBeat), 'battle:first-frame');
  await h.waitStage('prep');
  await enterBattle();
  await page.setViewportSize({ width: 1024, height: 576 });
  await h.waitFor(() => window.__shell.stageManager.getPipelineInfo().targets
    .some(t => t.name === 'deferred.gbuffer' && t.width === 1024 && t.depthWidth === 1024));
  await h.waitIdleFrames(12);
  const live = await h.eval(() => window.__shell.stageManager.getRenderDiagnostics());
  assert.deepEqual([live.kind, live.gpuErrors, live.frameErrors], ['live', 0, 0]);
  console.log('通过实验延迟渲染的场景深度绑定和窗口缩放');

  await h.waitCutsceneEnd();
  await h.eval(() => {
    const c = window.__shell.ctrl.value;
    c.debug.gainShieldInBattle(3);
    window.__ringReleases = 0;
    function interruptShield() {
      const rings = c.getBattleStage().scene.getObjectsByProperty('name', 'shieldRing');
      if (!rings.length) return requestAnimationFrame(interruptShield);
      for (const ring of rings) {
        for (const res of [ring.geometry, ring.material]) {
          res.addEventListener('dispose', () => { window.__ringReleases++; });
        }
      }
      c.debug.hardResetBattle();
    }
    interruptShield();
  });
  await h.waitStage('prep');
  await h.waitFor(() => window.__quiescence.sample());
  await h.waitIdleFrames(6);
  assert.equal(await h.eval(() => window.__ringReleases), 4);
  assert.deepEqual(await h.eval(() => {
    const c = window.__shell.ctrl.value;
    return [!!c.getBattleBridge(), !!c.getBattleStage(), c.sequencer.pendingCount];
  }), [false, false, 0]);
  await enterBattle();
  assert.equal(await h.eval(() => window.__shell.stageManager.getRenderDiagnostics().gpuErrors), 0);
  console.log('通过切幕与护盾动画中途重置、战斗队列清空和重新入场');

  await h.eval(() => {
    const m = window.__shell.stageManager, r = m._renderer, render = r.render;
    // 在月光已写入、UI 还未合成时失败，让真实管线走状态回滚。
    r.render = function (scene, ...args) {
      if (scene !== m.stage.uiScene) return render.call(this, scene, ...args);
      this.render = render;
      throw new Error('模拟单帧异常');
    };
  });
  await h.waitFor(() => window.__shell.stageManager._tickErrorCount === 1);
  await h.waitIdleFrames(6);
  assert.equal(await panel.isVisible(), false);
  assert.deepEqual(await h.eval(() => {
    const m = window.__shell.stageManager, info = m.getPipelineInfo();
    return [info.failedPass, info.passes.at(-1), m.getRenderDiagnostics().errors.at(-1).message.startsWith('[ui.color]')];
  }), [null, 'ui.composite', true]);
  await h.eval(() => {
    const m = window.__shell.stageManager, r = m._renderer, render = r.render;
    r.render = function (scene, ...args) {
      if (scene === m.stage.uiScene) throw new Error('模拟持续异常');
      return render.call(this, scene, ...args);
    };
  });
  const frame = await check('frames');
  assert.equal(frame.frameErrors, 4);
  assert.equal(frame.frames.at(-1).failedPass, 'ui.color');
  assert.equal(frame.frames.at(-1).passes.at(-1), 'room.composite');
  await reload('返回标题');
  await page.locator('.start-screen').waitFor();
  await h.goto('?failInit=1', { waitApp: false });
  await check('init');
  assert.equal(await panel.getByRole('button', { name: '重新加载' }).count(), 1);
  console.log('通过单帧及持续失败、初始化失败');

  // 只截住本页舞台的下一帧和探测结果，保留浏览器真正的定时器和 DOM 绘制。
  await enterTest('&warmup=0');
  await h.waitFor(() => window.__quiescence.sample());
  const beforeStall = await slots();
  await h.eval(() => {
    const m = window.__shell.stageManager;
    cancelAnimationFrame(m._rafId);
    const queue = m._renderer.backend.device.queue;
    window.__probeCount = 0;
    Object.defineProperty(queue, 'onSubmittedWorkDone', { value: () => {
      window.__probeCount++;
      return new Promise(() => {});
    } });
  });
  const stalled = await check('stall');
  assert(stalled.stall.noFrameMs >= 15000 && stalled.stall.probeMs >= 12000);
  assert.equal(stalled.stall.queue, 'pending');
  assert.equal(await h.eval(() => window.__probeCount), 1);
  assert.deepEqual(await slots(), beforeStall);
  await h.goto('?stallAdapter=1', { waitApp: false });
  assert.equal((await check('init')).reason, 'adapter-timeout');
  console.log('通过前台停帧且队列不应答、启动适配器超时');

  // 独立模拟观战中继，不连接真实会话。
  await page.route('**/test-relay/sessions', route => route.fulfill({ json: [] }));
  // 一连接就发出首领开场。首条记录若早于内容注册或接收器，观战会空场或丢掉专属布景。
  const openingRecords = [
    { t: 'hello', seed: 2712 },
    { t: 'run', floor: 17 },
    { t: 'battle', phase: 'begin', floor: 17, towerSeed: 2712, scene: 'pcg:boss',
      sceneSeed: deriveBattleSeed(2712, 17) + ':room:17', enemies: [{ defId: 'pyro', slot: 2 }] },
  ].map(r => 'data: ' + JSON.stringify(r) + '\n\n').join('');
  await page.route('**/test-relay/live?*', route => route.fulfill({
    contentType: 'text/event-stream', body: 'retry: 60000\n\n' + openingRecords,
  }));
  async function waitWatch() {
    await h.waitFor(() => !!window.__watch?.stageManager?._running && !!window.__watch.stage?._scene3D);
    await h.waitIdleFrames(3);
    assert(await h.eval(() => {
      const r = window.__watch.stage._scene3D.recipe;
      return r.towerFloor === 17 && r.towerSeed === 2712 && r.dim < 1
        && r.layout.trails[0].kind === 'cinders' && r.layout.trails[0].slot === 2
        && r.guaranteed.some(p => p.id === 'barricadeWood');
    }), '观战首帧要保住种子、槽位和首领专属布景');
  }
  await h.goto('watch.html?relay=test-relay/&session=render-test', { waitApp: false });
  await waitWatch();
  await h.eval(() => window.__watch.stageManager._renderer.backend.device.destroy());
  const watch = await check('device');
  assert.equal(watch.frames.at(-1).mode, 'watch');
  await reload('重新连接');
  await waitWatch();
  assert(page.url().includes('session=render-test'));
  assert.deepEqual(h.errors, []);
  console.log('通过观战重连，无未捕获页面异常');
} catch (err) {
  console.error(h.errors, h.consoleErrors.slice(-6), page.url());
  await h.shot('webgpu-recovery-failed').catch(() => {});
  throw err;
} finally {
  await h.close();
}
