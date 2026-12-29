// 南孚宫。按真实种子先排房，再分别核对正常战、挑战和首领两种站位的可见面积。
import assert from 'node:assert/strict';
import '../src/core/content/index.js';
import { chapterStart, chapterOf, isBattleKind, kindStaticOf, deriveBattleSeed } from '../src/core/run/towerLayout.js';
import { buildRoomTable, roomOf } from '../src/core/run/runFlow.js';
import { generateEncounter, generateSideBattle } from '../src/core/run/floorEnemyGenerator.js';
import { battleRoomOverride } from '../src/shell/battleRoom.js';
import { planPalace, planPalaceLayout } from '../src/stage/scenes/rooms/palacePlan.js';
import { roomFraming, screenBox } from '../src/stage/scenes/rooms/roomFraming.js';
import { buildKeepout, rectsIntersect } from '../src/stage/scenes/rooms/roomKeepout.js';
import { composeRoom } from '../src/stage/scenes/rooms/composeRoom.js';
import { getRecipe } from '../src/stage/scenes/rooms/presets.js';
import { flushGpuResourcesNow, gpuResourceStats } from '../src/stage/gpuResources.js';

const floors = [];
for (let f = chapterStart(1); chapterOf(f) === 1; f++) {
  if (isBattleKind(kindStaticOf(f)) && kindStaticOf(f) !== 'boss') floors.push(f);
}
assert.deepEqual(floors, [19, 20, 25, 26, 30, 31]);
const base = getRecipe('palace');
const saved = JSON.stringify(base);
const seedFor = (seed, f) => deriveBattleSeed(seed, f) + ':room:' + f;
const guardians = { knightCommander: 'oath', candleWarden: 'belfry', bishopMarchand: 'chalice', oracleYes: 'verdict', oracleNo: 'verdict' };
assert.equal(planPalace({ ...base, towerFloor: 1 }, 'x'), null);
assert.equal(planPalace({ ...base, towerFloor: 37 }, 'x'), null);
const survey = process.argv.includes('--survey');
const samples = [[], []];
const structures = new Map();
const variants = new Set();
for (let i = 0; i < (survey ? 768 : 64); ++i) {
  const seed = i ? (1372543 * i) >>> 0 : 2712;
  const run = { seed, roomTable: buildRoomTable(seed) };
  const visit = f => planPalace({ ...base, towerFloor: f, towerSeed: seed }, seedFor(seed, f));
  const route = floors.map(visit);
  assert.equal(new Set(route.map(h => h.structure)).size, 6);
  variants.add(route.map(h => h.structure).join('/'));
  for (let j = 1; j < route.length; j++) {
    assert.notEqual(route[j].wing, route[j - 1].wing);
    assert.notEqual(route[j].axis, route[j - 1].axis);
  }
  for (const [a, b, prev, next] of [[21, 24, 20, 25], [27, 28, 26, 30]]) {
    assert.notEqual(visit(a).structure, visit(b).structure);
    for (const f of [a, b]) {
      assert.notEqual(visit(f).wing, visit(prev).wing);
      assert.notEqual(visit(f).wing, visit(next).wing);
    }
  }
  for (const f of [...floors, 21, 24, 27, 28, 32, 35]) {
    run.floor = f;
    const kind = roomOf(run, f);
    const fights = isBattleKind(kind) ? [generateEncounter(run)]
      : kind === 'challenge' ? [generateSideBattle(run), generateSideBattle(run, { elite: true })] : [];
    for (const party of fights) {
      for (const allies of [[], [{ defId: 'remi' }]]) {
        const recipe = { ...base, ...battleRoomOverride(f, seed, party, allies) };
        const plan = planPalace(recipe, seedFor(seed, f));
        const layout = planPalaceLayout(plan, recipe);
        const tag = [seed, f, plan.structure, allies.length].join('/');
        const { hard } = buildKeepout(plan);
        for (const [j, box] of layout.reserve.entries()) {
          assert(!hard.some(b => rectsIntersect(b, box)), '侵入战位 ' + tag);
          assert(!layout.reserve.slice(0, j).some(b => rectsIntersect(b, box)), '陈设重叠 ' + tag);
        }
        const frame = roomFraming(recipe.encounter, !!plan.apron, allies.length);
        const visible = frame.visibility(screenBox(layout.focus));
        assert(visible >= 0.94, '主陈设遮挡 ' + tag + ' ' + visible);
        assert(layout.station.length, '值班架缺失 ' + tag);
        for (const p of layout.station) assert(frame.visibility(screenBox(p)) >= 0.72, tag);
        assert.deepEqual(plan.staff, recipe.encounter);
        if (plan.apron) assert.equal(plan.structure, guardians[recipe.encounter[0].defId]);
        if (!structures.has(plan.structure)) structures.set(plan.structure, recipe);
        samples[allies.length].push(visible);
      }
    }
  }
}
assert.equal(structures.size, 10);
assert(variants.size >= 12);
for (const [i, sample] of samples.entries()) {
  const mean = sample.reduce((s, v) => s + v, 0) / sample.length;
  assert(mean > 0.98);
  if (survey) console.log(i ? '同行' : '独行', sample.length, '个布局，可见率均值', mean, '最低', Math.min(...sample));
}

