// 南孚宫。按真实种子先排房，再分别核对正常战、挑战和首领两种站位的可见面积。
import assert from 'node:assert/strict';
import '../src/core/content/index.js';
import { chapterStart, chapterOf, isBattleKind, kindStaticOf, deriveBattleSeed } from '../src/core/run/towerLayout.js';
import { buildRoomTable, roomOf } from '../src/core/run/runFlow.js';
import { generateEncounter, generateSideBattle } from '../src/core/run/floorEnemyGenerator.js';
import { battleRoomOverride } from '../src/shell/battleRoom.js';
import { waterRings } from '../src/stage/scenes/rooms/palaceWater.js';
import { dressLodge } from '../src/stage/scenes/rooms/palaceLodge.js';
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
  const sounds = new Set();
  const tick = () => room.update(0.12, pool, null, id => sounds.add(id));
  assert(room.group.getObjectByName('palace:rain'));
  for (const [key, pin] of Object.entries(works.anchors)) {
    if (pin) assert(pin(room.group.position.clone()).toArray().every(Number.isFinite), id + '/' + key);
  }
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
  const sample = {
    seal: 'ram', post: 'packet', dial: 'high', conductor: 'blade', audience: 'fanL', banquet: 'wicks',
  }[id];
  const moving = sample && room.group.getObjectByName('palace:' + sample);
  const states = new Set();
  for (let j = 0; j < 90; ++j) {
    tick();
    if (sample === 'wicks') states.add(moving.geometry.attributes.position.getY(2));
    else if (sample) states.add(moving.rotation.z + moving.position.y);
  }
  if (sample) assert(states.size > 5, '机构停摆 ' + sample);
  if (id === 'seal') assert(sounds.has('oak'));
  if (id === 'post') assert(sounds.has('deal'));
  if (id === 'conductor') assert(sounds.has('catch'));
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

function ripples() {
  const { rings, sweep, update } = waterRings();
  const active = () => rings.filter(r => r.value.z < 2).map(r => r.value);
  for (const at of [null, { x: NaN, z: 0 }, { x: 1 }]) sweep(at, 12);
  sweep({ x: 0, z: 0 }, Infinity);
  assert.equal(active().length, 0);
  sweep({ x: 2, z: -9 }, 4);
  update(0.03);
  sweep({ x: 3, z: -9 }, 13);
  assert.equal(active().length, 1);
  assert.equal(active()[0].w, 13);
  for (let x = 10; x <= 50; x += 10) { update(0.12); sweep({ x, z: -8 }, 5); }
  assert.deepEqual(active().map(v => v.x).sort((a, b) => a - b), [10, 20, 30, 40, 50]);
  update(2);
  assert.equal(active().length, 0);
}

function lodge(id, towerFloor) {
  const create = () => composeRoom(id, seedFor(2712, towerFloor), { towerFloor });
  const room = create(), plan = room.recipe.lodge;
  const { weather, interactions } = room.interior;
  const hook = room.group.getObjectByName('palace:runner');
  const packet = hook.getObjectByName('palace:packet');
  assert.equal(plan.shop, id === 'shop');
  assert.equal(plan.court, towerFloor >= 30);
  assert.equal(room.recipe.wall.slits.length, 0);
  assert.deepEqual([...room.interactives.keys()].sort(), id === 'camp' ? ['camp', 'training']
    : plan.shop ? ['bank', 'shop', 'slot'] : ['camp']);
  assert.equal(room.group.getObjectByName('palace:rain').material.depthWrite, false);
  const sounds = [], events = [];
  const listen = (name, params) => {
    assert(Object.values(params).every(Number.isFinite));
    sounds.push(name);
  };
  const tick = () => room.update(1 / 20, null, null, listen);
  tick();
  const loaded = packet.visible;
  // 先迎风、再白光、最后听到雷。跑满一个索道周期，检查送到一封、空车返回。
  let empty = false, lit = false, prev = 0;
  for (let i = 0; i < 240; i++) {
    tick();
    if (weather.flash > 0 && !lit) { events.push('flash'); lit = true; }
    if (weather.heard > prev) { prev = weather.heard; events.push('storm'); }
    if (weather.wind !== 0 && !events.length) events.push('wind');
    if (!packet.visible) empty = true;
    assert(Number.isFinite(hook.position.y) && hook.position.x <= 43 && hook.position.x >= -32);
  }
  assert(loaded && empty && packet.visible);
  assert.deepEqual(events, ['wind', 'flash', 'storm']);
  for (const name of ['catch', 'chime', 'storm']) assert.equal(sounds.filter(x => x === name).length, 1);
  sounds.length = 0;
  const front = room.interactives.get(plan.shop ? 'shop' : 'camp');
  interactions.footfall.respond(null, { at: front });
  tick();
  assert.equal(sounds.includes('splash'), plan.shop, '火边干燥');
  if (plan.shop) {
    interactions.paid.respond(null, { at: front });
    tick(); tick();
    assert.equal(sounds.filter(x => x === 'catch').length, 1);
  } else {
    room.campfire.extinguish(false);
    if (id === 'camp') interactions.impact.respond(null, { at: room.interactives.get('training') });
    for (let i = 0; i < 42; i++) tick();
    assert.equal(room.campfire.level, 0);
    if (id === 'camp') assert(sounds.includes('drop'), '落拳震落积水');
  }
  room.dispose();
  const again = create();
  assert.deepEqual(again.recipe.lodge, plan);
  assert.equal(again.interior.weather.heard, 0);
  if (!plan.shop) assert(!again.campfire.spent);
  again.dispose();
  flushGpuResourcesNow();
}

ripples();
for (const [id, f] of [['camp', 22], ['campRest', 29], ['camp', 34], ['shop', 23], ['shop', 33]]) lodge(id, f);
for (const f of [1, 18, 37, 52]) {
  const plain = { ...getRecipe('camp'), towerFloor: f };
  assert.equal(dressLodge(plain, 71), plain);
}
assert.equal(JSON.stringify(base), saved);
assert.equal(gpuResourceStats().active, initial.active);
assert.equal(gpuResourceStats().queued, initial.queued);
console.log('南孚宫通过 ·', samples[0].length + samples[1].length, '份布局 / 六座厅堂与四场首领 / 五处值房 / 落雨、送信、机关与资源回收');
