// 模拟连续爬升与读档跳层。星空画布、云体散射另由 cloudGallery.html 实机验收。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as THREE from 'three';
import '../src/core/content/index.js';
import { getEventDefinition } from '../src/core/events/registry.js';
import { kindStaticOf, TOWER_TOTAL_FLOORS as totalFloors } from '../src/core/run/towerLayout.js';
import { buildTowerWilderness, chapterSkyColors, towerStormLevel, towerCameraPose, TOWER_FLOOR_HEIGHT, TOWER_BASE_Y } from '../src/stage/scenes/towerWilderness.js';
import { CAMERA_FOV } from '../src/stage/StageManager.js';
import { buildTowerFacade } from '../src/stage/scenes/towerFacade.js';
import { floorGlyphKind, KIND_SEMANTICS } from '../src/stage/objects/kindGlyphs.js';
import { gpuResourceStats, flushGpuResourcesNow } from '../src/stage/gpuResources.js';

const tower = new THREE.Group();
const baseline = gpuResourceStats();
const wild = buildTowerWilderness();
const field = wild.group.getObjectByName('snowfield');
field.updateWorldMatrix(true, false);
const groundTransform = field.matrixWorld.clone();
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
  field.updateWorldMatrix(true, false);
  assert.ok(field.matrixWorld.equals(groundTransform), '雪原不能跟随楼层锚点升高');
  assert.equal(field.visible, snow > 0.001);
  assert.equal(field.material.opacity, snow);
  if (floor >= 55) assert.equal(wild.group.getObjectByName('snowfall').visible, false);
  assert.ok(Number.isFinite(facade.lantern.intensity));
}
try {
  // 从一楼机位取两块真实可见的坡面。镜头横移时近处的位移应显著大于远处。
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 16 / 9, 0.1, 2000);
  const pose = towerCameraPose({ towerY: TOWER_BASE_Y + TOWER_FLOOR_HEIGHT / 2 });
  camera.position.copy(pose.position);
  camera.lookAt(pose.lookAt);
  camera.updateMatrixWorld();
  const points = field.geometry.attributes.position;
  const p = new THREE.Vector3();
  let near = null, far = null, low = Infinity, high = -Infinity;
  for (let i = 0; i < points.count; i++) {
    p.fromBufferAttribute(points, i).applyMatrix4(field.matrixWorld);
    const d = camera.position.distanceTo(p);
    if (d > 250) continue;
    const screen = p.clone().project(camera);
    if (Math.abs(screen.x) > 0.88 || Math.abs(screen.y) > 0.95) continue;
    if (d < 30) {
      near ??= p.clone();
      low = Math.min(low, p.y);
      high = Math.max(high, p.y);
    }
    if (d > 160) far ??= p.clone();
  }
  assert.ok(near && far && high - low > 0.35, '雪脊需要有纵深、起伏，近景和远坡都能看见');
  const start = [near, far].map(v => v.clone().project(camera).x);
  camera.translateX(0.8);
  camera.updateMatrixWorld();
  const [front, back] = [near, far].map((v, i) => Math.abs(v.project(camera).x - start[i]));
  assert.ok(back > 0 && front > back * 5, '塔脚和远丘没有视差');

  // 第一章的雪夜应低饱和、接近阴天。用屏幕色彩空间比较上下两端的明度。
  const sky = chapterSkyColors(0);
  const hsl = color => color.getHSL({}, THREE.SRGBColorSpace);
  for (const c of Object.values(sky)) assert(hsl(c).s < 0.1, '雪夜偏色');
  const difference = hsl(sky.bottom).l - hsl(sky.top).l;
  assert(difference > 0 && difference < 0.1, '地平线和云顶反差过大');
  sample(1);
  assert(wild.fog.color.equals(sky.bottom));
  assert(facade.lantern.intensity > 0 && facade.lantern.intensity < 0.55, '塔脚暖光强度');
  sample(19);
  assert(wild.fog.color.equals(chapterSkyColors(1).bottom), '雪原调色不越章');
  sample(1);
  assert(wild.fog.color.equals(sky.bottom), '读档回到塔脚时恢复雪夜');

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
      for (const item of group.children) {
        const map = item.material?.map?.name;
        if (!item.visible || !['挂件_藤架', '挂件_管道'].includes(map)) continue;
        const edge = Math.abs(item.position.x) + Math.abs(item.scale.x) / 2;
        assert.ok(edge <= 3, `第 ${floor} 层 ${map} 越过墙沿`);
        assert.ok(Math.abs(item.position.y) + item.scale.y / 2 < TOWER_FLOOR_HEIGHT / 2);
        if (name === '遗迹_垂藤') {
          const light = group.getObjectByName('windowLight');
          assert.equal(item.position.x, light.position.x, '镜像时石架要跟着窗台换边');
          assert.ok(item.position.y + item.scale.y / 2 < light.position.y, '石架盖住了窗洞');
        }
      }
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
console.log('塔外检测通过 ·', totalFloors, '层', names.size, '种立面 · 雪原视差、挂件、灯火、模式隔离、回信与资源回收');
