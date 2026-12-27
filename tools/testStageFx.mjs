// 演出层无头回归。GPU 管线另在 fxGallery.html 连续点播。
import assert from 'node:assert/strict';
import mitt from 'mitt';
import AnimationSequencer from '../src/core/anim/sequencer.js';
import { EventNames } from '../src/bridge/events.js';
import { createBridgePresenter } from '../src/bridge/presenter.js';
import { instructionRecord, replayWireInstruction } from '../src/bridge/wire.js';
import { unitPresence } from '../src/stage/stages/battleBeats/unitPresence.js';
import '../src/core/content/index.js';
import { allEnemies } from '../src/core/enemies/registry.js';
import { intentSamples } from '../src/debug/intentSamples.js';
import { createBurstFacade } from '../src/stage/fx/gpu/burstFx.js';
import { getParticleType } from '../src/stage/fx/gpu/particleTypes.js';

const cast = allEnemies();
let beats = 0;
for (const { id } of cast) {
  const samples = intentSamples(id);
  assert.ok(samples.length, id + ' 画廊没有动作');
  for (const { kinds, hits, targets } of samples) {
    assert.ok(kinds.length, id + ' 意图为空');
    assert.ok(Number.isFinite(hits) && hits >= 0, id + ' 段数无效');
    assert.ok(targets.every(i => i >= 0), id + ' 预览目标缺失');
  }
  beats += samples.length;
}
for (const id of ['oracleYes', 'oracleNo', 'meridianEye', 'wireGuard', 'understudy']) {
  assert.ok(intentSamples(id).length >= 2, id + ' 没有覆盖条件分支');
}

// 黑幕后拿到的是换班以后的阵容，但门神还有退场拍。实机、观战重放和
// 中途接入三条路径都不能让两名守关者站在同一处。
{
  const old = { uniqueID: 'old', name: '门神', isDead: true };
  const sub = { uniqueID: 'sub', name: '代班', isDead: false };
  const records = [], bus = mitt();
  let snapshot = { enemies: [old] };
  const presenter = createBridgePresenter({
    sequencer: { enqueueInstruction: entry => records.push(instructionRecord(entry)) },
    frontendBus: bus, backendBus: bus, markDirty() {}, getSnapshot: () => snapshot,
  });
  presenter.unitDeath({ unit: old, tags: ['retire'] });
  snapshot = { enemies: [old, sub] };
  presenter.unitSpawned({ unit: sub, replaces: old.uniqueID });
  const sequencer = new AnimationSequencer({ bus });
  const playing = [];
  bus.on('*', (type, payload) => playing.push({ type, payload }));
  for (const rec of records) replayWireInstruction(sequencer, { frontendBus: bus, backendBus: bus }, rec);
  const view = () => ({
    visible: true, status: true, billboard: { rotation: { x: -1.36 } },
    hideStatus() { this.status = false; }, hideIntention() {},
  });
  const gate = view(), next = view();
  const stage = {
    ...unitPresence, bridge: { sequencer }, _snapshot: snapshot,
    _units: new Map([['old', gate], ['sub', next]]), _spawnPending: new Set(['old', 'sub']),
  };
  try {
    assert.equal(stage.settleSpawns(), 1);
    assert.deepEqual([gate.visible, gate.status, next.visible], [true, false, false]);
    assert.equal(stage.settleCorpses(), 0, '补帧不应提前藏起正在倒下的守关者');
    assert.deepEqual(playing.map(p => p.type), [EventNames.ANIM_UNIT_DEATH]);
    sequencer.finish(playing[0].payload._animId);
    assert.equal(playing[1].payload.snapshot.enemies.length, 1);
    sequencer.finish(playing[1].payload._animId);
    assert.equal(playing[2].payload.snapshot.enemies.length, 2);
    sequencer.finish(playing[2].payload._animId);
    assert.equal(playing[3].type, EventNames.ANIM_UNIT_SPAWN);
    assert.equal(playing[3].payload.replaces, 'old');
  } finally {
    sequencer.cancelAll();
  }
  // 跳过入场直接恢复。旧人消失，新人不应留在躺姿。
  assert.equal(stage.settleCorpses(), 1);
  assert.deepEqual([gate.visible, next.visible, next.billboard.rotation.x], [false, true, 0]);
  assert.equal(stage.settleCorpses(), 0);
}

const seen = new Set();
let last;
const pool = {
  burst(id) {
    assert.ok(getParticleType(id), '发射了失效的粒子');
    last = id;
    seen.add(id);
  },
};
const a = createBurstFacade(pool), b = createBurstFacade(pool);
const opts = { ttl: 1, color: 0xd67345 };
a.spawn(3, 5, opts);
const idA = last;
b.spawn(3, 5, opts);
const idB = last;
assert.notEqual(idA, idB);
a.dispose();
assert.equal(getParticleType(idA), null);
assert.ok(getParticleType(idB), '拆旧舞台不应清空新舞台的同色粒子');
b.update(10); // 首帧可能是长帧，粒子还没交到 GPU
b.update(1.66);
b.spawn(9, 8, opts);
assert.equal(last, idB, '爆发连发应复用同一类型');
b.update(0.01);
b.update(1.28);
assert.ok(getParticleType(idB), '最后一发还没过最大寿命');
b.update(0.6);
assert.equal(getParticleType(idB), null);

for (let i = 0; i < 320; i++) {
  b.spawn(2, 7, { ...opts, color: i });
  b.update(0.1);
}
assert.equal(seen.size, 322);
assert.ok([...seen].filter(id => getParticleType(id)).length < 24, '旧爆发一直占着类型行');
b.dispose();
assert.ok([...seen].every(id => !getParticleType(id)), '拆舞台残留粒子登记');
console.log('演出检测通过 ·', cast.length, '个敌人', beats, '拍 · 换班 / 重连 / 跨场景 / 连发 / 回收');
