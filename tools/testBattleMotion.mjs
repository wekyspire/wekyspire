// 第一章动作的无头回归。剧本时钟、显示姿势、网格与命中门都不需要浏览器。
import assert from 'node:assert/strict';
import { Scene, PointLight, Group } from 'three';
import '../src/core/content/index.js';
import { lampPulse } from '../src/stage/fx/spells/blocks.js';
import { igniteCast } from '../src/stage/fx/spells/igniteCast.js';
import { getScript } from '../src/stage/fx/scripts/index.js';
import { dustLanding } from '../src/stage/fx/scripts/enemies/fxPieces.js';
import { resolveDamageFx } from '../src/stage/fx/spells/damageFx.js';
import { PoseMixer, startPose, playPose, poseClip } from '../src/stage/animator/PoseMixer.js';
import { StageAnimator } from '../src/stage/animator/StageAnimator.js';
import { KARDAS, PYRO, MEFM, PANGOLIN, SOURCE } from '../src/stage/animator/bossPoses.js';
import { HIT_POSES, impactPose } from '../src/stage/animator/hitPoses.js';
import { STRIKES, RAKE, RIP } from '../src/stage/animator/strikePoses.js';
import * as casts from '../src/stage/animator/castPoses.js';
import { bodyType, createStandeeSkin } from '../src/stage/animator/standeeSkin.js';
import { runScript } from '../src/stage/fx/script.js';
import { createProjectileTracker, trackedGate } from '../src/stage/fx/spells/projectileTrack.js';

assert.throws(() => poseClip('错字', [[0], [10, { sqush: 1 }]]));
assert.throws(() => poseClip('倒序', [[0], [5], [4]]));
assert.throws(() => poseClip('越界', [[0], [2]], { cut: 3 }));

const unit = { bodyType: bodyType('player'), uniqueID: 'u', motion: new PoseMixer() };
const motion = unit.motion;
const beat = impactPose(unit, { dealt: 9 }, -1);
assert.equal(beat.clip, HIT_POSES.knight);
assert.equal(impactPose(unit, { dodged: true }, 1).clip, HIT_POSES.dodge);
assert.equal(impactPose(unit, { shieldAbsorbed: 6 }, 1).clip, HIT_POSES.brace);
assert.equal(impactPose(unit, { guardBreak: true, dealt: 4 }, 1).clip, HIT_POSES.stagger);
assert.equal(impactPose(unit, { dealt: 1, type: 'minor' }, 1).clip, HIT_POSES.tick);
assert.equal(impactPose(unit, { dealt: 0 }, 1), null);
assert.equal(impactPose({ bodyType: bodyType('enemy', 'rottenRootT') }, { dealt: 16, heavy: true }, 1).clip, HIT_POSES.root);

const a = motion.start(casts.PUNCH);
a.seek(casts.PUNCH.marks.contact);
const before = { ...motion.read() };
const b = motion.start(beat.clip, beat);
b.seek(95);
assert.ok(motion.read().step < before.step);
assert.equal(motion.read().step, before.step - beat.clip.sample(95).step * beat.power);
const cross = { ...motion.read() };
const next = motion.start(HIT_POSES.brace, { lane: 'reaction' });
b.seek(0);
b.release();
assert.deepEqual(motion.read(), cross);
next.seek(90);
assert.notDeepEqual(motion.read(), cross);
next.release();
assert.deepEqual(motion.read(), before);
a.release();
assert(!motion.active);
assert(Object.values(motion.read()).every(x => x === 0));

// 中途拆台要同步撤销，不允许从异步尾巴写回。完成回调先于剧本的下一句。
let marker = 0;
const playing = runScript(async ctx => {
  const action = startPose(ctx, unit, casts.DRAW);
  await action.to(ctx, 'cut', 9000);
  marker++;
});
assert(motion.active);
playing.kill();
assert(!motion.active);
assert.deepEqual(await playing.promise, { killed: true });
assert.equal(marker, 0);
const live = runScript(async ctx => {
  await ctx.tweenRaw({ n: 0 }, { n: 1 }, { durationMs: 8, onComplete: () => marker++ });
  assert.equal(marker, 1);
  await playPose(ctx, unit, casts.GUARD, { durationMs: 8 });
  assert(!motion.active);
});
assert.deepEqual(await live.promise, { killed: false });
assert.equal(marker, 1);

