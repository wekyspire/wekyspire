// 实战验证。npm run dev 后运行 npm run test:motion:browser，可用 WEKY_URL 指向本地预览。
// 仅在测试页生成内存调试档。通过实际出牌、结束回合与重置来走演出，不直接写阶段或血量。
import assert from 'node:assert/strict';
import '../src/core/content/index.js';
import { createRun } from '../src/core/run/runFlow.js';
import { setFloor } from '../src/core/debug/ops.js';
import { snapshotRun } from '../src/shell/saves.js';
import { launch } from './browserHarness.mjs';

const h = await launch();
const page = h.page;
const ids = ['kardas', 'pyro', 'mefm1', 'pangolinKing', 'corruptSource'];
const warnings = [];
page.on('console', m => {
  if (/剧本异常|节拍超时|发射器槽满|WGSL.*error/i.test(m.text())) warnings.push(m.text().slice(0, 250));
});
const stable = () => h.waitFor(() => {
  const { stage, bridge } = window.trace;
  return stage()?._snapshot?.turn?.side === 'player' && !bridge().sequencer.pendingCount;
}, { timeout: 30000 });

async function enter(id) {
  const url = 'motion-' + id;
  const run = createRun({ seed: 2712 });
  run.debugMode = true;
  setFloor(run, id === 'youngRakshasa' ? 12 : 17);
  run.encounter = [id];
  const save = snapshotRun(run);
  await page.route('**/debug-saves/' + url + '.json', r => r.fulfill({ json: save }));
  await h.goto('?debug=1&tickScale=3&save=' + url);
  await h.waitStage('prep');
  await h.togglePanel(false);
  if (ids.includes(id)) await h.dbgCall('setInvulnerable', true);
  await h.eval(() => {
    const ctrl = window.__shell.ctrl.value;
    const sm = window.__shell.stageManager;
    const stage = () => ctrl.getBattleStage(), bridge = () => ctrl.getBattleBridge();
    const log = window.trace = { stage, bridge, errors: [], attacks: [], phases: [] };
    sm._renderer.backend.device.addEventListener('uncapturederror', e => log.errors.push(e.error.message));
    let prev;
    log.off = sm.onTick(() => {
      const s = stage();
      if (!s) return;
      if (!log.enemy) {
        log.enemy = [...s._units.values()].find(v => v.side === 'enemy');
        if (!log.enemy) return;
        log.home = log.enemy.position.toArray();
        const spec = s._scene3D.interior.interactions.phaseChange;
        const respond = spec.respond;
        spec.respond = (a, data) => { log.phases.push(data.id); respond(a, data); };
      }
      const a = log.enemy.motion._lanes.get('action');
      if (a && prev !== a) log.attacks.push(a.clip.name);
      prev = a;
      if (s._arrival) log.started = true;
    });
    ctrl.startBattle();
  });
  await h.waitBattle();
  await h.waitCutsceneEnd();
  await stable();
}

async function play(id, target) {
  await h.dbgCall('addCardToHand', id);
  await stable();
  const ok = await page.evaluate(({ id, target }) => {
    const { stage, bridge, enemy } = window.trace;
    const { intents } = bridge();
    const card = stage()._snapshot.hand.find(c => c.defId === id && intents.canPlayCard(c.uniqueID));
    return !!card && intents.playCard(card.uniqueID, target ? enemy.uniqueID : null);
  }, { id, target });
  assert(ok, id);
  await stable();
}

async function extraTurn() {
  assert(await h.eval(() => window.trace.bridge().intents.endTurn()));
  await stable();
}

async function leave() {
  assert.equal(await h.eval(() => window.trace.bridge().sequencer.timeoutCount), 0);
  await h.eval(() => window.trace.off());
  await h.dbgCall('hardResetBattle');
  await h.waitStage('prep');
  await h.waitFor(() => window.__quiescence.sample());
  assert.deepEqual(await h.eval(() => {
    const { enemy, errors } = window.trace;
    return [enemy._tickFns.size, enemy.motion.active, enemy._sockets.size, window.__shell.stageManager._tickErrorCount, errors];
  }), [0, false, 0, 0, []]);
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.consoleErrors, []);
  assert.deepEqual(warnings, []);
}

try {
  await enter('youngRakshasa');
  await extraTurn();
  await extraTurn();
  const down = '罗刹·劈爪', up = '罗刹·挑爪';
  assert.deepEqual(await h.eval(() => window.trace.attacks), [down, up, down, down, up, down, up]);
  assert.deepEqual(await h.eval(() => window.trace.enemy.position.toArray()), await h.eval(() => window.trace.home));
  await leave();
  console.log('通过幼年罗刹三爪、四爪和回位');

  for (const id of ids) {
    await enter(id);
    await h.waitFor(() => window.trace.started && !window.trace.stage()._arrival);
    assert.deepEqual(await h.eval(() => [
      window.trace.enemy._fxLayer.body.uRim.value,
      window.trace.stage()._fxLightPool[1].intensity,
      window.__shell.stageManager.cameraDirector._fovOffsets.has('bossEntrance'),
    ]), [1, 0, false]);
    await h.waitFor(() => {
      const r = window.trace.stage()._scene3D;
      return r.marks.count >= 1 && r.group.getObjectByName('fortress:gate').position.y
        === r.interior.group.position.y - 3.8;
    });
    // 击中转段阈值。护甲和格挡都经实际结算，破防眩晕可能占去第一回合。
    if (id !== 'corruptSource') {
      await h.dbgCall('addBattleEffect', 'player', 'strength', ({ pangolinKing: 144, mefm1: 177 })[id] ?? 110);
      await stable();
      await play('punchC', true);
    }
    await extraTurn();
    if (!await h.eval(() => window.trace.phases.length)) await extraTurn();
    assert.deepEqual(await h.eval(() => window.trace.phases), [id]);
    await h.waitFor(() => {
      const r = window.trace.stage()._scene3D;
      return r.group.getObjectByName('fortress:gate').position.y === r.interior.group.position.y - 8.4;
    });
    await h.waitFor(() => {
      const lamp = window.trace.stage()._fxLightPool[0];
      return lamp.parent === window.trace.enemy && lamp.intensity > 0;
    });
    const position = await h.eval(() => window.trace.stage()._fxLightPool[0].position.toArray());
    await play('guardC', false);
    await h.waitFor(() => ![...window.trace.stage()._units.values()].some(v => v.motion.active));
    assert.deepEqual(await h.eval(() => {
      const lamp = window.trace.stage()._fxLightPool[0];
      return [lamp.parent === window.trace.enemy, lamp.intensity > 0, lamp.position.toArray()];
    }), [true, true, position]);
    await leave();
    console.log('通过亮相、转段、架盾保留常驻灯和拆台', id);
  }
} finally { await h.close(); }
