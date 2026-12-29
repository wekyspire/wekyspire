// 共享演出在无渲染器下走真实对象。断言结束和中止的边界，避免用屏幕截图近似判断。
import assert from 'node:assert/strict';
import gsap from 'gsap';
import { Group, Vector3, PerspectiveCamera } from 'three';
import { readFileSync } from 'node:fs';
import '../src/core/content/index.js';
import { PoseMixer, poseClip } from '../src/stage/animator/PoseMixer.js';
import { RoomUnitObject } from '../src/stage/objects/RoomUnitObject.js';
import { createRoomUnits } from '../src/stage/stages/roomUnits.js';
import { CardObject } from '../src/stage/objects/CardObject.js';
import { playCardUpgradeFlight } from '../src/stage/cardUpgradeFlight.js';
import { playCardGrantFlight } from '../src/stage/cardGrantFlight.js';
import { playCardBurnFlight } from '../src/stage/cardBurnFlight.js';
import { contactPath } from '../src/stage/fx/approach.js';
import { beginHunt, snowwolfRush } from '../src/stage/fx/scripts/enemies/snowwolf.js';
import { wolfSpring, wolfSnap, wolfFinish } from '../src/stage/animator/houndPoses.js';
import { createFloatFx } from '../src/stage/fx/floatFx.js';
import { coldBreath } from '../src/stage/fx/coldBreath.js';
import { cardFirePool } from '../src/stage/fx/gpu/cardCinders.js';
import { createParticlePool } from '../src/stage/fx/gpu/particlePool.js';
import { frostFloor } from '../src/stage/scenes/rooms/frost.js';
import { gateLight } from '../src/stage/scenes/rooms/gateLight.js';
import { hitSound } from '../src/stage/fx/hitSound.js';
import { SPOTS, foleyPlayer } from '../src/shell/foley.js';

{
  const mixer = new PoseMixer(), cues = [];
  const clip = poseClip('收剑', [[0], [128, { nod: 0.1 }]], { stop: 128, draw: 32 });
  const record = name => cues.push(name);
  const held = mixer.play(clip, { hold: true, onCue: record });
  const done = held.whenDone();
  for (const dt of [0, NaN, -1, 0.032, 1, 1]) mixer.update(dt);
  await done;
  assert.deepEqual(cues, ['draw', 'stop']);
  assert.equal(mixer.read().nod, 0.1);
  assert(mixer.active);
  held.release();
  assert(!mixer.active);
  // 当前帧接管的动作从下一帧开始走，旧动作不再发后续标记。
  const retired = mixer.play(clip, { onCue(name) { record(name); mixer.play(clip, { onCue: record }); } });
  const untilSwap = retired.whenDone();
  mixer.update(0.9);
  await untilSwap;
  assert.deepEqual(cues, ['draw', 'stop', 'draw']);
  mixer.update(0.9);
  assert(!mixer.active);
  assert.deepEqual(cues, ['draw', 'stop', 'draw', 'draw', 'stop']);
  const early = mixer.play(clip, { onFrame: () => mixer.clear() });
  assert(!early.clock);
  await early.whenDone();
  const error = mixer.play(clip, { onCue() { throw Error('模拟落点异常'); } });
  const fault = error.whenDone();
  assert.throws(() => mixer.update(1), /模拟落点异常/);
  await fault;
  assert(!mixer.active);
}

