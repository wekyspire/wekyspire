// npm run test:interactions:browser。用内存调试档，鼠标坐标由渲染时的热区反算。
// 断言落在实际可见的牌面和浮层上，不能只验证后端牌区、拾取结果或总线消息。
import assert from 'node:assert/strict';
import '../src/core/content/index.js';
import { createRun } from '../src/core/run/runFlow.js';
import { FIRST_CHAPTER_FLOORS } from '../src/core/run/towerLayout.js';
import { enterRoom, setFloor } from '../src/core/debug/ops.js';
import { snapshotRun } from '../src/shell/saves.js';
import { SPOTS } from '../src/shell/foley.js';
import { launch } from './browserHarness.mjs';

const width = Number(process.env.WEKY_WIDTH ?? 1280);
const h = await launch({ viewport: { width, height: Math.round(width * 9 / 16) } });
const p = h.page;
const warnings = [];
p.on('console', m => {
  if (/剧本异常|节拍超时|聚焦反馈失败|\[event\]|WGSL.*error/i.test(m.text())) warnings.push(m.text().slice(0, 300));
});

async function open(tag, floor, room, seed = 9, eventId = null, setup = null) {
  const run = createRun({ seed });
  run.debugMode = true;
  setFloor(run, floor);
  if (room) {
    run.player.money = 300;
    run.player.hp = 29;
    enterRoom(run, room);
    if (eventId) run.roomData = { eventId };
  }
  setup?.(run);
  const key = 'check-' + tag;
  const save = snapshotRun(run);
  await p.route('**/debug-saves/' + key + '.json', r => r.fulfill({ json: save }));
  await h.goto('?debug=1&tickScale=2&save=' + key);
  await h.waitInGame();
  // 静态构建中舞台可能早于启动页就绪，加载页退场前指针仍会被它接住。
  await h.waitFor(() => !document.getElementById('boot-shell'));
  await h.togglePanel(false);
  await h.eval(() => {
    const c = window.__shell.ctrl.value;
    window.testRun = c;
    window.battleStage = () => c.getBattleStage();
    window.roomStage = () => c.getRoomStage();
    window.bridge = () => c.getBattleBridge();
    window.gpuErrors = [];
    window.__shell.stageManager._renderer.backend.device.addEventListener('uncapturederror', e => window.gpuErrors.push(e.error.message));
  });
}

async function clean() {
  assert.deepEqual(await h.eval(() => [window.gpuErrors, window.__shell.stageManager._tickErrorCount]), [[], 0]);
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.consoleErrors, []);
  assert.deepEqual(warnings, []);
}

async function idleHand() {
  await h.waitFor(() => {
    const st = window.battleStage();
    return st?._snapshot?.turn?.side === 'player' && !window.bridge().sequencer.pendingCount
      && [...st._views].every(([id, v]) => st.animator.getState(id) !== 'animating' && !v._transformCancel);
  });
  await h.waitIdleFrames(3);
}

async function checkLoadout() {
  await open('loadout', 1);
  await h.waitStage('prep');
  await h.waitFor(() => window.__quiescence.sample() && !!window.__shell.stageManager._stage?._loadout);
  // 用开局的大剑在顶栏和背包间来回移动。面板会随装卸立即重建，飞行要等落定再放掉贴图。
  for (const drag of [true, false]) {
    for (const fromBar of [true, false]) {
      const src = await h.screenOfUi(fromBar
        ? 'rs._topBar.relicRow.children[0].getWorldPosition(new V())'
        : '[...rs._loadout._icons.values()][0].group.getWorldPosition(new V())');
      await h.eval(fromBar => {
        const st = window.__shell.stageManager._stage;
        const mat = fromBar ? st._topBar.relicRow.children[0].userData.tileMap
          : [...st._loadout._icons.values()][0].mat;
        window.slotRetired = null;
        mat.map.addEventListener('dispose', () => {
          window.slotRetired = [...st._relicFlights].some(g => g.material.map === mat.map) ? '在途' : '落定';
        });
      }, fromBar);
      await p.mouse.move(src.x, src.y);
      await p.mouse.down();
      if (drag) {
        const rect = fromBar ? 'rs._loadout.bagZoneRectWorld()' : 'rs._topBar.stripWorldRect()';
        const dst = await h.screenOfUi(`(r => new V((r.x0+r.x1)/2, (r.y0+r.y1)/2, 0))(${rect})`);
        await p.mouse.move(dst.x, dst.y, { steps: 8 });
      }
      await p.mouse.up();
      await h.waitFor(() => window.slotRetired !== null && !window.__shell.stageManager._stage._relicFlights.size);
      assert.equal(await h.eval(() => window.slotRetired), '落定');
      assert.equal(await h.eval(() => window.testRun.run.player.equippedRelics.includes('greatSword')), !fromBar);
    }
  }
  await clean();
  console.log('通过 · 顶栏和背包之间点选、拖放和飞行图标的寿命');
}