const initial = gpuResourceStats();
for (const [id, recipe] of structures) {
  const { towerFloor: f, towerSeed: seed, encounter, allyCount } = recipe;
  const make = () => composeRoom('palace', seedFor(seed, f), { towerFloor: f, towerSeed: seed, encounter, allyCount });
  const room = make();
  assert.equal(room.recipe.palace.structure, id);
  assert(room.recipe.wall.windows.every(w => w.lightOnly));
  assert.equal(room.recipe.wall.slits.length, 0);
  const { interior, marks } = room;
  const { works, interactions } = interior;
  const emitters = [];
  const pool = { spawnEmitter(x, y, opts) {
    const em = { ...opts, stop() { this.stopped = true; } };
    emitters.push(em);
    return em;
  } };
  const tick = () => interior.update(0.12, pool);
  tick();
  const at = { x: -5, z: -20 };
  interactions.impact.respond(null, { at, guardBreak: true });
  assert.equal(marks.count, 0);
  interactions.guardBreak.respond(null, { at });
  assert.equal(marks.count, 1);
  tick();
  interactions.palaceAct.respond(null, { force: 1 });
  if (id === 'verdict') {
    const yes = { defId: 'oracleYes', hp: 2, intention: { fx: 'twinWard' } };
    const no = { defId: 'oracleNo', hp: 1, intention: { fx: 'no' } };
    works.sync([yes, no]);
    assert.equal(works.state.pair, -1);
    no.hp = 0;
    works.sync([yes, no]);
    assert.equal(works.state.pair, 1);
    assert(works.state.oneLeft);
  }
  if (id === 'oath') {
    works.sync([{ defId: 'courtSquire', hp: 12 }, { defId: 'courtSquire', hp: 10 }]);
    assert.equal(works.state.guards, 2);
    assert(works.state.entered);
    works.sync([]);
    assert.equal(works.state.guards, 0);
  }
  if (id === 'belfry') {
    for (const fx of ['toll', 'muted', '']) {
      works.sync([{ defId: 'candleWarden', hp: 2, intention: { fx } }]);
      assert.equal(works.state.toll, fx);
    }
  }
  for (let j = 0; j < 48; ++j) tick();
  assert.equal(emitters.length, 1);
  assert(emitters[0].rate > 0);
  assert(marks.mesh.geometry.attributes.position.array.every(Number.isFinite));
  room.group.updateMatrixWorld(true);
  room.group.traverse(obj => assert(obj.matrixWorld.elements.every(Number.isFinite), id + '/' + obj.name));
  const placements = room.placements;
  room.dispose();
  assert(emitters[0].stopped);
  const again = make();
  assert.deepEqual(again.placements, placements);
  assert.equal(again.marks.count, 0);
  again.dispose();
  flushGpuResourcesNow();
}
assert.equal(JSON.stringify(base), saved);
assert.equal(gpuResourceStats().active, initial.active);
assert.equal(gpuResourceStats().queued, initial.queued);
console.log('南孚宫通过 ·', samples[0].length + samples[1].length, '份布局 / 六座厅堂与四场首领 / 机关与资源回收');
