// 模拟连续爬升与读档跳层。星空画布、云体散射另由 cloudGallery.html 实机验收。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as THREE from 'three';
import '../src/core/content/index.js';
import { getEventDefinition } from '../src/core/events/registry.js';
import { kindStaticOf, TOWER_TOTAL_FLOORS as totalFloors } from '../src/core/run/towerLayout.js';
import { buildTowerWilderness, towerStormLevel, TOWER_FLOOR_HEIGHT, TOWER_BASE_Y } from '../src/stage/scenes/towerWilderness.js';
import { buildTowerFacade } from '../src/stage/scenes/towerFacade.js';
import { floorGlyphKind, KIND_SEMANTICS } from '../src/stage/objects/kindGlyphs.js';
import { gpuResourceStats, flushGpuResourcesNow } from '../src/stage/gpuResources.js';

const tower = new THREE.Group();
const baseline = gpuResourceStats();
const wild = buildTowerWilderness();
const facade = buildTowerFacade(tower, TOWER_FLOOR_HEIGHT);
const names = new Set();
const events = { 33: 'nightPost', 47: 'lastBoat', 54: 'cloudGate', 55: 'cloudReply', 65: 'lastFolio' };
const props = { 33: '邮筒', 47: '渡船', 65: '望远镜' };
function sample(floor, dt = 1 / 60) {
  wild.setAnchorY(TOWER_BASE_Y + (floor - 0.5) * TOWER_FLOOR_HEIGHT);
  wild.setStormLevel(towerStormLevel(floor), floor);
  wild.update(dt);
  facade.update(dt, floor, totalFloors, wild.weather);
  const { snow, storm, mist, stars } = wild.weather;
  assert.ok(Math.abs(1 - snow - storm - mist - stars) < 1e-6);
  if (floor >= 55) assert.equal(wild.group.getObjectByName('snowfall').visible, false);
  assert.ok(Number.isFinite(facade.lantern.intensity));
}
try {
  for (const storyMode of [true, false]) {
    facade.setStoryMode(storyMode);
    for (let floor = 1; floor <= totalFloors; floor += 0.125) {
      sample(floor);
      if (!Number.isInteger(floor)) continue;
      const kind = kindStaticOf(floor);
      if (events[floor]) {
        const glyph = floorGlyphKind(kind, { floor, totalFloors, storyMode });
        assert.equal(glyph, storyMode ? kind : events[floor]);
        if (!storyMode) assert.equal(KIND_SEMANTICS[glyph].label, getEventDefinition(glyph).name);
      }
      const group = tower.children.find(o => o.visible && o.name.startsWith(floor + ' · '));
      assert.ok(group, `第 ${floor} 层没有塔身`);
      const name = group.name.split(' · ')[1];
      names.add(name);
      assert.ok(existsSync(`src/assets/tower/${name}.webp`), name);
      if (props[floor]) {
        assert.equal(group.children.some(o => o.visible && o.material?.map?.name === '挂件_' + props[floor]), !storyMode);
      }
      if (floor === 54) assert.equal(name === '遗迹_云门', !storyMode);
    }
  }
  assert.ok(names.size >= 16);
  const lights = [], positions = [];
  for (let i = 0; i < 320; i++) {
    sample(23, 0.05);
    lights.push(facade.lantern.intensity);
    positions.push(facade.lantern.position.x);
  }
  assert.ok(Math.max(...lights) - Math.min(...lights) > 0.5, '灯火应暗下再复明');
  assert.ok(Math.max(...positions) - Math.min(...positions) > 0.15, '风中挂灯应摇摆');
  const flight = facade.playReplyFlight(55, 'sample');
  for (let i = 0; i < 80; i++) sample(55);
  await flight;
  const interrupted = facade.playReplyFlight(55, 'letter');
  sample(55);
  facade.endFlight();
  await interrupted;
} finally {
  facade.dispose();
  wild.dispose();
  flushGpuResourcesNow();
}
assert.equal(tower.children.length, 0);
const after = gpuResourceStats();
assert.equal(after.active - after.pinned, baseline.active - baseline.pinned);
console.log('塔外检测通过 ·', totalFloors, '层', names.size, '种立面 · 灯火、模式隔离、回信与资源回收');
