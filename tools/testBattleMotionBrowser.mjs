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

async function enter(id, encounter = [id], floor = id === 'youngRakshasa' ? 12 : 17) {
  const url = 'motion-' + id;
  const run = createRun({ seed: 2712 });
  run.debugMode = true;
  setFloor(run, floor);
  run.encounter = encounter;
  const save = snapshotRun(run);
  await page.route('**/debug-saves/' + url + '.json', r => r.fulfill({ json: save }));
  await h.goto('?debug=1&tickScale=3&save=' + url);
  await h.waitStage('prep');
  // 调试档的备战状态可能早于渲染器。先等设备和场景可用，才能装验证监听。
  await h.waitFor(() => window.__shell.stageManager._renderer?.backend.device && !document.getElementById('boot-shell'));
  await h.togglePanel(false);
  if (ids.includes(id) || floor >= 19) await h.dbgCall('setInvulnerable', true);
  await h.eval(() => {
    const ctrl = window.__shell.ctrl.value;
    const sm = window.__shell.stageManager;
    const stage = () => ctrl.getBattleStage(), bridge = () => ctrl.getBattleBridge();
    const log = window.trace = { stage, bridge, errors: [], attacks: [], phases: [], arrivals: [], actions: [], actors: new Set(), clips: new Set() };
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
      for (const actor of s._units.values()) {
        if (actor.side !== 'enemy') continue;
        log.actors.add(actor);
        for (const track of actor.motion._lanes.values()) log.clips.add(track.clip.name);
        if (actor.motion._lanes.has('entrance') && !log.arrivals.includes(actor._defId)) log.arrivals.push(actor._defId);
        if (actor.motion._lanes.has('action') && !log.actions.includes(actor._defId)) log.actions.push(actor._defId);
      }
    });
    ctrl.startBattle();
  });
  await h.waitBattle();
  await h.waitCutsceneEnd();
  await stable();
}

async function play(id, target, existing = false) {
  if (!existing) await h.dbgCall('addCardToHand', id);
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
    const { actors, errors } = window.trace;
    return [[...actors].filter(a => a._tickFns.size || a.motion.active || a._sockets.size).map(a => a._defId),
      window.__shell.stageManager._tickErrorCount, errors];
  }), [[], 0, []]);
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.consoleErrors, []);
  assert.deepEqual(warnings, []);
}

async function fortress() {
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
    if (id === 'pangolinKing') {
      assert(await h.eval(() => {
        const u = window.trace.enemy;
        return !u._guardMark.visible && u._hpFill.material.transparent && u._hpBg.material.transparent
          && u._hpFill.renderOrder > u._hpBg.renderOrder
          && u._hpFill.geometry.parameters.width === u._hpBg.geometry.parameters.width;
      }), '血条底板和红条必须在同一绘制队列中按顺序显示');
      await extraTurn(); // 原作首拍长出背甲，在有甲状态下进入转段
      assert(await h.eval(() => window.trace.enemy._fxLayer.get('bossPlates')?.mesh.visible));
    }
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
}

const works = () => h.eval(() => window.trace.stage()._scene3D.interior.works.state);
const assertClips = async (...expected) => {
  const seen = await h.eval(() => [...window.trace.clips]);
  for (const name of expected) assert(seen.includes(name), name + ' 缺失，实际 ' + seen);
};

async function lateRite() {
  assert.equal((await works()).second, false);
  await h.dbgCall('addBattleEffect', 'player', 'strength', 155);
  await stable();
  await play('punchC', true);
  // 跨过血量线还没亲自行过礼，不能预演。若这拍破防，等它恢复。
  assert.equal((await works()).second, false);
  for (let n = 0; n < 2 && !(await works()).second; n++) await extraTurn();
  assert.equal((await works()).second, true);
  await h.waitFor(() => window.trace.stage()._scene3D.interior.works.late > 0.9);
}