// 震慑只扣 1 行动力后立刻焚毁，扣费与离场间没有伤害/效果快照代为纠正手牌布局。
async function checkBurn() {
  // 用实际焚毁的卡采样，忽略火星自身的局部抖动。
  await open('burn', 1);
  await h.eval(() => window.testRun.startBattle());
  await h.waitBattle();
  await h.waitCutsceneEnd();
  await idleHand();
  await h.dbgCall('addCardToHand', 'shockCard');
  await idleHand();
  assert(await h.eval(() => {
    const st = window.battleStage();
    const id = st._snapshot.hand.find(c => c.defId === 'shockCard').uniqueID;
    const card = st._views.get(id);
    const report = window.burnReport = { ticks: 0, drift: 0, conflict: false, curled: false, sparks: 0, zones: [] };
    const pool = st.particles2Ui;
    const burst = pool.burst.bind(pool);
    pool.burst = (type, count, args) => {
      if (card.burning && args?.to === undefined) report.sparks += count;
      return burst(type, count, args);
    };
    st.model.on('card-zone', e => { if (e.id === id) report.zones.push(e.to); });
    const tick = card.updateBurn.bind(card);
    const anchor = card.position.clone();
    card.updateBurn = dt => {
      if (!report.ticks++) anchor.copy(card.position);
      report.drift = Math.max(report.drift, card.position.distanceTo(anchor));
      report.conflict ||= st.animator.has(id) || st.springs._targets.has(id) || st._heldByDisplay.has(id);
      tick(dt);
      const pos = card.faceMesh.geometry.attributes.position;
      report.curled ||= pos.getZ(pos.count - 1) > 0.3;
      if (report.ticks === 3) {
        st._drainFx.playDrain({ kind: 'mana', amount: 2 });
        st._drainFx.playDrain({ kind: 'ap', amount: 1 });
      }
    };
    return window.bridge().intents.playCard(id);
  }));
  await h.waitFor(() => window.burnReport.ticks > 0 && !window.battleStage()._burning.size);
  await idleHand();
  const report = await h.eval(() => window.burnReport);
  assert.deepEqual(report.zones, ['held', 'burnt']);
  assert(!report.conflict && report.drift < 0.5 && report.curled && report.sparks > 0, JSON.stringify(report));
  await clean();
  console.log('通过 · 震慑扣费后在展示位燃尽，全程无回手和动画争用', report);
}

async function checkGrip() {
  await open('grip', 12, null, 9, null, run => { run.encounter = ['snowwolf']; });
  await h.eval(() => window.testRun.startBattle());
  await h.waitBattle();
  await h.waitCutsceneEnd();
  await idleHand();
  const pos = await h.eval(() => {
    const st = window.battleStage(), sm = window.__shell.stageManager;
    for (const c of st._snapshot.hand) {
      const id = c.uniqueID, view = st._views.get(id);
      if (!window.bridge().intents.canPlayCard(id)) continue;
      const { x, y, z } = view.position;
      const point = sm.worldToScreen(x - 0.6, y + 4, z, sm.uiCamera);
      const hit = st.picker.pick(point.x, point.y);
      if (hit.kind !== 'card' || hit.id !== id) continue;
      window.grip = { view, id };
      return point;
    }
  });
  assert(pos, '需要一张可打出的手牌');
  await p.mouse.move(pos.x, pos.y);
  await h.waitFor(() => window.grip.view.paper.focus > 0.7);
  await p.mouse.down();
  await p.mouse.move(width * 0.57, width * 0.33, { steps: 3 });
  await h.waitFor(() => window.grip.view.paper.pressure > 0.4);
  await p.dispatchEvent('#stage-canvas', 'pointercancel');
  await p.mouse.up();
  await h.waitFor(() => !window.grip.view.paper.focus && !window.grip.view.paper.pressure);
  assert.deepEqual(await h.eval(() => {
    const st = window.battleStage(), { view, id } = window.grip;
    return [st.animator.getState(id), st.model.getZone(id), view.paper.held, st._dragging, st._aiming];
  }), ['idle', 'hand', false, null, null]);
  await clean();
  console.log('通过 · 拖牌途中丢失指针，撤销出牌并放平纸面');
}

async function checkCompanion() {
  await open('remi', 12, null, 2712, null, run => { run.storyMode = true; run.encounter = ['snowwolf']; });
  await h.eval(() => {
    window.towerBar = window.__shell.stageManager._stage._statusBar;
    window.testRun.startBattle();
  });
  for (let pass = 0; pass < 24; pass++) {
    await h.waitFor(() => !!window.battleStage() || !!document.querySelector('.dialogue'));
    if (await h.eval(() => !!window.battleStage())) break;
    await h.cutsceneAdvance();
  }
  await h.waitBattle();
  await h.waitCutsceneEnd();
  await idleHand();
  assert(await h.eval(() => {
    const st = window.battleStage();
    const { _statusBar: bar, _unitArt: art } = st;
    const maps = b => [b._avatarMaterial.map, b._remiAvatarMaterial.map, b.apCoin._coinMaterial.map, b.manaCrystal._crystalMaterial.map];
    const before = maps(bar), crystal = bar.manaCrystal;
    const geometry = crystal._crystal.geometry;
    const sameMaps = () => before.every((t, i) => t === maps(bar)[i]);
    // 模拟另一张单位图加载完成。状态栏曾在此重复销毁仍在渲染的头像。
    art._emitLoad('test:another-unit');
    if (!sameMaps() || !before.every(t => t?.userData.shared && Math.max(t.image.width, t.image.height) <= 512)) return false;
    if (!before.slice(0, 3).every((t, i) => t === maps(window.towerBar)[i])) return false;
    const { _current: current, _max: max } = crystal;
    crystal.setValue(1, max);
    const lit = crystal._crystalMaterial.map;
    crystal.setValue(2, max);
    if (lit !== crystal._crystalMaterial.map) return false;
    crystal.setValue(0, max);
    if (lit === crystal._crystalMaterial.map) return false;
    crystal.setValue(current, max);
    if (!sameMaps() || geometry !== crystal._crystal.geometry) return false;
    const fox = [...st._units.values()].find(u => u.side === 'ally');
    const wolf = [...st._units.values()].find(u => u._defId === 'snowwolf');
    const actors = [fox, wolf].map(actor => ({ actor, origin: actor.footPoint(), reached: 0, hidden: false }));
    const stop = window.__shell.stageManager.onTick(() => {
      for (const a of actors) {
        a.reached = Math.max(a.reached, a.origin.distanceTo(a.actor.footPoint()));
        a.hidden ||= !a.actor._readouts.visible;
      }
    });
    window.rushTest = { actors, stop };
    return window.bridge().intents.endTurn();
  }));
  await idleHand();
  const result = await h.eval(() => {
    const { actors, stop } = window.rushTest;
    stop();
    return actors.map(({ actor, origin, reached, hidden }) => [
      reached > 30, hidden, actor._readouts.visible, origin.distanceTo(actor.footPoint()) < 0.001,
      origin.distanceTo(actor.position) < 0.001, !actor.motion.active,
    ]);
  });
  assert.deepEqual(result, Array(2).fill([true, true, true, true, true, true]));
  await clean();
  console.log('通过 · 跨场景头像与魏启贴图复用、故事模式瑞米出击、雪狼扑咬与落地归位');
}