// 旧拍的完成回执可同步泵出下一拍。每条记录只结算一次，取消的晚回调不能覆盖最后一次接管。
const animator = new StageAnimator();
animator.register('pile', { k: 0 });
const calls = [];
const onComplete = () => {
  calls.push('first');
  animator.animate('pile', { k: 3 }, { durationMs: 999, onComplete: () => calls.push('last') });
};
animator.animate('pile', { k: 1 }, { durationMs: 999, onComplete });
animator.animateCustom('pile', { durationMs: 999, onInterrupt: () => calls.push('replaced') });
assert.deepEqual(calls, ['first', 'replaced']);
assert.equal(animator.getState('pile'), 'animating');
animator.enterDragging('pile');
assert.equal(animator.getState('pile'), 'dragging');
assert.deepEqual(calls, ['first', 'replaced', 'last']);
const script = runScript(c => c.tween('pile', { k: 1 }, { durationMs: 999 }), { animator });
script.kill();
assert.equal(animator.getState('pile'), 'idle');
assert.deepEqual(await script.promise, { killed: true });
// 逐帧动作脚本出错不能打断整条 GSAP ticker。正常、注册、裸进度三条路径都要退出并归还租约。
for (const run of [
  (c, options) => c.tweenRaw({ t: 0 }, { t: 1 }, options),
  (c, options) => c.tween('pile', { k: 1 }, options),
  (c, options) => c.custom('pile', options),
]) {
  let frames = 0;
  const badFrame = Error('模拟关键帧出错');
  const broken = runScript(async ctx => {
    await assert.rejects(run(ctx, { durationMs: 50, onUpdate: () => { frames++; throw badFrame; } }), badFrame);
    assert.equal(animator.getState('pile'), 'idle');
    await ctx.tweenRaw({ t: 0 }, { t: 1 }, { durationMs: 9 });
    assert.equal(ctx._pending.size, 0);
  }, { animator });
  assert.deepEqual(await broken.promise, { killed: false });
  assert.equal(frames, 1);
}
// 并发轨中的一条出错，另一条也不能在归还挂件后继续跑。
const fault = Error('模拟并发轨退出');
const previousError = console.error;
const reports = [];
try {
  console.error = (...args) => reports.push(args);
  const broken = runScript(async c => {
    startPose(c, unit, casts.THROW);
    await Promise.all([
      c.tween('pile', { k: 8 }, { durationMs: 5000 }),
      c.tweenRaw({ t: 0 }, { t: 1 }, { durationMs: 9, onComplete: () => { throw fault; } }),
    ]);
  }, { animator });
  assert.deepEqual(await broken.promise, { killed: false, error: fault });
  assert.equal(broken.ctx._pending.size, 0);
  assert(!motion.active);
  assert.equal(animator.getState('pile'), 'idle');
} finally {
  console.error = previousError;
}
assert.deepEqual(reports.map(args => args.at(-1)), [fault]);
animator.cancelAll();

// 查看单帧不触发电弧。一次跨过两个事件，事件都要按顺序执行且各执行一次。
const cues = [];
const preview = motion.start(KARDAS, { onCue: name => cues.push(name) });
preview.seek(720);
preview.seek(50);
assert.deepEqual(cues, []);
await preview.to({ tweenRaw(_, { ms }, { onUpdate }) { onUpdate(ms); onUpdate(ms); } });
assert.deepEqual(cues, ['impact', 'echo']);
preview.release();

const flights = createProjectileTracker();
let land, landNext;
flights.track(unit, new Promise(r => { land = r; }));
flights.track(unit, new Promise(r => { landNext = r; }));
const shot = trackedGate(flights, unit), second = trackedGate(flights, unit);
let arrived = 0;
const one = Promise.all([shot.gate().then(() => arrived++), shot.gate().then(() => arrived++)]);
const two = second.gate().then(() => arrived++);
land();
await one;
assert.equal(arrived, 2);
landNext();
await two;
assert.equal(arrived, 3);