async function palace() {
  for (const [floor, encounter, turns] of [
    [35, ['knightCommander'], 2], [35, ['candleWarden'], 4],
    [35, ['bishopMarchand'], 3], [35, ['oracleYes', 'oracleNo'], 2],
    [30, ['wireGuard', 'lampClerk', 'lateBugler'], 3],
    [31, ['corpGuard', 'corpGuardB', 'killer'], 1],
    [19, ['nymph', 'burnBot', 'recruitGunner'], 2],
  ]) {
    const id = encounter[0];
    await enter(id, encounter, floor);
    if (floor === 35) {
      await h.waitFor(() => window.trace.started && !window.trace.stage()._arrival);
      assert.deepEqual(await h.eval(() => window.trace.arrivals), encounter);
      assert.equal((await works()).entered, true);
    }
    assert.deepEqual(await h.eval(() => [...window.trace.actors].filter(a => !a._fxLayer.body.palace).map(a => a._defId)), []);
    for (let i = 0; i < turns; i++) {
      if (id === 'oracleYes' && i === 1) {
        assert.equal((await works()).pair, -1);
        for (let j = 0; j < 3; j++) await play('guardC', false);
        assert.equal((await works()).pair, 1);
      }
      if (id === 'wireGuard' && i === 1) {
        const rods = () => h.eval(() => {
          const u = window.trace.stage()._snapshot.enemies[0];
          return [u.intention.fx, u.intention.hits ?? 0, u.hp];
        });
        const [, hits, hp] = await rods();
        assert.equal(hits, 4);
        await play('punchB', true);
        assert.deepEqual(await rods(), ['forkedBolt', 3, hp], '打在盾上也要熄针');
        await play('wildFlurryC', true);
        assert.equal((await rods())[0], 'grounded');
      }
      if (id === 'wireGuard' && i === 2) {
        for (let j = 0; j < 3; j++) await play('guardC', false);
        assert.equal(await h.eval(() => window.trace.stage()._snapshot.enemies[1].intention.fx), 'receipt');
      }
      await extraTurn();
      if (id === 'knightCommander' && !i) assert.equal((await works()).guards, 2);
      if (id === 'candleWarden' && i === 2) assert.equal((await works()).toll, 'toll');
    }
    if (id === 'knightCommander') {
      await assertClips('骑士长·点将', '侍从·入列', '侍从·领命');
      await h.dbgCall('killEnemy', 'enemy:1');
      await stable();
      assert.equal((await works()).guards, 1);
      await extraTurn();
      await assertClips('骑士长·亲征');
    } else if (id === 'candleWarden') {
      await assertClips('卡珊·鸣钟');
      await lateRite();
    } else if (id === 'bishopMarchand') {
      await assertClips('马尔尚·倾杯', '马尔尚·回流');
      await lateRite();
    } else if (id === 'oracleYes') {
      await assertClips('让答', '接答', '双使·落杖', '双使·相护');
      await h.dbgCall('killEnemy', 'enemy:0');
      await stable();
      await h.waitFor(() => window.trace.clips.has('杖端落空'));
      assert.equal((await works()).oneLeft, true);
      assert.equal((await works()).pair, -1);
    } else if (id === 'wireGuard') {
      await assertClips('灯税吏·拨珠', '铁卫·卸电', '号手·点名', '应点');
    } else if (id === 'corpGuard') {
      await assertClips('压阵', '檐下短刃');
    }
    await h.waitFor(() => {
      const t = window.trace;
      return !t.stage()._fxScripts.size && ![...t.actors].some(a => a.motion.active || a._sockets.size);
    });
    const actions = await h.eval(() => window.trace.actions);
    for (const name of encounter) assert(actions.includes(name), name + ' 缺动作，当前 ' + actions);
    assert.equal(await h.eval(() => window.__shell.stageManager.cameraDirector._fovOffsets.has('bossEntrance')), false);
    await leave();
    console.log('通过宫殿行动、场景机关和拆台', encounter.join(' / '));
  }
  await enter('quiet', ['candleWarden'], 35);
  for (let i = 0; i < 3; i++) await extraTurn();
  assert.equal((await works()).toll, 'toll');
  for (let i = 0; i < 2; i++) await play('guardC', false, true);
  assert.equal((await works()).toll, 'muted');
  await extraTurn();
  await assertClips('卡珊·止钟');
  assert(!await h.eval(() => window.trace.clips.has('卡珊·鸣钟')));
  await leave();
  console.log('通过降至四张手牌后止钟');
}

try {
  if (!process.argv.includes('--palace')) await fortress();
  await palace();
} finally { await h.close(); }