async function checkWolf() {
  await open('wolf', 12, null, 9, null, run => { run.encounter = ['snowwolf']; });
  await h.eval(() => window.testRun.startBattle());
  await h.waitBattle();
  await h.waitCutsceneEnd();
  await idleHand();
  await h.eval(() => {
    const sounds = window.battleStage()._sounds;
    const play = sounds.play;
    window.snowSounds = [];
    sounds.play = (name, options) => { window.snowSounds.push(name); play(name, options); };
  });
  assert(await h.eval(() => window.bridge().intents.endTurn()));
  await idleHand();
  const state = await h.eval(() => {
    const s = window.battleStage(), e = s._snapshot.enemies[0], unit = s._units.get(e.uniqueID);
    return [e.guard.threshold, e.effects.find(x => x.effectId === 'defense')?.stacks,
      unit._fxRows.some(row => row.name === 'fx:defense'), e.intention.note];
  });
  assert.deepEqual(state.slice(0, 3), [36, 2, true]);
  assert(state[3].includes('震慑'));
  const pos = await h.screenOfWorld("Array.from(window.battleStage()._units.values()).find(u => u.side === 'enemy')._intention.getWorldPosition(new V())");
  await p.mouse.move(pos.x, pos.y);
  const tip = p.locator('.tooltip');
  await tip.waitFor({ state: 'visible', timeout: 4000 });
  assert.equal((await tip.innerText()).replace(/\s/g, ''), '雪狼的意图削弱');
  await p.mouse.move(5, 5);
  for (let i = 0; i < 2; i++) {
    assert(await h.eval(() => window.bridge().intents.endTurn()));
    await idleHand();
  }
  assert(await h.eval(() => {
    const stage = window.battleStage();
    const wolf = [...stage._units.values()].find(u => u._defId === 'snowwolf');
    const clips = new Set(), home = wolf.footPoint();
    const stop = window.__shell.stageManager.onTick(() => {
      const track = wolf.motion.track('approach');
      if (track) clips.add(track.clip.name);
    });
    window.packTest = { wolf, clips, home, stop };
    return window.bridge().intents.endTurn();
  }));
  await idleHand();
  const pack = await h.eval(() => {
    const { wolf, clips, home, stop } = window.packTest;
    stop();
    return { clips: [...clips], restored: wolf._readouts.visible && wolf.footPoint().distanceTo(home) < 0.001 && !wolf.motion.active };
  });
  assert.equal(await h.eval(() => window.snowSounds.filter(s => s === 'howl').length), 2);
  assert(pack.restored);
  assert.deepEqual(pack.clips.filter(n => n !== '蹬地退回'), ['踏雪扑咬', '侧头追咬', '顿足撕扯']);
  await clean();
  console.log('通过 · 雪狼防御与意图悬停，跨四回合近身三连后归位');
}

async function checkHand() {
  // 这组首层奖励包含术语、效果和引用卡。先从战斗打到奖励，避免跳阶段绕过 HUD 卸载。
  await open('hand', 1, null, 227);
  await h.eval(() => window.testRun.startBattle());
  await h.waitBattle();
  await h.waitCutsceneEnd();
  await idleHand();
  // 牌堆有计数，画廊只留标题。点空白处照常关闭。
  await h.clickAt(await h.screenOfUi('rs._piles.deck.getWorldPosition(new V())'));
  await h.waitFor(() => window.battleStage()._viewer.opened);
  assert.deepEqual(await h.eval(() => {
    const st = window.battleStage(), deck = st._viewer;
    return [deck._title.name, deck.children.length - deck.count, deck.count === st._snapshot.zones.deck.length];
  }), ['牌库', 2, true]); // 除卡牌外只有背板和标题
  await p.mouse.click(47, 133);
  await h.waitFor(() => !window.battleStage()._viewer.opened);
  assert.equal(await h.eval(() => window.battleStage()._viewer.children.length), 0);
  await h.dbgCall('gainApInBattle', 10);
  await h.dbgCall('addCardToHand', 'slashC');
  await h.dbgCall('addCardToHand', 'whetstoneA');
  await idleHand();
  const id = await h.eval(() => window.battleStage()._snapshot.hand.find(c => c.defId === 'slashC').uniqueID);
  assert(await h.eval(() => window.bridge().intents.playCard(
    window.battleStage()._snapshot.hand.find(c => c.defId === 'whetstoneA').uniqueID)));
  await idleHand();
  assert(await p.evaluate(uid => window.bridge().intents.playCard(uid, window.battleStage()._snapshot.enemies[0].uniqueID), id));
  await idleHand();
  for (let i = 0; i < 3; i++) {
    assert.equal(await p.evaluate(uid => window.battleStage().model.getZone(uid), id), 'deck');
    await h.dbgCall('drawCard', 'rockCleaveB');
    await idleHand();
    const state = await p.evaluate(uid => {
      const st = window.battleStage(), view = st._views.get(uid);
      const { x, y, z } = view.position;
      const sm = window.__shell.stageManager;
      const pos = sm.worldToScreen(x, y, z, sm.uiCamera);
      return [view.cardData.defId, st.model.getZone(uid), view.visible, view.faceMesh.visible,
        view.faceMesh.material.opacity, view.scale.x > 0.5, st.picker.pick(pos.x, pos.y).id,
        view.paper.back?.visible, view.paper.flip, view.fx.visible];
    }, id);
    assert.deepEqual(state, ['rockCleaveB', 'hand', true, true, 1, true, id, false, 0, true], '裂石斩回手 ' + (i + 1));
    if (i < 2) {
      assert(await p.evaluate(uid => window.bridge().intents.dumpCards([uid]), id));
      await idleHand();
    }
  }
  assert.equal(await h.eval(() => window.bridge().sequencer.timeoutCount), 0);
  await h.dbgCall('killAllEnemies');
  await h.waitStage('reward');
  await h.waitFor(() => window.battleStage().panel?._cards.length === 3 && !window.bridge());
  await h.waitIdleFrames(5);
  const regions = await h.eval(() => {
    const sm = window.__shell.stageManager;
    const f = document.getElementById('game-frame').getBoundingClientRect();
    return window.battleStage().panel._cards.flatMap(({ object: o }) => o.hitRegions.map(({ rect: b, type, payload }) => {
      const { width, height } = o._layoutSize;
      const v = o.localToWorld(o.position.clone().set(
        ((b.x + b.w / 2) / width - 0.5) * o.cardWidth,
        (0.5 - (b.y + b.h / 2) / height) * o.cardHeight, 0));
      const { x, y } = sm.worldToScreen(v.x, v.y, v.z, sm.uiCamera);
      return { type, payload, x: x + f.left, y: y + f.top };
    }));
  });
  const tip = p.locator('.tooltip');
  for (const type of ['named', 'card', 'effect', 'named', 'effect']) {
    const pt = regions.find(r => r.type === type);
    assert(pt, '当前奖励缺少词条 ' + type);
    await p.mouse.move(pt.x, pt.y);
    await tip.waitFor({ state: 'visible', timeout: 3000 });
    if (type === 'card') assert(await tip.locator('.tip-card').isVisible());
    else assert((await tip.innerText()).includes(pt.payload.name));
    await p.mouse.move(pt.x + 1, pt.y);
    assert(await tip.isVisible());
    await p.mouse.move(50, 520);
    await tip.waitFor({ state: 'hidden', timeout: 2000 });
  }
  const pt = regions.find(r => r.type === 'effect');
  await p.mouse.move(50, 102);
  await p.mouse.down();
  await p.mouse.move(pt.x, pt.y);
  await p.mouse.up();
  await h.waitIdleFrames(4);
  assert.equal(await h.eval(() => window.testRun.run.gameStage), 'reward', '从背板拖到奖励不应领牌');
  await p.mouse.click(pt.x, pt.y);
  await h.waitFor(() => window.testRun.run.floor === 2 && !window.battleStage());
  await h.waitCutsceneEnd();
  assert(await h.eval(() => window.testRun.run.player.deck.some(c => c.defId === 'carefulStrikeC')));
  assert.equal(await tip.count(), 0);
  await clean();
  console.log('通过 · 斩进阶、弃牌再抽、奖励页三类词条、点词条领牌、离场清理');
}