{
  const camera = new PerspectiveCamera(49, 16 / 9, 1, 360);
  camera.position.set(24, 30, 87);
  camera.lookAt(0, 12, -7);
  camera.updateMatrixWorld();
  const actor = (x, z, reach) => ({
    motion: new PoseMixer(), hasArt: true, position: new Vector3(x, 0, z),
    bodyAnchor() { return this.position.clone().add(new Vector3(reach, 11, 0)); },
  });
  const src = actor(8, -55, -10), unit = actor(-32, 15, 4);
  const path = contactPath(camera, src, unit, [], [], 0.8);
  const nose = src.bodyAnchor().add(new Vector3(path.x, 0, path.z)).project(camera);
  assert(Math.abs(nose.x - unit.bodyAnchor().project(camera).x) < 1e-6);
  const motion = src.motion, args = { src, unit, ux: -0.4 }, deps = { renderCamera: camera };
  const context = () => ({
    hooks: [], onKill(fn) { this.hooks.push(fn); },
    end() { for (const fn of this.hooks.splice(0)) fn(); },
    tweenRaw(_, { ms }, { onUpdate }) { onUpdate(ms); },
  });
  beginHunt(src, 3);
  for (const clip of [wolfSpring, wolfSnap, wolfFinish]) {
    const ctx = context();
    const lunge = await snowwolfRush.approach(ctx, deps, args);
    assert.equal(lunge.action.clip, clip);
    assert.equal(lunge.action.ms, clip.marks.contact);
    assert.deepEqual(lunge.action.path, path, '追击不可将已移动的口鼻当成起点重算');
    await snowwolfRush.recover(ctx, deps, { ...args, lunge });
    ctx.end();
    motion.update(0.016);
    if (!lunge.last) assert(motion.track('approach').value.travel > 0.76);
  }
  assert(!motion.active);
  assert.deepEqual(src.position.toArray(), [8, 0, -55]);
  // 本击强杀与后续伤害被取消是两种不同的退出路径。
  for (const recover of [false, true]) {
    const ctx = context();
    beginHunt(src, 3);
    const lunge = await snowwolfRush.approach(ctx, deps, args);
    if (recover) await snowwolfRush.recover(ctx, deps, { ...args, lunge });
    ctx.end();
    assert.equal(motion.active, recover);
    motion.update(0.7);
    assert(!motion.active);
  }
}

{
  const pool = createFloatFx();
  const pop = (stack) => pool.spawnSprite(3, 2, { space: 'ui', width: 8, height: 6, stack });
  const first = pop('hp:1'), next = pop('hp:1'), last = pop('hp:1'), shield = pop('shield:1');
  for (let i = 0; i < 9; i++) pool.update(1 / 60);
  assert(first.sprite.position.y > next.sprite.position.y + 4);
  assert(next.sprite.position.y > last.sprite.position.y + 4);
  assert.equal(shield.sprite.position.y, last.sprite.position.y);
  pool.update(1);
  const fresh = pop('hp:1');
  pool.update(1 / 60);
  assert.equal(fresh.sprite.position.y, 2);
  pool.dispose();
}

const img = { naturalWidth: 446, naturalHeight: 631 };
const unitArt = { getFile: () => img };
{
  const steps = [];
  const actor = new RoomUnitObject({
    name: 'knight', art: { idle: 'knight' }, unitArt,
    onStep: (number, at) => steps.push([number, at.x]),
  });
  const fire = { x: 0, z: 5, power: 1 };
  const tick = dt => actor.tick(dt, null, fire);
  tick(0.025);
  assert(actor._cast.visible);
  const tint = actor._body.geometry.attributes.color.getX(7);
  fire.power = 0;
  tick(0.025);
  assert(!actor._cast.visible);
  assert(actor._body.geometry.attributes.color.getX(7) < tint);
  const first = actor.moveTo(10, 0, { duration: 1 });
  tick(0.5);
  assert.equal(actor.position.x, 5);
  const second = actor.moveTo(-6, -2, { duration: 0.4 });
  assert.equal(await first, false);
  tick(0.42);
  assert.equal(await second, true);
  assert.deepEqual(steps, [[1, 5], [2, -6]], '一次跨过多步只发最后一个落脚声');
  assert.deepEqual(actor.position.toArray(), [-6, 0, -2]);
  const last = actor.moveTo(15, -2);
  const rest = actor.setPose('warm', { hold: true }).whenDone();
  tick(0.1);
  actor.dispose();
  assert.equal(await last, false);
  await rest;
  assert(!actor.motion.active);
}

