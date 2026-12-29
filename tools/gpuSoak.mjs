// 浏览器回归工具，反复进出同一场战斗，在结算完并回到同一层地图后比较 Three 的资源。
//   node tools/saveForge.mjs --out gpu-soak --floor 7 --seed 2712
//   node tools/gpuSoak.mjs --rounds 5 --height 1080 --speed 1 --gc
//   node tools/gpuSoak.mjs --rounds 6 --height 720 --speed 3 --gc --assert-resources
//   node tools/gpuSoak.mjs --save palace-soak --rounds 6 --same-loot --assert-resources
// --same-loot 仅在测试页移除每场新掉的遗物并还原奖励随机流。背包图标数量固定，便于查同一现场的泄漏。
// 在 npm run dev 上运行。沿用 browserHarness 的 WEKY_URL 和 CHROME_EXE。
// --gc 在各轮地图采样前强制 V8 GC，只用于查保留量。--assert-rt 检查热身后 RT 是否回落。
// --assert-resources 额外检查几何、纹理、属性、UBO、旧舞台与演出状态。
// 仅在测试页提供本地调试档，开发服与静态预览都可用。无需修改构建产物。
// 不改渲染器、设备或资源原型。texturesSize 是初次登记值，currentTextureBytes 按补图后的
// 尺寸重估。两者都是 Three 口径，不等于进程专用显存。

import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launch } from './browserHarness.mjs';

const { values } = parseArgs({ options: {
  save: { type: 'string', default: 'gpu-soak' },
  rounds: { type: 'string', default: '5' },
  height: { type: 'string', default: '720' },
  speed: { type: 'string', default: '1' },
  gc: { type: 'boolean' },
  'same-loot': { type: 'boolean' },
  'assert-rt': { type: 'boolean' },
  'assert-resources': { type: 'boolean' },
} });
const rounds = Number(values.rounds), height = Number(values.height), speed = Number(values.speed);
if (!/^[a-zA-Z0-9_-]+$/.test(values.save)) throw new Error('--save 只接受调试档名');
if (!Number.isSafeInteger(rounds) || rounds < 2) throw new Error('--rounds 至少 2 场，首场热身');
if (values['assert-resources'] && rounds < 4) throw new Error('全面检查至少 4 场，前两场热身');
if (!Number.isSafeInteger(height) || height < 1) throw new Error('--height 须为正整数');
if (!Number.isFinite(speed) || speed <= 0) throw new Error('--speed 须为正数');
const viewport = { width: Math.round(height * 16 / 9), height };
const dir = fileURLToPath(new URL('../tmp/perf/', import.meta.url));
mkdirSync(dir, { recursive: true });
const path = join(dir, 'gpu-soak-' + Date.now() + '.json');
const h = await launch({ viewport });
const report = {
  config: values, viewport, chromium: h.browser.version(), samples: [],
  errors: h.errors, consoleErrors: h.consoleErrors, warnings: [], gpuErrors: [],
};
const saveReport = () => writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
const mib = n => +(n / 1048576).toFixed(2);
// 浏览器主线程或 rAF 可能完全停止。由 Node 侧给每一轮设时限，保留最后一次成功采样。
let timer;
let abort;
const stalled = new Promise((_, reject) => { abort = message => reject(new Error(message)); });
function armTimeout(label) {
  clearTimeout(timer);
  timer = setTimeout(() => abort(label + '超出 150 秒'), 150000);
}
h.page.on('console', msg => {
  if (msg.type() === 'warning' && /\[(sequencer|quiescence|gpuResources)\]/.test(msg.text())
      && report.warnings.length < 20) report.warnings.push(msg.text().slice(0, 320));
});
h.page.on('crash', () => { report.crash = true; abort('Chromium 页面崩溃'); });

