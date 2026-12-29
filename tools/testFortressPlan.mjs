// 第一章要塞生成。用真实旅途种子与楼层战斗种子，覆盖配方隔离、背墙装配、战线与环境反馈。
import assert from 'node:assert/strict';
import '../src/core/content/index.js';
import { deriveBattleSeed, isBattleKind, kindStaticOf, chapterOf } from '../src/core/run/towerLayout.js';
import { buildRoomTable, roomOf } from '../src/core/run/runFlow.js';
import { generateEncounter, generateSideBattle } from '../src/core/run/floorEnemyGenerator.js';
import { planTrails } from '../src/stage/scenes/rooms/fortressTraces.js';
import { FLOOR_X0 } from '../src/stage/scenes/rooms/walls.js';
import { composeRoom } from '../src/stage/scenes/rooms/composeRoom.js';
import { battleRoomOverride } from '../src/shell/battleRoom.js';
import { DUNGEON, slotTransform } from '../src/stage/scenes/dungeon.js';
import { buildKeepout, rectsIntersect } from '../src/stage/scenes/rooms/roomKeepout.js';
import { roomFraming, screenBox } from '../src/stage/scenes/rooms/roomFraming.js';
import { IMPACT_LIMIT } from '../src/stage/scenes/rooms/floorMarks.js';
import { generateTerrain } from '../src/stage/scenes/rooms/terrain.js';
import { getRecipe, mergeRecipeOverride, RECIPES } from '../src/stage/scenes/rooms/presets.js';
import { chooseFortressBay, dressFortress, planFortress } from '../src/stage/scenes/rooms/fortressPlan.js';
import { createRng } from '../src/stage/scenes/kit/scatter.js';
import { flushGpuResourcesNow, gpuResourceStats } from '../src/stage/gpuResources.js';