{
  const scene = new Group();
  const room = { interactives: new Map([['camp', { x: -15, z: 0 }], ['training', { x: 15, z: 0, scale: 2.6 }]]), campfire: {} };
  const solo = createRoomUnits({ room, scene, unitArt });
  assert.equal(scene.children.length, 1);
  solo.frame('camp');
  solo.rejoin();
  solo.rest();
  solo.rejoin();
  assert.equal(scene.children.length, 2, '反复同步同行状态只入镜一次');
  const returning = scene.children[1];
  assert(returning.moving && returning.pose === 'alert');
  solo.tick(0.67, null, null, null);
  await Promise.resolve();
  assert.equal(returning.pose, 'happy');
  assert(!returning.moving);
  solo.dispose();
  const pair = createRoomUnits({ room, scene, unitArt, remi: true });
  const [knight, fox] = scene.children;
  const tick = dt => pair.tick(dt, null, null, null);
  const order = pair.command({ unit: 'remi', op: 'moveTo', x: 7, duration: 0.35, pose: 'curious' });
  pair.frame('training');
  tick(0.48);
  await order;
  assert(!pair.busy);
  assert.equal(fox.position.x, 7);
  assert.equal(fox.pose, 'curious');
  assert.equal(knight.pose, 'ready');
  let contacts = 0;
  const training = pair.train(() => contacts++);
  tick(0.23);
  assert.equal(contacts, 0);
  tick(0.67);
  await training;
  assert.equal(contacts, 1);
  assert.equal(fox.pose, 'curious', '故事指定的动作优先');
  await pair.command({ unit: 'remi', op: 'wander', on: true });
  pair.frame('camp');
  tick(0.5);
  pair.rest(() => contacts++);
  assert.equal(fox.pose, 'sleepy');
  const frozen = pair.command({ unit: 'knight', op: 'pose', name: 'listen', wait: true });
  pair.cancel();
  await frozen;
  tick(0.8);
  assert.equal(contacts, 1);
  pair.dispose();
  assert.equal(scene.children.length, 0);
}

{
  const unit = Object.assign(new Group(), {
    side: 'player', motion: new PoseMixer(), billboard: new Group(), hasArt: true,
    _standeeHeight: 10, _breathT: 0.13, bodyAnchor() { return this.position; },
  });
  const scene = new Group().add(unit);
  const breath = coldBreath(unit, 0.9);
  const fog = scene.getObjectByName('breath');
  breath.cue();
  breath.update(0);
  unit.position.x += 5;
  breath.update(0.1);
  assert(fog.visible && fog.position.x > 4);
  breath.update(0.21);
  unit.position.x += 20;
  breath.update(0.1);
  assert(fog.position.x < 9, '呼出的白雾应留在原地');
  breath.reset();
  unit._stoopTarget = 1;
  for (let i = 0; i < 80; i++) {
    breath.pose(0.06, unit.motion.read());
    breath.update(0.06);
    assert(!fog.visible);
  }
  breath.dispose();
  assert.equal(scene.children.length, 1);
}

{
  const scene = new Group();
  const ice = frostFloor({ wind: 0.95, towerFloor: 18 });
  const light = gateLight(scene, { west: -14, east: 48, height: 25, z: -15 }, 'kardas');
  ice.tile(4, 3, 10, 8, -5);
  ice.tile(4, 3, 10, 8, 0);
  ice.mount(scene, light);
  const sheet = scene.getObjectByName('fortress:frost');
  assert.equal(sheet.geometry.index.count, 6, '坑底不铺雪');
  assert.equal(sheet.geometry.attributes.uv.getX(2), 10);
  for (let i = 0; i < 90; i++) {
    ice.sweep({ x: i - 30, z: 0 }, 12, i % 2 === 0);
    ice.update(0.05);
    light.update(i * 0.05, Math.min(i, 25));
  }
  assert.equal(scene.children.length, 2);
  for (const m of scene.children) { m.material.dispose(); m.geometry.dispose(); }
}