const late = flights.acquire(unit);
flights.track(unit, Promise.resolve('命中'));
assert.equal(await late, '命中');
const orphan = flights.acquire(unit, { timeoutMs: 60000 });
flights.track(unit, new Promise(() => {}));
const waiting = flights.acquire(unit, { registerMs: 60000 });
flights.reset();
assert.deepEqual(await Promise.all([orphan, waiting]), [null, null]);
assert.equal(await flights.acquire(unit, { registerMs: 0 }), null);
for (const id of ['slashC', 'rockCleaveB', 'goldCleaveB', 'seaCleaveA']) {
  assert.equal(resolveDamageFx(id).proj, 'owned', id);
}
assert.equal(resolveDamageFx('fireBallB').proj, 'tracked');
assert(!resolveDamageFx('godCleaveX'));

// 取暖即使带着悬停目标也得点到整排。放行时最后一发已经登记，落地的火环演完才回收。
for (const all of [false, true]) {
  const targets = [1, 2, 3].map(uniqueID => ({ uniqueID }));
  const launched = [], landed = [], rings = [];
  const scene = new Scene();
  scene.addEventListener('childadded', ({ child }) => {
    if (child.name === 'spellFx:seedLand') rings.push(child);
  });
  const ignite = igniteCast.build({ all, staggerMs: 8, projMs: 65 });
  const cast = runScript(ctx => ignite(ctx, {
    scene, playerUnit: () => unit, playerAnchor: () => ({ x: 0, y: 1 }),
    unitAnchor: v => ({ x: v.uniqueID, y: 2 }),
    targets: () => [targets[1]], allEnemies: () => targets,
    projectiles: { track(v, flight) {
      launched.push(v.uniqueID);
      flight.then(() => landed.push(v.uniqueID));
    } },
  }, () => launched.push('放行')));
  const ids = all ? [1, 2, 3] : [2];
  assert.deepEqual(await cast.promise, { killed: false });
  assert.deepEqual(launched, [...ids, '放行']);
  assert.deepEqual(landed, ids);
  assert.equal(rings.length, ids.length);
  assert.equal(scene.children.length, 0);
  assert(!motion.active);
}

// 转段常亮灯在角色局部空间，任何世界脉冲都不能借走。两次并行分别借空闲灯，
// 第三次无灯可借就省略。旧任务的清理钩子不再能把新任务的亮度抹掉。
const scene = new Scene(), boss = new Group();
const lamps = Array.from({ length: 3 }, () => new PointLight(0xffffff, 0));
scene.add(boss, lamps[1], lamps[2]);
boss.add(lamps[0]);
lamps[0].intensity = 4600;
lamps[0].position.set(1, 4, 7);
const deps = { cast: { get: key => lamps[Number(key.at(-1))] } };
const opts = { name: 'light:fx0', attackMs: 9999, at: { x: 40, y: 3, z: 85 } };
const borrow = ctx => lampPulse(ctx, deps, opts);
const firstLoan = runScript(borrow);
const secondLoan = runScript(borrow);
assert.deepEqual(lamps.map(l => l.position.x), [1, 40, 40]);
assert.deepEqual(await runScript(ctx => assert.equal(borrow(ctx), null)).promise, { killed: false });
firstLoan.kill();
const nextLoan = runScript(borrow);
lamps[1].intensity = 80;
await firstLoan.promise;
assert.equal(lamps[1].intensity, 80);
nextLoan.kill();
secondLoan.kill();
await Promise.all([nextLoan.promise, secondLoan.promise]);
assert.deepEqual(lamps.map(l => l.intensity), [4600, 0, 0]);

// 落地扬尘分批发射，不等待闪光衰减。起手就拆台，灯的取消也必须被所属子剧本接住。
const puffs = [];
const landing = runScript(ctx => dustLanding(ctx, {
  ...deps, particles: { spawn: () => puffs.push(1) },
}, { at: { x: 0, y: 0, z: 0 }, lampIntensity: 180 }));
landing.kill();
assert.deepEqual(await landing.promise, { killed: true });
assert.deepEqual(lamps.map(l => l.intensity), [4600, 0, 0]);