async function checkEvent() {
  await open('event', 3, 'event');
  const dialogue = p.locator('.dialogue');
  await dialogue.waitFor({ state: 'visible' });
  await h.waitFor(() => !window.testRun.sceneWipe.state.active);
  for (let i = 0; i < 8 && !await dialogue.locator('.choices').count(); i++) {
    await p.mouse.click(60, 150);
    await h.waitIdleFrames(2);
  }
  await dialogue.locator('.choices button:enabled').last().click();
  await h.waitFor(() => window.testRun.run.roomData?.eventResolved && !!document.querySelector('.dialogue .hint'));
  // 结尾不能以同文重挂。检查整段起幕，包含两个 rAF 之间短暂出现又被摘走的节点。
  await h.eval(() => {
    window.reappeared = [];
    window.eventBg = document.querySelector('.dialogue .bgimg');
    window.watchBox = new MutationObserver(list => {
      for (const rec of list) for (const n of rec.addedNodes) {
        if (n.nodeType === 1 && (n.matches('.dialogue .box') || n.querySelector('.dialogue .box'))) window.reappeared.push(n.textContent);
      }
    });
    window.watchBox.observe(document.body, { childList: true, subtree: true });
  });
  await p.mouse.click(60, 150);
  await h.waitFor(() => window.testRun.sceneWipe.state.phase === 'cover');
  assert.equal(await dialogue.locator('.box').count(), 0);
  assert(await h.eval(() => window.eventBg?.isConnected));
  await h.waitFor(() => window.testRun.run.floor === 4 && !window.testRun.sceneWipe.state.active);
  assert.deepEqual(await h.eval(() => { window.watchBox.disconnect(); return window.reappeared; }), []);
  assert.equal(await dialogue.count(), 0);
  await clean();
  console.log('通过 · 事件结尾只显示一次，底图留至切幕全黑');
}

async function settleRoom(focus, canLeave = true) {
  await h.waitFor(() => {
    const st = window.roomStage(), c = window.testRun;
    return st && !st._camTween && !st.uiBusy && !c.sequencer.pendingCount && !c.sceneWipe.state.active
      && c.cutscene.state.mode === 'idle';
  });
  await h.waitIdleFrames(3);
  await clean();
  assert.deepEqual(await h.eval(() => {
    const st = window.roomStage();
    return [st._focused, st._panelKind, st._back.visible, st._continue.visible];
  }), [focus, focus, !!focus, !focus && canLeave]);
}

async function clickMarker(name) {
  const pt = await h.screenOfWorld(`rs._markers.find(m => m.name === '${name}').marker._hit.getWorldPosition(new V())`);
  assert(await h.clickAt(pt));
  await settleRoom(name);
}

async function leave(floor) {
  assert(await h.eval(() => window.roomStage()._continue.visible));
  await h.clickAt(await h.screenOfUi('rs._continue.getWorldPosition(new V())'));
  await h.waitFor(() => !window.roomStage() && !window.testRun.sceneWipe.state.active);
  assert.equal(await h.eval(() => window.testRun.run.floor), floor + 1);
  assert.equal(await h.eval(() => window.testRun.sequencer.timeoutCount), 0);
  await clean();
}