async function waitMap() {
  await h.waitFor(() => {
    const { ctrl, stageManager } = window.__shell;
    const c = ctrl.value;
    // floor-arrive 的回执早于残影灰烬消散。等句柄移除，避免把尾焰用图算作跨场滞留。
    const map = stageManager.stage;
    return c.run.gameStage === 'prep' && !c.getBattleStage() && !c.getRoomStage()
      && map && !map._riseTween && !map._floorChrome?._clearFx && window.__quiescence?.sample();
  });
}

async function run() {
  // 独立于 rAF，加载设备卡住时也能传出故障。只在本页真的进入了恢复状态后读记录。
  await h.page.exposeFunction('__gpuSoakFailure', incident => {
    report.incident = incident;
    abort('渲染停止 ' + incident.kind + ' ' + (incident.reason ?? ''));
  });
  await h.page.addInitScript(() => {
    const timer = setInterval(() => {
      const failure = window.__shell?.stageManager?.renderFailure;
      if (!failure && !document.querySelector('dialog.render-recovery')) return;
      clearInterval(timer);
      let incident = failure;
      try { incident ??= JSON.parse(sessionStorage.getItem('wekyspire:lastRenderFailure')); } catch { /* 禁用存储 */ }
      window.__gpuSoakFailure(incident ?? { kind: 'unknown' });
    }, 500);
  });
  const save = fileURLToPath(new URL('../tmp/saves/' + values.save + '.json', import.meta.url));
  if (existsSync(save)) {
    await h.page.route('**/debug-saves/' + values.save + '.json', route => route.fulfill({
      path: save, contentType: 'application/json',
    }));
  }
  await h.goto('?debug=1&save=' + values.save + '&tickScale=' + speed);
  if (!await h.eval(() => !!window.__shell?.ctrl?.value?.run?.debugMode)) {
    throw new Error('请先用 saveForge 生成调试档，并检查 --save 档名');
  }
  const state = await h.state();
  if (state.stage !== 'prep' || !await h.eval(() => window.__shell.ctrl.value.run.encounter?.length)) {
    throw new Error('测试起点须为有遭遇的战前地图，建议使用第 7 层');
  }
  report.floor = state.floor;
  report.adapter = await h.adapterInfo();
  report.quality = await h.eval(() => {
    const m = window.__shell.stageManager;
    return { moon: m.getRenderQuality(), uiPost: m.uiPostProcessing, dpr: m._renderer.getPixelRatio() };
  });
  const cdp = await h.page.context().newCDPSession(h.page);
  // 设备事件独立传出。即使故障后页面无法再回到地图，也能在超时的报告里看到原因。
  await h.page.exposeFunction('__gpuSoakEvent', event => {
    if (event.kind === 'lost') {
      report.deviceLost = event;
      abort('WebGPU 设备丢失，原因 ' + event.reason);
    } else if (report.gpuErrors.length < 8) report.gpuErrors.push(event);
  });
  await h.eval(() => {
    const m = window.__shell.stageManager;
    window.__retiredStages = [];
    const d = m._renderer.backend.device;
    d.lost.then(({ reason, message }) => window.__gpuSoakEvent({ kind: 'lost', reason, message }));
    let count = 0;
    d.addEventListener('uncapturederror', ({ error }) => {
      if (++count <= 8) window.__gpuSoakEvent({
        kind: error.constructor.name, message: error.message.slice(0, 500),
      });
    });
  });
  await h.togglePanel(false);

  const sample = async round => {
    await waitMap();
    // 先等实际流程稳定，再给离场队列跨过延迟帧。单独检查绘制是否仍在推进。
    const calls = await h.eval(() => window.__shell.stageManager._renderer.info.render.calls);
    await h.waitIdleFrames(16);
    if (values.gc) {
      await cdp.send('HeapProfiler.collectGarbage');
      await h.waitIdleFrames(2);
      await cdp.send('HeapProfiler.collectGarbage');
    }
    const row = await h.eval(() => {
      const { stageManager: m, ctrl } = window.__shell;
      const r = m._renderer;
      const diagnostics = m.getRenderDiagnostics?.();
      return {
        floor: ctrl.value.run.floor, timeMs: Math.round(performance.now()),
        calls: r.info.render.calls, tickErrors: m._tickErrorCount,
        gpuErrors: diagnostics?.gpuErrors, recentErrors: diagnostics?.errors,
        lost: !!m.renderFailure || !!r._isDeviceLost,
        liveBattles: window.__retiredStages.filter(ref => !!ref.deref()).length,
        pipeline: m.getPipelineInfo(),
        pending: ctrl.value.sequencer.pendingCount,
        timeouts: ctrl.value.sequencer.timeoutCount,
        battleTimeouts: window.__gpuSoakBattleQueue?.timeoutCount ?? 0,
        violations: window.__quiescence.state.violations,
        memory: { ...r.info.memory, currentTextureBytes: m.estimateTextureBytes?.() ?? r.info.memory.texturesSize },
      };
    });
    row.round = round;
    row.jsBytes = (await cdp.send('Runtime.getHeapUsage')).usedSize;
    report.samples.push(row);
    saveReport();
    const t = row.memory;
    console.log('回到地图', round, 'RT', t.renderTargets, '纹理 MiB', mib(t.currentTextureBytes), '初次登记', mib(t.texturesSize),
      '顶点属性 MiB', mib(t.attributesSize), '存储属性 MiB', mib(t.storageAttributesSize),
      'UBO', t.uniformBuffers, 'JS 堆 MiB', mib(row.jsBytes),
      ...(values.gc ? ['旧战斗舞台', row.liveBattles] : []));
    if (row.floor !== report.floor) throw new Error('未能回到起始楼层');
    const { kind, passes, failedPass } = row.pipeline;
    if (kind !== 'tower' || failedPass || !passes.includes('tower.markers') || !passes.at(-1)?.startsWith('ui.')) {
      throw new Error('回到地图后绘制顺序异常，详见报告');
    }
    if (row.lost || report.deviceLost || row.gpuErrors || report.gpuErrors.length || row.tickErrors || row.calls === calls) {
      throw new Error('渲染异常或绘制调用未推进，详见报告');
    }
    if (t.total > 2 * 1024 ** 3) throw new Error('Three 估算资源超过 2 GiB，结束本次测试以限制额外负载');
  };

  if (values['same-loot']) {
    await h.eval(() => {
      const { player, rng } = window.__shell.ctrl.value.run;
      window.__gpuSoakLoot = { ids: new Set(player.relics), seed: rng.getState() };
    });
  }
  await sample(0);
  for (let i = 1; i <= rounds; i++) {
    armTimeout('第 ' + i + ' 场');
    await h.eval(() => window.__shell.ctrl.value.startBattle());
    await h.waitFor(() => {
      const c = window.__shell.ctrl.value;
      return c.run.gameStage === 'battle' && c.getBattleStage()?._snapshot?.turn?.side === 'player'
        && c.getBattleBridge()?.sequencer.pendingCount === 0
        && !c.sceneWipe.state.active && !c.getBattleStage()._arrival && !c.getBattleStage()._arrivalQueued;
    });
    await h.eval(track => {
      const c = window.__shell.ctrl.value;
      // 战斗队列本来就随局常驻。桥在胜利时解绑，先留下队列读口以免漏掉战斗内的超时。
      window.__gpuSoakBattleQueue = c.getBattleBridge().sequencer;
      if (track) window.__retiredStages.push(new WeakRef(c.getBattleStage()));
    }, !!values.gc);
    await h.dbgCall('killAllEnemies');
    await h.waitStage('reward');
    await h.waitFor(() => !window.__shell.ctrl.value.getBattleBridge()?.sequencer.pendingCount);
    // 首领遗物需要玩家收起特写。上方空白处避开装备按钮，也不会改变下一轮的配装。
    // Boss 可能有连续几件遗物。每件只收一次，等退场或下一件就绪。
    while (await h.eval(() => !!window.__shell.ctrl.value.getBattleStage()?.showcasing)) {
      await h.clickAt({ x: viewport.width * 0.1, y: viewport.height * 0.25 });
      await h.waitFor(() => {
        const st = window.__shell.ctrl.value.getBattleStage();
        return !st?.showcasing || st.uiScene.getObjectByName('itemShowcase')?._phase === 'hold';
      });
    }
    const remove = await h.eval(() => {
      const c = window.__shell.ctrl.value;
      c.claimReward(null);
      return c.run.pendingCardRemoval > 0;
    });
    if (remove) {
      // 首领战跳过卡牌奖励后，还有一次可选删卡。点取消，下一轮仍用原牌组。
      await h.waitFor(() => {
        const c = window.__shell.ctrl.value;
        return !c.run.pendingCardRemoval || c.getBattleStage()?.cardPicker?.opened;
      });
      if (await h.eval(() => !!window.__shell.ctrl.value.getBattleStage()?.cardPicker?.opened)) {
        await h.waitIdleFrames(3);
        await h.clickAt(await h.screenOfUi("rs.cardPicker._buttons.get('picker:back').getWorldPosition(new V())"));
      }
    }
    await waitMap();
    if (values['same-loot']) {
      const extra = await h.eval(() => {
        const { ids, seed } = window.__gpuSoakLoot;
        const { player, rng } = window.__shell.ctrl.value.run;
        rng.setState(seed);
        return player.relics.filter(id => !ids.has(id));
      });
      for (const id of extra) await h.dbgCall('removeRelic', id);
    }
    await h.dbgCall('setFloor', report.floor);
    await sample(i);
  }
  const [, warm, ...later] = report.samples;
  const last = later.at(-1);
  const diff = key => (last.memory[key] - warm.memory[key]) / later.length;
  report.perRoundAfterWarmup = {
    renderTargets: diff('renderTargets'), texturesMiB: mib(diff('currentTextureBytes')),
    attributesMiB: mib(diff('attributesSize')), storageMiB: mib(diff('storageAttributesSize')),
    uniformBuffers: diff('uniformBuffers'), jsMiB: mib((last.jsBytes - warm.jsBytes) / later.length),
  };
  console.log('首场之后每场净增', report.perRoundAfterWarmup);
  if ((values['assert-rt'] || values['assert-resources']) && later.some(r => r.memory.renderTargets > warm.memory.renderTargets)) {
    throw new Error('离场后渲染目标数超过首场回图值 ' + warm.memory.renderTargets);
  }
  if (values['assert-resources']) {
    // 同层同种子。前两轮允许字形、图标和材质缓存热身，之后不应按场留下资源。
    const keys = ['geometries', 'attributesSize', 'indexAttributesSize', 'storageAttributesSize', 'currentTextureBytes', 'uniformBuffers'];
    // 常驻字形图偶有一次性增长。检查至少两轮创出新高且最终仍高于第二场的指标。
    const growing = keys.filter(key => {
      const base = later[0].memory[key];
      let peak = base, increases = 0;
      for (const row of later.slice(1)) {
        if (row.memory[key] > peak) { peak = row.memory[key]; increases++; }
      }
      return increases >= 2 && last.memory[key] > base;
    });
    if (growing.length) throw new Error('第二场后持续增长的指标 ' + growing.join(', '));
    if (values.gc && last.liveBattles > 0) throw new Error('强制 GC 后仍有旧战斗舞台 ' + last.liveBattles);
    if (report.errors.length || report.consoleErrors.length ||
      report.samples.some(r => r.violations || r.pending || r.timeouts || r.battleTimeouts)) {
      throw new Error('浏览器异常或演出未正常结束');
    }
  }
}

try {
  armTimeout('加载与初始采样');
  await Promise.race([run(), stalled]);
} catch (err) {
  report.failure = err.message;
  console.error(err.message);
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  saveReport();
  console.log('诊断记录', path);
  await h.close();
}