const floors = [];
for (let f = 1; chapterOf(f) === 0; f++) {
  if (isBattleKind(kindStaticOf(f)) && kindStaticOf(f) !== 'boss') floors.push(f);
}
assert.deepEqual(floors.slice(0, 3), [1, 2, 7]);
assert.deepEqual(floors, [1, 2, 7, 8, 12, 13]);
const first = new Set(), structures = new Set();
const bosses = ['kardas', 'mefm1', 'pyro', 'corruptSource', 'pangolinKing'];
const roomSeed = (seed, floor) => deriveBattleSeed(seed, floor) + ':room:' + floor;
const baseGpu = gpuResourceStats();
function checkLayout(recipe) {
  const { layout, fortress: plan, allyCount, encounter } = recipe;
  const { reserve, exhibit, fires, shell } = layout;
  const { hard } = buildKeepout(plan);
  const frame = roomFraming(encounter, !!plan.apron, allyCount);
  const tag = recipe.towerSeed + ' / ' + recipe.towerFloor;
  assert(fires.length >= 1 && fires.length <= (plan.apron ? 2 : 1), '火盆数量 ' + tag);
  for (const f of fires) assert(frame.visibility(screenBox(f)) >= 0.72, '火盆被挡 ' + tag);
  if (plan.apron) {
    assert(!exhibit);
  } else {
    assert(exhibit, '主展台缺失 ' + tag);
    assert.deepEqual(exhibit.pieces.map(p => p.id), plan.cluster);
    assert(frame.visibility(screenBox(exhibit.pieces[0])) >= 0.93, '主展品被挡 ' + tag);
    for (const piece of exhibit.pieces.slice(1)) {
      assert(frame.visibility(screenBox(piece)) >= 0.50, '伴件或取用件被挡 ' + tag + ' ' + piece.id);
    }
  }
  // 相接的两面承重框共享角柱，其余占地必须两两分离且不进入战线。
  for (const [i, rect] of reserve.entries()) {
    assert(!hard.some(r => rectsIntersect(r, rect)), '战线侵入 ' + tag);
    if (i >= shell.supports.length) {
      assert(!reserve.slice(0, i).some(r => rectsIntersect(r, rect)), '陈设重叠 ' + tag);
    }
  }
  for (const trail of layout.trails) {
    const pos = slotTransform(DUNGEON, 'enemy', trail.slot);
    assert.deepEqual([trail.x, trail.z], [pos.x, pos.z]);
  }
  if (recipe.towerSeed >= 12) return;
  const terrain = generateTerrain(createRng(plan.seed), recipe, { hard: [...hard, ...reserve] });
  for (let i = 0; i < DUNGEON.slots.enemies.length; i++) {
    const { x, z } = slotTransform(DUNGEON, 'enemy', i);
    for (const dx of [-5, 0, 5]) for (const dz of [-5, 0, 5]) {
      assert.equal(terrain.heightAt(x + dx, z + dz), 0, '召唤位不平 ' + tag);
    }
  }
}
const original = getRecipe('fortress');
const saved = JSON.stringify(original);
for (const r of Object.values(RECIPES)) {
  if (r.id === 'fortress' || r.id === 'boss') continue;
  assert.equal(planFortress(r, 123), null);
  assert.equal(dressFortress(r, null), r);
}
const rng = createRng('防止装饰嵌入断墙');
for (let towerSeed = 0; towerSeed < 256; ++towerSeed) {
  const halls = floors.map(towerFloor => {
    const enemies = Array.from({ length: towerSeed % 5 + 1 }, () => ({ defId: 'slime' }));
    const allies = towerSeed % 2 ? [{ defId: 'remi' }] : [];
    const r = { ...original, ...battleRoomOverride(towerFloor, towerSeed, enemies, allies) };
    const seed = roomSeed(towerSeed, towerFloor);
    const plan = planFortress(r, seed);
    assert.deepEqual(planFortress(r, seed), plan);
    const other = planFortress(r, seed + ':重试');
    assert.equal(other.kind, plan.kind);
    assert.notEqual(other.wind, plan.wind);
    const styled = dressFortress(r, plan);
    assert.equal(styled.wall, original.wall);
    assert.equal(styled.wallSkin, original.wallSkin);
    assert.equal(styled.floor.slabCount, plan.slabs);
    checkLayout(styled);
    structures.add(plan.structure);
    const obstacle = () => {
      const u0 = -95 + rng() * 78;
      return { u0, u1: u0 + 1 + rng() * 12 };
    };
    const relief = [obstacle(), obstacle(), obstacle()];
    const holes = [obstacle(), obstacle()];
    const bay = chooseFortressBay(plan, { relief, skin: { holes } });
    if (bay) {
      const a = bay.center - bay.half, b = bay.center + bay.half;
      assert(a >= -83 && b <= -24);
      for (const { u0, u1 } of [...relief, ...holes]) assert(a >= u1 + 0.59 || b <= u0 - 0.59);
    }
    return plan;
  });
  assert.equal(new Set(halls.slice(0, 3).map(p => p.kind)).size, 3);
  assert.equal(new Set(halls.map(p => p.structure)).size, 6);
  for (const [i, hall] of halls.entries()) {
    if (i) {
      assert.notEqual(hall.kind, halls[i - 1].kind);
      assert.notEqual(hall.axis, halls[i - 1].axis);
    }
    if (i < 3) continue;
    const last = halls.slice(0, 3).find(p => p.kind === hall.kind);
    assert.notEqual(hall.axis, last.axis);
    assert.notEqual(hall.condition, last.condition);
    assert.notEqual(hall.cluster[0], last.cluster[0]);
  }
  // 同一段里的两场额外战可能都触发。不能挤掉后面的正战，也不能连续用同一套房。
  for (const [a, b, before, after] of [[3, 6, 2, 7], [9, 10, 8, 12]]) {
    const [left, right] = [a, b].map(towerFloor =>
      planFortress({ ...original, towerSeed, towerFloor }, roomSeed(towerSeed, towerFloor)));
    assert.notEqual(left.structure, right.structure);
    for (const hall of [left, right]) {
      assert.notEqual(hall.kind, halls[floors.indexOf(before)].kind);
      assert.notEqual(hall.kind, halls[floors.indexOf(after)].kind);
    }
  }
  first.add(halls[0].kind);
  const royal = mergeRecipeOverride(getRecipe('boss'), battleRoomOverride(17, towerSeed,
    [{ defId: bosses[towerSeed % bosses.length] }], towerSeed % 2 ? [{}] : []));
  const plan = planFortress(royal, roomSeed(towerSeed, 17));
  checkLayout(dressFortress(royal, plan));
}
assert.equal(first.size, 3);
assert.equal(structures.size, 6);
assert.equal(chooseFortressBay({ bannerX: -54 }, { relief: [{ u0: -98, u1: 70 }] }), null);