{
  const card = new CardObject({ uniqueID: 'test' });
  card.setCard({ image: 'slash' });
  const paper = card.paper, body = card.fx.body;
  assert.equal(body.uInk.value.z, 1);
  const root = new Vector3(3, -20, 32);
  card.position.copy(root);
  const pos = card.faceMesh.geometry.attributes.position;
  const flat = pos.array.slice();
  const tick = (n = 1) => { for (let i = 0; i < n; i++) card.updateFx(1 / 60); };
  paper.point({ x: 0.78, y: 0.2 });
  tick(12);
  assert(body.uPaper.value.x > 0 && paper.leaf.rotation.y < 0);
  assert.notDeepEqual(pos.array, flat);
  assert.deepEqual(card.position, root);
  paper.hold(true);
  tick();
  card.position.x += 6;
  tick(2);
  assert(paper.speedX > 0);
  paper.play();
  tick(6);
  assert(body.uPaper.value.z > 0);
  tick(90);
  assert.deepEqual(pos.array, flat);
  paper.flight(0.4, -1, true);
  tick();
  assert(paper.back.visible && !card.fx.visible && paper.leaf.rotation.y > 2.5);
  assert.equal(paper.back.geometry, card.faceMesh.geometry);
  paper.hold(true);
  paper.land();
  assert(paper.held && !paper.back.visible && card.fx.visible && !paper.leaf.rotation.y);
  paper.reset();
  paper.flight(0.5, 1);
  tick();
  assert(!paper.back.visible && card.fx.visible, '移出牌库以外的移动没有背面');
  assert.notDeepEqual(pos.array, flat);
  paper.reset();
  assert.deepEqual(pos.array, flat);
  assert.equal(body.uPaper.value.length(), 0);
  const origin = card.position.clone();
  let finished = 0, sparks = 0;
  const pool = { burst(_, n, { at }) { sparks += n; assert(at.every(Number.isFinite)); } };
  card.startBurn({ onBurnt: () => finished++, getPool: () => pool });
  card.startBurn({ onBurnt: () => assert.fail('焚毁不可重入') });
  for (let i = 0; i < 60; i++) {
    tick();
    card.updateBurn(1 / 60);
    if (i === 18) assert.notDeepEqual(pos.array, flat);
    assert.deepEqual(card.position, origin);
  }
  assert.equal(finished, 1);
  assert(sparks > 20 && sparks < 100);
  assert.equal(body.uBurn.value, 1);
  card.dispose();
  assert.throws(() => createParticlePool(null, { capacity: 95 }), RangeError);
  const scene = new Group(), view = { particles: [] };
  const borrowed = cardFirePool(() => scene, () => ({ pool }));
  assert.equal(borrowed.get(), pool);
  borrowed.dispose();
  assert.equal(borrowed.get(), null);
  let freed = 0;
  const manager = { createParticlePool() {
    const points = new Group();
    return { points, dispose() { points.removeFromParent(); freed++; } };
  } };
  const local = cardFirePool(() => scene, () => ({ manager, view }));
  assert.equal(view.particles.length, 0);
  assert.equal(local.get(), local.get());
  assert.equal(view.particles.length, 1);
  local.dispose();
  local.dispose();
  assert.equal(view.particles.length, 0);
  assert.equal(freed, 1);
}