async function checkDetours() {
  // 三条出口与普通事件的区别在于黑幕中点会新建舞台。夜班邮局的进店选项没有结果页。
  for (const [id, floor, choice, target] of [
    ['nightPost', 33, 1, 'shop'], ['restEvent', 3, 0, 'campRest'], ['challenge', 3, 1, 'battle'],
  ]) {
    await open(id, floor, 'event', 9, id);
    const dialogue = p.locator('.dialogue');
    await dialogue.waitFor({ state: 'visible' });
    await h.waitFor(() => !window.testRun.sceneWipe.state.active);
    for (let i = 0; i < 10 && !await dialogue.locator('.choices').count(); i++) {
      await p.mouse.click(60, 150);
      await h.waitIdleFrames(2);
    }
    await h.eval(() => {
      window.boxMounts = 0;
      window.watchBox = new MutationObserver(list => {
        for (const rec of list) for (const n of rec.addedNodes) {
          if (n.nodeType === 1 && (n.matches('.dialogue .box') || n.querySelector('.dialogue .box'))) window.boxMounts++;
        }
      });
      window.watchBox.observe(document.body, { childList: true, subtree: true });
    });
    await dialogue.locator('.choices button').nth(choice).click();
    const resultPage = id !== 'nightPost';
    if (resultPage) {
      await h.waitFor(() => window.testRun.run.roomData?.eventResolved && !!document.querySelector('.dialogue .hint'));
      await p.mouse.click(60, 150);
    }
    await h.waitFor(() => window.testRun.sceneWipe.state.phase === 'cover');
    assert.equal(await dialogue.locator('.box').count(), 0);
    assert.equal(await h.eval(() => { window.watchBox.disconnect(); return window.boxMounts; }), resultPage ? 1 : 0);
    if (target === 'battle') {
      await h.waitBattle();
      await h.waitCutsceneEnd();
      await idleHand();
    } else {
      await settleRoom(null);
      assert.equal(await h.eval(() => window.testRun.run.currentRoom), target);
      if (target === 'campRest') {
        assert.deepEqual(await h.eval(() => window.roomStage()._markers.map(m => m.name)), ['camp']);
        await clickMarker('camp');
        assert(await h.clickPanelBtn('camp:rest'));
        await h.waitFor(() => !window.roomStage() && !window.testRun.sceneWipe.state.active);
        assert.equal(await h.eval(() => window.testRun.run.floor), floor + 1);
      } else {
        await leave(floor);
      }
    }
    await clean();
    console.log('通过 · 事件转入 ' + target);
  }
}

async function checkCamp() {
  // 拉长这次进房的环境音淡入，保证首次推近篝火时原曲线仍在执行。
  await p.addInitScript(() => {
    if (!location.search.includes('save=check-camp')) return;
    // 用浏览器最终实际排入的音源校验音画挂接，音频缓冲区仍由游戏自己下载并解码。
    const start = AudioBufferSourceNode.prototype.start;
    window.roomSounds = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (args.length === 3) window.roomSounds.push(Math.round(args[1] * 1000));
      return start.apply(this, args);
    };
    const proto = AudioParam.prototype;
    const original = proto.setValueCurveAtTime;
    proto.setValueCurveAtTime = function (curve, start, duration) {
      return original.call(this, curve, start, duration === 1.2 ? 12 : duration);
    };
  });
  await open('camp', 4, 'campTraining');
  await settleRoom(null, false);
  assert(!await h.eval(() => window.roomStage()._continue.visible));
  assert.deepEqual(await h.eval(() => window.roomStage()._markers.filter(m => m.marker.visible && m.marker._hit)
    .map(m => m.name).sort()), ['camp', 'training']);
  await clickMarker('camp');
  const hp = await h.eval(() => {
    const st = window.roomStage();
    const seen = window.campBeats = [];
    for (const name of ['strike', 'rest']) {
      const run = st._camp[name].bind(st._camp);
      st._camp[name] = () => { seen.push(name); run(); };
    }
    return window.testRun.run.player.hp + st._snap.camp.heal;
  });
  assert(await h.clickPanelBtn('camp:rest'));
  await h.waitFor(() => !window.roomStage()._room.campfire.level && !window.roomStage()._focused);
  await settleRoom(null, false);
  assert.deepEqual(await h.eval(() => {
    const st = window.roomStage();
    return [window.testRun.run.player.hp, st._room.lighting.torches.find(t => t.campfire).light.intensity,
      st._markers.find(m => m.name === 'camp').marker.visible];
  }), [hp, 0, false]);
  assert.deepEqual(await h.eval(() => window.campBeats), ['rest']);
  await clickMarker('training');
  await h.clickPanelBtn('train:begin');
  const dialogue = p.locator('.dialogue');
  await dialogue.waitFor({ state: 'visible' });
  assert.deepEqual(await h.eval(() => window.campBeats), ['rest', 'strike'], '第一次晋升应等到落拳');
  const heard = await h.eval(() => window.roomSounds);
  for (const sound of ['embers', 'oak', 'steel']) assert(heard.includes(SPOTS[sound][0]), sound + ' 未实际播放 ' + heard);
  assert(heard.includes(SPOTS.boot[0]) || heard.includes(SPOTS.heel[0]), '骑士走到桩前应有落脚声');
  await h.waitFor(() => !window.testRun.sceneWipe.state.active);
  await p.mouse.click(80, 125);
  await dialogue.locator('.choices button:enabled').first().click();
  await h.waitFor(() => window.testRun.run.gameStage === 'room' && !!document.querySelector('.dialogue .hint'));
  await p.mouse.click(80, 125);
  await settleRoom('training');
  assert.equal(await h.eval(() => window.testRun.run.player.trainingCount), 1);
  assert.deepEqual(await h.panelIds(), ['train:roll']);
  assert.equal(await h.eval(() => window.roomStage()._room.campfire.level), 0);
  assert(await h.clickPanelBtn('train:roll'));
  await h.waitFor(() => window.roomStage().cardPicker?.opened);
  await h.waitIdleFrames(4);
  assert(!await h.eval(() => window.roomStage()._back.visible));
  await h.clickAt(await h.screenOfUi("rs.cardPicker._buttons.get('picker:back').getWorldPosition(new V())"));
  await settleRoom('training');
  assert(await h.eval(() => window.testRun.run.roomData.optionalDone));
  await h.clickAt(await h.screenOfUi('rs._back.getWorldPosition(new V())'));
  await settleRoom(null);
  await leave(4);
  console.log('通过 · 先休整、熄火、首次进阶、继续训练、退回全景再离房');
}