// 还原正式旅途的怪物和出场槽。支线试遍两种选择，记录未知怪物时不凭空加爪痕。
const trailKinds = new Set();
const survey = process.argv.includes('--survey');
const samples = [[], []];
let checked = 0;
for (let i = 0; i < (survey ? 768 : 256); i++) {
  const seed = i ? Math.imul(1372543, i) >>> 0 : 2712;
  const run = { seed, roomTable: buildRoomTable(seed) };
  for (let floor = 1; chapterOf(floor) === 0; floor++) {
    run.floor = floor;
    const kind = roomOf(run, floor);
    const parties = isBattleKind(kind) ? [generateEncounter(run)]
      : kind === 'challenge' ? [generateSideBattle(run), generateSideBattle(run, { elite: true })] : [];
    for (const party of parties) {
      const encounter = battleRoomOverride(floor, seed, party).encounter;
      const trails = planTrails(encounter);
      assert.deepEqual(trails.map(t => t.slot), encounter.map(e => e.slot), JSON.stringify(encounter));
      for (const t of trails) trailKinds.add(t.kind);
      // 常规回归只完整摆放前 24 条路线。大样本按种子奇偶交替选择支线难度，每局对比独行与同行。
      if ((!survey && i >= 24) || (parties.length > 1 && party !== parties[i % 2])) continue;
      for (const allies of [[], [{ defId: 'remi' }]]) {
        const preset = getRecipe(kind === 'boss' ? 'boss' : 'fortress');
        const recipe = mergeRecipeOverride(preset, battleRoomOverride(floor, seed, party, allies));
        const room = dressFortress(recipe, planFortress(recipe, roomSeed(seed, floor)));
        checkLayout(room);
        checked++;
        if (!room.layout.exhibit) continue;
        const frame = roomFraming(encounter, false, allies.length);
        samples[allies.length].push(room.layout.exhibit.pieces.map(p => frame.visibility(screenBox(p))));
      }
    }
  }
}
for (const [i, rooms] of samples.entries()) {
  const mean = [0, 1, 2].map(k => rooms.reduce((s, v) => s + v[k], 0) / rooms.length);
  assert(mean[0] > 0.97 && mean[1] > 0.9 && mean[2] > 0.9, '成组陈设需保留清晰的轮廓');
  if (survey) console.log(i ? '同行' : '独行', rooms.length, '组陈列 · 预计可见面积', mean.map(n => (n * 100).toFixed(1) + '%'));
}
if (survey) console.log('共核对', checked, '份战斗布局，含首领房');
assert(trailKinds.size >= 11);
assert.deepEqual(planTrails([{ defId: 'unknown', slot: 0 }]), []);
assert.equal(planFortress({ ...original, towerFloor: 19 }, 0), null);