// 真正的敌人起手会同时借用角色姿态、世界灯和独立面片。蓄力途中跳过时不应留下姿态或光效。
const act = getScript('enemyAct');
for (const [defId, kinds] of [['pufferToadA', ['unknown']], ['blastPod', ['unknown']], ['stoneCocoon', ['buff']]]) {
  const actor = Object.assign(new Group(), {
    uniqueID: 'enemy', _defId: defId, posed: false,
    setPose() { this.posed = true; }, resetPose() { this.posed = false; },
  });
  const backdrop = new Scene();
  const anim = new StageAnimator();
  anim.register(actor.uniqueID, actor);
  const handle = runScript(ctx => act({
    ctx, args: { unit: actor.uniqueID, kinds }, scene: backdrop,
    cast: { get: id => id.startsWith('light:') ? lamps[Number(id.at(-1))] : null }, unitById: () => actor,
  }), { animator: anim });
  assert(backdrop.children.length > 0, defId);
  anim._registry.get(actor.uniqueID).current.handle.progress(0.5);
  assert(actor.posed, defId);
  handle.kill();
  assert(!actor.posed, defId);
  assert.deepEqual(await handle.promise, { killed: true }, defId);
  assert.equal(backdrop.children.length, 0, defId);
  assert.equal(anim.getState(actor.uniqueID), 'idle');
  assert.deepEqual(lamps.map(l => l.intensity), [4600, 0, 0]);
  anim.cancelAll();
}

// 残血待机叠加猛烈受力的最坏情形。检查法线朝向和脚钉，全程复用同一块 GPU 属性。
let count = 0;
const rigs = [
  ...Object.entries({ knight: 0.69, root: 1.2, gel: 1.38, beast: 1.5, shell: 2.15, flight: 1.36, companion: 1 }),
  ['beast', 1.437, 'kardas', KARDAS], ['shell', 1.04, 'mefm1', MEFM],
  ['shell', 2.09, 'pangolinKing', PANGOLIN], ['beast', 0.582, 'pyro', PYRO],
  ['root', 1.81, 'corruptSource', SOURCE], ['beast', 0.695, 'youngRakshasa', RAKE],
];
for (const [kind, w, id, entrance] of rigs) {
  const skin = createStandeeSkin(w, 1, kind, id);
  for (const [u, v] of [[0, 0], [1, 1], [0.111, 0.824], [0.89, 0.39]]) {
    const pos = skin.point(u, v);
    assert(Math.abs(pos.x - w * (u - 0.5)) < 1e-6 && Math.abs(pos.y - v + 0.5) < 1e-6);
  }
  const { index, attributes: { position: p } } = skin.geometry;
  const rest = p.array.slice();
  const clips = [HIT_POSES[kind], HIT_POSES.stagger, HIT_POSES.dodge, HIT_POSES.brace, HIT_POSES.tick];
  if (entrance) clips.push(entrance);
  if (STRIKES[kind]) clips.push(STRIKES[kind]);
  if (id === 'youngRakshasa') clips.push(RIP);
  if (kind === 'knight') clips.push(...Object.values(casts));
  for (const clip of clips) {
    for (let ms = 0; ms < clip.duration; ms += 7) {
      const pose = clip.sample(ms);
      for (const k of Object.keys(pose)) pose[k] *= 1.18;
      skin.apply(pose, 1);
      for (let i = 0; i < index.count; i += 3) {
        const v = index.getX(i), l = index.getX(i + 1), r = index.getX(i + 2);
        const z = (p.getX(l) - p.getX(v)) * (p.getY(r) - p.getY(v))
          - (p.getY(l) - p.getY(v)) * (p.getX(r) - p.getX(v));
        if (!(z > 0)) assert.fail(`${id ?? kind} ${clip.name} ${ms}ms 三角形 ${i / 3} 翻面`);
      }
      assert.equal(p.getY(p.count - 1), -0.5);
      count++;
    }
    skin.reset();
    assert.deepEqual(p.array, rest);
  }
  skin.geometry.dispose();
}
assert.equal(puffs.length, 2, '拆台后不能继续发射后四组落尘');
console.log(`战斗动画通过：${count} 帧皮肤、接管/取消、命中门与脚底锚点`);