async function checkRejoin() {
  // 两种选择都让瑞米归队。单独找回不治疗，事件营地还会在火灭后直接切幕。
  for (const [room, choice] of [['campTraining', 'recoverRemi'], ['campRest', 'rest']]) {
    await open('rejoin-' + choice, 4, room, 9, null, run => {
      run.storyMode = true;
      run.remi.drivenOff = true;
    });
    await settleRoom(null, room === 'campRest');
    await clickMarker('camp');
    const hp = await h.eval(() => {
      const stage = window.roomStage();
      const fox = () => stage.scene.getObjectByName('room-unit:remi');
      if (fox()) throw new Error('失散时不应提前入镜');
      const seen = window.rejoin = { first: null, landed: null, count: 0 };
      seen.stop = window.__shell.stageManager.onTick(() => {
        const actor = fox();
        if (!actor) return;
        seen.count = Math.max(seen.count, stage.scene.children.filter(o => o.unitName === 'remi').length);
        seen.first ??= actor.position.x;
        if (!actor.moving && actor.pose === 'happy' && actor._body.visible) seen.landed = actor.position.x;
      });
      return window.testRun.run.player.hp;
    });
    assert(await h.clickPanelBtn('camp:' + choice));
    if (room === 'campRest') {
      await h.waitFor(() => !window.roomStage() && !window.testRun.sceneWipe.state.active);
    } else {
      await h.waitFor(() => !window.roomStage()._focused);
      await settleRoom(null, false);
    }
    const state = await h.eval(() => {
      const s = window.rejoin, run = window.testRun.run;
      s.stop();
      return [s.count, s.first != null && s.landed != null && s.landed > s.first, run.remi.drivenOff, run.player.hp];
    });
    assert.deepEqual(state.slice(0, 3), [1, true, false]);
    assert(choice === 'rest' ? state[3] > hp : state[3] === hp);
    if (room === 'campTraining') {
      // 归队后剧本应能立即接手同一演员。台词前等动作落定，再交还闲动作。
      assert(await h.eval(async () => {
        const st = window.roomStage(), actor = st.scene.getObjectByName('room-unit:remi');
        await window.testRun.cutscene.play({ steps: [{ type: 'unit', cmds: [
          { unit: 'remi', op: 'pose', name: 'curious', wait: true },
          { unit: 'remi', op: 'wander', on: true },
        ] }] });
        const track = actor.motion.track('action');
        return actor.pose === 'curious' && !!track && track.ms === track.clip.duration && !track.clock;
      }));
    }
    await clean();
  }
  console.log('通过 · 失散的瑞米从画外归队、剧本接手，单独找回和一同休整的治疗不同');
}

async function checkTrainingUpgrade() {
  await open('upgrade', 16, 'campTraining', 9, null, run => {
    run.route = 'body';
    Object.assign(run.player, { trainingCount: 1, ascensionCount: 1, bodyLevel: 1 });
  });
  await settleRoom(null, false);
  await clickMarker('training');
  assert(await h.clickPanelBtn('train:begin'));
  await settleRoom('training');
  const before = await h.eval(() => window.testRun.run.player.deck.length);
  assert(await h.clickPanelBtn('train:roll'));
  await h.waitFor(() => window.roomStage().cardPicker?.opened);
  await h.waitIdleFrames(4);
  assert(await h.clickPickerCard(0));
  assert(await h.clickPickerConfirm());
  await h.waitFor(() => window.testRun.run.roomData?.pendingUpgrade?.mode === 'twoC'
    && window.roomStage().cardPicker?.opened);
  assert(await h.eval(() => window.roomStage()._available('training')), '升级未结清时训练桩仍可用');
  await h.waitIdleFrames(4);
  assert.equal(await h.eval(() => window.testRun.run.player.deck.length), before + 1);
  assert(await h.clickPickerCard(0));
  assert(await h.clickPickerConfirm());
  assert(await h.eval(() => window.roomStage().cardPicker?.opened), '只选一张不能提前结算两次升级');
  assert(await h.clickPickerCard(1));
  assert(await h.clickPickerConfirm());
  await settleRoom('training');
  assert.equal(await h.eval(() => window.testRun.run.player.deck.filter(c => c.defId === 'punchB').length), 2);
  assert(!await h.eval(() => window.testRun.run.roomData.pendingUpgrade));
  assert(!await h.eval(() => window.roomStage()._available('training')), '升级已完成时不再提示训练');
  await p.keyboard.press('Escape');
  await settleRoom(null);
  await clickMarker('camp');
  assert(await h.clickPanelBtn('camp:rest'));
  await h.waitFor(() => !window.roomStage()._focused);
  await settleRoom(null);
  await leave(16);
  console.log('通过 · 先训练、两张升级、休整与离场');
}