{
  // 驱动真实时间线，逐个检查飞行、双面接力、取消和在队列中尚未起飞的情况。
  const flights = new Set();
  const scene = new Group();
  const target = { x: 45, y: -22, z: 3 };
  const take = () => {
    const card = new CardObject({ uniqueID: 'reward' });
    card.setCard({ image: 'slash' });
    card.position.set(-23, -10, 140);
    scene.add(card);
    return card;
  };
  let completed = 0, cancelled = 0;
  const opts = { flights, target, onDone: () => completed++, onCancel: () => cancelled++ };
  const timeline = () => gsap.globalTimeline.getChildren(false).at(-1);
  const grant = take();
  playCardGrantFlight({ ...opts, card: grant });
  const collect = timeline();
  collect.progress(0.84);
  assert(grant.paper.turn > 0 && grant.position.y > -15);
  collect.progress(1);
  assert.equal(grant.position.x, target.x);
  assert.equal(completed, 1);
  const toCard = { image: 'rockCleave' };
  for (const stop of [false, true]) {
    const card = take();
    playCardUpgradeFlight({ ...opts, card, toCard });
    const tl = timeline();
    tl.progress(0.31);
    assert(card.getObjectByName('transformOverlay'));
    if (stop) for (const cancel of flights) cancel();
    else tl.progress(1);
    assert(!card._transformCancel && !card.getObjectByName('transformOverlay'));
    assert.equal(card.cardData.image, stop ? 'slash' : 'rockCleave');
    assert.equal(flights.size, 0);
    assert.equal(scene.children.length, 0);
  }
  assert.equal(completed, 2);
  assert.equal(cancelled, 1);
  const burn = take();
  playCardBurnFlight({ ...opts, card: burn });
  const flame = timeline();
  flame.progress(0.76);
  assert(burn.burning);
  flame.progress(1);
  assert(!burn.burning);
  assert.equal(burn.fx.body.uBurn.value, 0, '回收后清空火线');
  assert.equal(completed, 3);
  let queued;
  const sequencer = { enqueueInstruction(job) { queued = job; } };
  playCardBurnFlight({ ...opts, card: take(), sequencer });
  assert.equal(queued.owner, flights);
  for (const cancel of flights) cancel();
  assert.equal(scene.children.length, 0);
  assert.equal(completed, 3);
  assert.equal(cancelled, 2);
}

{
  const accents = [];
  const play = id => accents.push(id);
  for (const p of [{ dodged: true }, { guardBreak: true, dealt: 3 }, { shieldAbsorbed: 4 }, { type: 'minor', dealt: 2 }]) {
    hitSound(play, 10, p);
  }
  for (const kind of ['slash', 'fireburst', 'punch']) hitSound(play, 10, { dealt: 5 }, { kind });
  assert.deepEqual(accents, ['air', 'break', 'steel', 'steel', 'flare', 'punch']);
  const wav = readFileSync(new URL('../src/assets/sounds/foley.wav', import.meta.url));
  const data = wav.indexOf('data');
  const lengthMs = wav.readUInt32LE(data + 4) * 1000 / wav.readUInt32LE(28);
  for (const [offset, len] of Object.values(SPOTS)) assert(offset + len <= lengthMs);
  let enabled = false, started = 0, stopped = 0;
  const node = () => ({
    connect(dest) { return dest; }, disconnect() {},
    playbackRate: {}, gain: { setTargetAtTime() {} }, pan: {},
    start() { started++; }, stop() { stopped++; this.onended(); },
  });
  const audio = { currentTime: 0, state: 'running', createBufferSource: node, createStereoPanner: node, createGain: node };
  const foley = foleyPlayer(audio, node(), Promise.resolve({}), () => enabled);
  await Promise.resolve();
  foley.play('draw');
  assert.equal(started, 0);
  enabled = true;
  foley.play('draw');
  foley.play('draw');
  assert.equal(started, 1);
  for (const id of Object.keys(SPOTS)) foley.play(id);
  assert.equal(started, 7);
  foley.dispose();
  foley.play('draw');
  foley.dispose();
  assert.equal(stopped, 7);
  assert.equal(started, 7);
}

console.log('共享演出通过：时钟接管、近身追击、连击跳字、故事调度、火光、呼气、积雪、纸面及焚毁、拟音限流');