// 用同一份旅途数据两次装配房间，比较完整布景并确认拆台会停止浮尘。
const profile = new Set();
for (const towerFloor of [1, 2, 7, 17]) {
  const id = towerFloor === 17 ? 'boss' : 'fortress';
  const seed = roomSeed(2712, towerFloor);
  const enemies = towerFloor === 17 ? [{ defId: 'pyro', slot: 2 }]
    : [{ defId: 'pufferToadA', slot: 0 }, { defId: 'rottenRoot', slot: 3 }];
  const assemble = () => composeRoom(id, seed, battleRoomOverride(towerFloor, 2712, enemies));
  const room = assemble(), plan = room.recipe.fortress;
  profile.add(plan.kind);
  const placements = room.placements;
  assert.equal(room.recipe.wall.windows.length, 1);
  assert.deepEqual(room.recipe.wall, getRecipe(id).wall);
  const { z0, z1, sill, top, lightOnly } = room.recipe.wall.windows[0];
  const opening = screenBox({ x: FLOOR_X0, z: (z0 + z1) / 2, y: sill, height: top - sill,
    hx: 0, hz: (z1 - z0) / 2 });
  assert(lightOnly && opening.r < 0, '左侧只见光束，不露出开口');
  assert.equal(room.recipe.wall.slits.length, 0);
  for (const n of room.notifiables.filter(n => n.name.startsWith('brazierFire'))) {
    assert(n.object.children.length <= 3 && n.interactions.impact, '火盆整件晃动，不为每颗煤炭单独提交');
  }
  if (plan.apron) {
    const { x0, x1, z0, z1 } = plan.apron;
    for (const p of placements) {
      if (p.hosted || p.floating || p.onWall || p.composition) continue;
      assert(p.x + p.fx <= x0 || p.x - p.fx >= x1 || p.z + p.fz <= z0 || p.z - p.fz >= z1, p.id);
    }
  } else {
    assert(plan.cluster.some(id => placements.some(p => p.id === id)));
  }
  const marks = room.marks;
  const { geometry, material } = marks.mesh;
  const position = geometry.getAttribute('position');
  const initial = geometry.drawRange.count;
  const originalMarks = position.array.slice(0, initial * 3);
  assert.deepEqual(room.recipe.layout.trails.map(t => t.slot), enemies.map(e => e.slot));
  const at = { x: -5, z: -20 };
  room.interior.interactions.impact.respond(null, { at, guardBreak: true });
  assert.equal(marks.count, 0, '破防不能叠两次印记');
  room.interior.interactions.guardBreak.respond(null, { at });
  assert.equal(marks.count, 1);
  const vertices = geometry.drawRange.count - initial;
  for (let i = 0; i < IMPACT_LIMIT * 3; i++) marks.strike(at);
  assert.equal(marks.count, IMPACT_LIMIT);
  assert.equal(marks.mesh.material, material);
  assert.equal(marks.mesh.geometry, geometry);
  assert.equal(geometry.drawRange.count, initial + vertices * IMPACT_LIMIT);
  assert.equal(position.count, geometry.drawRange.count);
  assert.deepEqual(position.array.slice(0, initial * 3), originalMarks);
  assert.deepEqual(position.updateRanges, [{ start: initial * 3, count: vertices * IMPACT_LIMIT * 3 }]);
  assert(position.array.every(Number.isFinite));
  const gate = room.group.getObjectByName('fortress:gate');
  assert.equal(!!gate, !!plan.apron);
  if (gate) assert.equal(gate.children.length, 1, '整道闸只能有一个活动合批');
  const motes = [];
  const pool = { spawnEmitter(x, y, opts) {
    const em = { x, y, ...opts, stop() { this.stopped = true; } };
    motes.push(em);
    return em;
  } };
  const interior = room.interior;
  interior.update(0, pool);
  const before = motes[0].rate;
  for (const event of ['impact', 'bossReveal', 'guardBreak', 'phaseChange']) {
    interior.interactions[event].respond(null, { id: 'corruptSource' });
    const hits = [];
    const sound = name => hits.push(name);
    interior.update(0.14, pool, sound);
    assert(motes[0].rate > before + 5);
    assert.deepEqual(hits, [], '闸齿悬空时不能提前敲响');
    interior.update(3.5, pool, sound);
    interior.update(0.02, pool, sound);
    const dropGate = gate && (event === 'bossReveal' || event === 'phaseChange');
    assert.deepEqual(hits, dropGate ? ['gate'] : [], '大步进跨过落点只敲一声');
    if (gate) {
      const drop = event === 'impact' ? 0 : event === 'phaseChange' ? 8.4 : 3.8;
      assert.equal(gate.position.y, interior.group.position.y - drop);
    }
    assert(Math.abs(motes[0].rate - before) < 1);
  }
  assert.equal(motes.length, 1);
  assert(motes[0].x < 0 && motes[0].z > z0 && motes[0].z < z1 + 6);
  room.dispose();
  assert(motes[0].stopped);
  const repeat = assemble();
  assert.deepEqual(repeat.placements, placements);
  assert.equal(repeat.marks.count, 0);
  assert.deepEqual(repeat.marks.mesh.geometry.attributes.position.array.slice(0, initial * 3), originalMarks);
  repeat.dispose();
  flushGpuResourcesNow();
}
assert.equal(profile.size, 4);
assert.equal(JSON.stringify(original), saved);
assert.equal(gpuResourceStats().active, baseGpu.active);
assert.equal(gpuResourceStats().queued, baseGpu.queued);
console.log('要塞布景通过 · 256 条路线 / 六种廊架和首领闸 / 额外战与实战阵容 / 同行与五槽净空 / 同种子重建 / 命中与资源回收');