async function checkShop() {
  const goodsPt = i => h.screenOfWorld(`rs.rigs.get('shop').goodsTargets().find(t => t.index === ${i}).object.getWorldPosition(new V())`);
  await open('shop', 5, 'shop');
  await settleRoom(null);
  const read = () => h.eval(() => {
    const { player, bank } = window.testRun.run;
    return [player.money, player.hp, bank.deposit];
  });
  // 未聚焦前，直接点瓶子也只能推近，不能扣款。
  await h.clickAt(await goodsPt(0));
  await settleRoom('shop');
  assert.deepEqual(await read(), [300, 29, 0]);
  const tip = p.locator('.tooltip');
  for (const i of [2, 1, 0]) {
    const pt = await goodsPt(i);
    await p.mouse.move(pt.x, pt.y);
    await tip.waitFor({ state: 'visible', timeout: 3000 });
    assert.equal(await p.evaluate(({x, y}) => window.roomStage()._picker.pick(x,y).id, pt), 'room:goods:' + i);
  }
  const pos = await goodsPt(0);
  await p.mouse.dblclick(pos.x, pos.y);
  await h.waitFor(() => window.testRun.run.shop.items[0].sold);
  assert.equal(await tip.count(), 0);
  assert.deepEqual(await h.eval(() => window.roomStage().rigs.get('shop').goodsTargets().map(t => t.index)), [1, 2]);
  await settleRoom('shop');
  assert.deepEqual(await read(), [280, 46, 0]);
  const size = await h.eval(() => window.testRun.run.player.deck.length);
  await h.clickAt(await goodsPt(1));
  await h.waitFor(() => window.roomStage().cardPicker?.opened);
  await h.waitIdleFrames(4);
  const cancel = await h.screenOfUi("rs.cardPicker._buttons.get('picker:back').getWorldPosition(new V())");
  await p.mouse.move(60, 140);
  await p.mouse.down();
  await p.mouse.move(cancel.x, cancel.y);
  await p.mouse.up();
  assert(await h.eval(() => window.roomStage().cardPicker.opened), '拖到取消键不能丢掉卡包');
  assert(await h.clickPickerCard(0));
  assert(await h.clickPickerConfirm());
  await settleRoom('shop');
  assert.equal(await h.eval(() => window.testRun.run.player.deck.length), size + 1);
  assert.deepEqual(await read(), [260, 46, 0]);
  await p.keyboard.press('Escape');
  await settleRoom(null);
  await clickMarker('bank');
  assert(await h.clickPanelBtn('bank:deposit:33'));
  await settleRoom('bank');
  assert.deepEqual(await read(), [175, 46, 85]);
  assert(await h.clickPanelBtn('bank:withdraw'));
  await settleRoom('bank');
  assert.deepEqual(await read(), [260, 46, 0]);
  await h.clickAt(await h.screenOfUi('rs._back.getWorldPosition(new V())'));
  await settleRoom(null);
  await clickMarker('shop');
  // 候选图、文字和收下后的大图都只在对应界面存活。
  await h.clickAt(await goodsPt(2));
  await h.waitFor(() => window.roomStage().relicPicker?.opened);
  await h.waitIdleFrames(4);
  const chosen = await h.eval(() => {
    const items = window.roomStage().relicPicker._entries;
    window.packMaps = new Set();
    for (const e of items) e.obj.traverse(o => {
      const tex = o.material?.map;
      if (!tex) return;
      window.packMaps.add(tex);
      tex.addEventListener('dispose', () => window.packMaps.delete(tex));
    });
    return [items[0].key, items[0].obj._art.material.map?.image.width, window.packMaps.size];
  });
  assert(chosen[1] > 0 && chosen[1] <= 512 && chosen[2] > 3);
  assert(await h.clickRelicCard(0));
  assert(await h.clickPickerConfirm());
  await h.waitFor(() => window.roomStage().showcasing && !window.packMaps.size);
  await h.eval(() => {
    const tex = window.roomStage().uiScene.getObjectByName('itemShowcase')._art.material.map;
    tex.addEventListener('dispose', () => { window.showcaseRetired = true; });
  });
  await h.clickAt({ x: width * 0.12, y: width * 0.2 });
  await settleRoom('shop');
  await h.waitFor(() => !!window.showcaseRetired);
  assert(await h.eval(id => window.testRun.run.player.relics.includes(id), chosen[0]));
  assert.equal(await h.eval(() => window.roomStage().rigs.get('shop').goodsTargets().length), 0);
  await p.keyboard.press('Escape');
  await settleRoom(null);
  await clickMarker('slot');
  assert.deepEqual(await h.panelIds(), ['slot:spin']);
  await p.keyboard.press('Escape');
  await settleRoom(null);
  await leave(5);
  console.log('通过 · 柜台聚焦、货品悬停、购买防连点、卡包与遗物包领取、银行存取、老虎机进退');
}

async function checkBankRisk() {
  await open('risk', 5, 'shop');
  await settleRoom(null);
  await clickMarker('bank');
  assert(await h.clickPanelBtn('bank:overdraft:yellow'));
  await h.waitFor(() => !!document.querySelector('.dialogue .hint'));
  await p.mouse.click(55, 127);
  await h.waitCutsceneEnd();
  await h.waitFor(() => !!window.roomStage()._room.group.getObjectByName('demonPick:0'));
  await h.waitIdleFrames(4);
  await p.keyboard.press('Escape');
  assert.deepEqual(await h.eval(() => {
    const st = window.roomStage();
    return [st._focused, st._back.visible, st._continue.visible, window.testRun.run.player.money];
  }), ['slot', false, false, 315]);
  for (const i of [0, 2, 1]) {
    const pt = await h.screenOfWorld(`rs._room.group.getObjectByName('demonPick:${i}').getWorldPosition(new V())`);
    await p.mouse.move(pt.x, pt.y);
    assert.equal(await p.evaluate(({ x, y }) => window.roomStage()._picker.pick(x, y).id, pt), 'room:demon:' + i);
    await p.locator('.tooltip').waitFor({ state: 'visible', timeout: 3000 });
    if (i === 1) await p.mouse.click(pt.x, pt.y);
  }
  await h.waitFor(() => !window.testRun.run.bank.pendingRoll);
  await settleRoom('bank');
  assert.equal(await p.locator('.tooltip').count(), 0);
  await p.keyboard.press('Escape');
  await settleRoom(null);
  await leave(5);
  console.log('通过 · 透支、三个转轮的词条、选择前锁定、结算后回银行');
}

// 交易只响应已经上屏的余额变更。提款、刷新同一面板和免费摇奖都不能再敲一次铃。
async function checkPalaceRooms() {
  await open('counter', 23, 'shop', 1);
  await settleRoom(null);
  await h.eval(() => {
    const st = window.roomStage();
    const receipt = st._room.interior.interactions.paid;
    const play = receipt.respond;
    window.bells = [];
    receipt.respond = (prop, data) => {
      window.bells.push(st._focused);
      play(prop, data);
    };
  });
  await clickMarker('bank');
  assert(await h.clickPanelBtn('bank:deposit:all'));
  await settleRoom('bank');
  await h.eval(() => { const s = window.roomStage(); s.setPanel(s._snap); });
  assert(await h.clickPanelBtn('bank:withdraw'));
  await settleRoom('bank');
  assert.deepEqual(await h.eval(() => window.bells), ['bank']);
  await p.keyboard.press('Escape');
  await settleRoom(null);
  await clickMarker('slot');
  const receipts = ['bank'];
  for (let i = 0; i < 2; i++) {
    const paid = await h.eval(() => !window.roomStage()._snap.slot.freeRolls);
    if (paid) receipts.push('slot');
    assert(await h.clickPanelBtn('slot:spin'));
    await settleRoom('slot');
    assert.deepEqual(await h.eval(() => window.bells), receipts);
  }
  assert.deepEqual(receipts, ['bank', 'slot']);
  const visit = story => open(story ? 'lodge' : 'solo-lodge', 34, 'campTraining', 2712, null, run => {
    run.route = 'body';
    Object.assign(run.player, { trainingCount: 1, ascensionCount: 1, bodyLevel: 1 });
    run.storyMode = story;
  });
  await visit(true);
  // 正式版故事只开放到第一章。核对上限后用肉鸽档进值房，开发服额外验瑞米。
  const solo = await h.eval(() => window.testRun.run.totalFloors) === FIRST_CHAPTER_FLOORS;
  if (solo) {
    assert.equal(await h.eval(() => window.testRun.run.floor), FIRST_CHAPTER_FLOORS);
    await visit(false);
  }
  await settleRoom(null, false);
  assert.deepEqual(await h.eval(() => [window.testRun.run.floor,
    !!window.roomStage().scene.getObjectByName('room-unit:remi')]), [34, !solo]);
  await h.eval(() => {
    const st = window.roomStage();
    window.echoes = [];
    const hit = st._room.interior.interactions.impact, play = hit.respond;
    hit.respond = (p, data) => { window.echoes.push('impact'); play(p, data); };
    for (const name of window.testRun.run.storyMode ? ['knight', 'remi'] : ['knight']) {
      const actor = st.scene.getObjectByName('room-unit:' + name);
      const act = actor.setPose.bind(actor);
      actor.setPose = (pose, opts) => { window.echoes.push(pose); return act(pose, opts); };
    }
  });
  await h.waitFor(() => window.echoes.includes('rain') && (!window.testRun.run.storyMode || window.echoes.includes('ears')));
  await clickMarker('training');
  assert(await h.clickPanelBtn('train:begin'));
  await settleRoom('training');
  assert.equal(await h.eval(() => window.echoes.filter(e => e === 'impact').length), 1);
  console.log('通过 · 南孚宫的交易、听雷与打桩');
}

async function checkSlot() {
  await open('gift', 5, 'shop', 1);
  await settleRoom(null);
  await clickMarker('slot');
  for (let i = 0; i < 3; ++i) {
    const money = await h.eval(() => {
      const { cost, freeRolls } = window.roomStage()._snap.slot;
      return window.testRun.run.player.money - (freeRolls ? 0 : cost);
    });
    assert(await h.eval(() => {
      const st = window.roomStage(), b = st._panel._buttons.get('slot:spin').data;
      return b.label === '拉杆' && b.affordable && b.coinCost === (st._snap.slot.freeRolls ? 0 : st._snap.slot.cost);
    }));
    const paid = await h.eval(() => !window.roomStage()._snap.slot.freeRolls);
    const pt = await h.screenOfUi("rs._panel._buttons.get('slot:spin').getWorldPosition(new V())");
    await p.mouse.dblclick(pt.x, pt.y);
    await h.waitFor(() => window.roomStage()._snap.slot.spinning);
    assert.equal(await h.eval(() => {
      const slot = window.roomStage()._markers.find(m => m.name === 'slot');
      return slot.entry.parts.body.children.some(child => child.userData.rigOwned === 'slotCoins' && child.visible);
    }), paid);
    await p.keyboard.press('Escape');
    assert.equal(await h.eval(() => window.roomStage()._focused), 'slot');
    await settleRoom('slot');
    assert.deepEqual(await h.eval(() => [window.testRun.run.player.money, window.testRun.run.slot.pulls]), [money, i + 1]);
  }
  await p.keyboard.press('Escape');
  await settleRoom(null);
  await h.clickAt(await h.screenOfUi('rs._continue.getWorldPosition(new V())'));
  await h.waitFor(() => window.roomStage()._room.group.children.some(o => o._items?.length === 2));
  await h.waitIdleFrames(8);
  assert(!await h.eval(() => window.roomStage()._continue.visible));
  const gift = await h.screenOfWorld('rs._room.group.children.find(o => o._items?.length === 2)._items[0].group.getWorldPosition(new V())');
  assert(await h.clickAt(gift));
  await h.waitFor(() => !window.roomStage() && !window.testRun.sceneWipe.state.active);
  assert.equal(await h.eval(() => window.testRun.run.floor), 6);
  await clean();
  console.log('通过 · 连点拉杆只收一次钱、转动中挡下退出、三次未中后选安慰奖离场');
}

try {
  const only = new Set(process.argv.slice(2));
  for (const check of [checkBurn, checkGrip, checkCompanion, checkWolf, checkHand, checkLoadout, checkEvent, checkCamp, checkRejoin, checkTrainingUpgrade, checkShop, checkDetours, checkBankRisk, checkSlot, checkPalaceRooms]) {
    if (!only.size || only.has(check.name)) await check();
  }
} finally {
  await h.close();
}
