// 战斗特效预览台（fxGallery.html 主逻辑）：一章敌人演出的点播工作台——
// 真战场环境（同 composeRoom 场景 + 战斗机位 + 月光 composer + GPU 粒子池）
// 里隔离播放：起手族模板 / 形体件 / 逐敌逐拍真实分发 / 命中三式+主题 /
// 生死拍（unitBeats 真代码 mixin）/ aura 主题。附带主题战生成器（saveForge 链路
// 跳真实战斗）。纯 dev 工具，不进构建、不写测试。
// 打开：npm run dev 后访问 /fxGallery.html

import * as THREE from 'three';
import { installMotionPreview } from './motionPreview.js';
import { createGalleryFrame } from './galleryFrame.js';
import { WebGPURenderer } from 'three/webgpu';
import { composeRoom } from '../stage/scenes/rooms/composeRoom.js';
import { createVolumetricMoonlight } from '../stage/scenes/volumetricMoon.js';
import { applyToneMapping, DEFAULT_TONE_MODE } from '../stage/post/passes.js';
import { getScene, slotTransform } from '../stage/scenes/index.js';
import { UnitObject } from '../stage/objects/UnitObject.js';
import { StageAnimator } from '../stage/animator/StageAnimator.js';
import { ScreenShake } from '../stage/objects/screenImpactFX.js';
import { Cast } from '../stage/fx/cast.js';
import { runScript } from '../stage/fx/script.js';
import { createParticlePool } from '../stage/fx/gpu/particlePool.js';
import { createBurstFacade } from '../stage/fx/gpu/burstFx.js';
import { sharedUnitArtCache } from '../stage/art/unitArt.js';
import { resolveUnitAuras } from '../stage/fx/recipes.js';
import { AuraHost } from '../stage/fx/aura.js';
import { getScript } from '../stage/fx/scripts/index.js';
import { runEnemyHitBeat, resolveEnemyHitFx } from '../stage/fx/spells/enemyHitFx.js';
import { enemySpawnGarnishOf, enemyDeathBeatOf } from '../stage/fx/enemyLifeFx.js';
import { makePlasmaStorm, plasmaSlash, plasmaBurst, skyBolt, lightningRing } from '../stage/fx/plasmaStorm.js';
import { unitBeats } from '../stage/stages/battleBeats/units.js';
import { WORLD_HEIGHT, UI_CAMERA_LOOK_AT_Y, UI_CAMERA_Z } from '../stage/StageManager.js';
// core 侧（敌人注册表 + 逻辑偶——逐拍枚举读 getIntention）
import '../core/content/index.js';
import { allEnemies, getEnemyDefinition } from '../core/enemies/registry.js';
import { isAttackKind } from '../core/intentKinds.js';
import { intentSamples } from './intentSamples.js';
import { attachUnitParts } from '../stage/fx/unitParts.js';

// ============ 渲染底座（roomGallery 同骨架） ============
const canvas = document.createElement('canvas');
canvas.id = 'fx-canvas';
document.body.appendChild(canvas);

const renderer = new WebGPURenderer({ canvas, antialias: true });
await renderer.init();
const drawFrame = createGalleryFrame(renderer);
renderer.setPixelRatio(window.devicePixelRatio);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x060a14);
const uiScene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(24, 1, 1, 900);
const orbit = { az: 0.593, el: 0.349, dist: 185.8, target: new THREE.Vector3(0, -15, 0) };
const uiCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
uiCamera.position.set(0, UI_CAMERA_LOOK_AT_Y, UI_CAMERA_Z);
uiCamera.lookAt(0, UI_CAMERA_LOOK_AT_Y, 0);

// 战场场景（章1 战斗房型 + 月光 composer——与 BattleStage 同渲染链）
const SCENE_ID = 'fortress';
const sceneDef = getScene(`pcg:${SCENE_ID}`, 'fxgallery');
const room = composeRoom(SCENE_ID, 'fxgallery', { towerFloor: 1, towerSeed: 2712 });
scene.add(room.group);
let moonComposer = null;
if (room.moonlight) {
  moonComposer = createVolumetricMoonlight({ light: room.moonlight });
}
applyToneMapping(renderer, DEFAULT_TONE_MODE, room.grading?.exposure ?? 1);

// 迷你相机导演：只实现 ScreenShake 要的偏移通道（setOffset/clearOffset），
// 主循环里「轨道基位 + Σoffset」一次落笔（世界相机单一落笔源的画廊版）
const director = (() => {
  const offsets = new Map();
  const sum = new THREE.Vector3();
  return {
    setOffset(id, x = 0, y = 0, z = 0) {
      let v = offsets.get(id);
      if (!v) { v = new THREE.Vector3(); offsets.set(id, v); }
      return v.set(x, y, z);
    },
    clearOffset(id) { return offsets.delete(id); },
    sumInto(out) {
      sum.set(0, 0, 0);
      for (const v of offsets.values()) sum.add(v);
      return out.copy(sum);
    },
  };
})();

// ============ 舞台服务（BattleStage 同款能力面，缩到单场验收所需） ============
const particles2World = createParticlePool(renderer, { space: 'world', name: 'fxGalleryPool' });
scene.add(particles2World.points);
const particles = createBurstFacade(particles2World, () => camera);
scene.add(particles.sprites);
uiScene.add(particles.spritesUI);
const shake = new ScreenShake({ director });
const cast = new Cast();
// fx 灯池（BattleStage 同款三口）：剧本借 light:fx0/1/2 只推参数——画廊缺这层时
// 一切灯 punch（lampPulse）/飞行投射物携灯静默降级不可验收
for (let i = 0; i < 3; i++) {
  const l = new THREE.PointLight(0xffffff, 0, 40, 1.8);
  l.name = `fxPool${i}`;
  scene.add(l);
  cast.register(`light:fx${i}`, l);
}
const animator = new StageAnimator();
const runFx = (fn) => runScript(fn, { animator });

// unitBeats 的舞台桩：生死拍直接跑真实方法（零拷贝复用 BattleStage 代码）
const stageStub = {
  animator, particles, cast, scene, uiScene, shake,
  _units: new Map(),
  _scene3D: room,
  _cleaveSplit: new Set(),
  _enemyHitRecent: new Map(),
  _snapshot: null,
  _fxRunScript: runFx,
  _fxScripts: new Set(),               // _damageHit 收账（宿主件）
  _displayShieldOf: () => 0,           // 画廊无盾：护盾罩/破碎链静默跳过
  _shieldBreakFx: () => {},
  _vignette: { pulse() {} },           // 受击渐晕（真舞台的 DOM 渐晕层，画廊免）
  notify(event, data) { room.interior?.interactions[event]?.respond(null, data); },
  _unitToUI: (unit, dx = 0, dy = 0) => {  // 伤害数字定位：世界→屏幕→ui 正交世界（z 近平面）
    const m = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements;
    const wx = unit.position.x + dx, wy = unit.position.y + dy, wz = unit.position.z ?? 0;
    const vv = [0, 1, 2, 3].map(i => m[i]*wx + m[4+i]*wy + m[8+i]*wz + m[12+i]);
    const cw = p[3]*vv[0] + p[7]*vv[1] + p[11]*vv[2] + p[15]*vv[3];
    const sx = (p[0]*vv[0] + p[4]*vv[1] + p[8]*vv[2] + p[12]*vv[3]) / cw;
    const sy = (p[1]*vv[0] + p[5]*vv[1] + p[9]*vv[2] + p[13]*vv[3]) / cw;
    const u = uiCamera.projectionMatrixInverse.elements;
    return {
      x: u[0]*sx + u[4]*sy - u[8] + u[12] + uiCamera.position.x,
      y: u[1]*sx + u[5]*sy - u[9] + u[13] + uiCamera.position.y,
    };
  },
  _spellDeps: () => ({ scene, uiScene, particles, cast, shake, notify: null, worldPool: particles2World, camera, renderCamera: camera }),
  ...unitBeats,
};

// ============ 单位（玩家 + 三敌槽；逻辑偶枚举真实意图拍） ============
const bakeLabel = null; // UnitObject 缺省烘焙（验收不需要精确读数文本）
const mkUnit = (uniqueID, side, standeeHeight = 22) => {
  const u = new UnitObject({ uniqueID, side, standeeHeight, bakeLabel, moonRim: true });
  return u;
};
const playerView = mkUnit('p', 'player', 24);
scene.add(playerView);
animator.register('p', playerView); // 体态拍走 ctx.custom(id)——未注册 id 秒完成、onUpdate 永不触发
cast.register('role:player', playerView);

const ENEMY_SLOTS = 3;
const ENEMY_PREVIEW_SLOTS = [0, 2, 4]; // 初始编成 3 只的对称占槽（core ENEMY_INITIAL_SLOTS 同款）
const enemyViews = [];
const logicEnemies = [];
let motionPreview = null;
let focusIdx = 0; // 当前点播目标敌下标

const CAST = allEnemies().filter(d => d.getIntention)
  .sort((a, b) => (a.difficulty?.floorMin ?? 45) - (b.difficulty?.floorMin ?? 45)
    || (a.difficulty?.base ?? 0) - (b.difficulty?.base ?? 0));

function placeUnits() {
  const tr0 = slotTransform(sceneDef, 'player', 0, 1);
  playerView.position.set(tr0.x, tr0.y, tr0.z);
  playerView._baseScale = tr0.scale;
  playerView.scale.set(tr0.scale, tr0.scale, 1);
  applyArt(playerView, null, 'player');
  // 敌排固定槽位制：3 只预览敌按初始编成的对称集合占槽（0/2/4 满幅三连，
  // 与真实战斗一致）；_slot 随手记录（召唤位预测类剧本读它）
  for (let i = 0; i < ENEMY_SLOTS; i++) {
    const slot = ENEMY_PREVIEW_SLOTS[i];
    const tr = slotTransform(sceneDef, 'enemy', slot);
    const v = enemyViews[i];
    v._slot = slot;
    v.position.set(tr.x, tr.y, tr.z);
    v._baseScale = tr.scale;
    v.scale.set(tr.scale, tr.scale, 1);
  }
}
function applyArt(view, defId, side) {
  const img = sharedUnitArtCache.get(defId, side, null);
  if (!img || view._artFor === defId) return; // 图未到/已是当前敌的图：幂等跳过
  view.setArt(img);
  view._artFor = defId; // 换敌后图晚到也补挂（addOnLoad 批次再查）
}
function setEnemySlot(i, defId) {
  const def = getEnemyDefinition(defId);
  if (!def) return;
  const v = enemyViews[i];
  v.clearMotion();
  v._defId = defId;
  v._fxLayer.body.palace = ['guard', 'robe', 'rogue', 'moth', 'engine'].includes(v.bodyType);
  v._bossPhase = 0;   // 换敌清阶段标记（卡达斯 P2 点播会置位）
  v.visible = true;
  v._dead = false;
  v.restoreBody();
  v.resetPose();
  v.billboard.rotation.x = 0;
  applyArt(v, defId, 'enemy');
  // 多部件（内容 def 声明 unitParts）：换敌先收旧部件（tick/材质/贴图），再挂新敌的
  for (const part of v.parts.values()) { try { part.userData?.dispose?.(); } catch (_) {} }
  v.parts.clear();
  if (def.unitParts) attachUnitParts(v, def.unitParts);
  stageStub._units.set(v.uniqueID, v);
  cast.register(`unit:${v.uniqueID}`, v);
  logicEnemies[i] = def.createUnit();
  logicEnemies[i].actionIndex = 0;
}
function resetUnits() {
  motionPreview?.stop();
  playerView.clearMotion();
  playerView.visible = true;
  playerView._dead = false;
  playerView.restoreBody();
  playerView.resetPose();
  playerView.billboard.rotation.x = 0;
  for (let i = 0; i < ENEMY_SLOTS; i++) {
    const v = enemyViews[i];
    if (!v._defId) continue;
    const keep = v._defId;
    setEnemySlot(i, keep);
    v.setPose({ squash: 1, widen: 1, lean: 0 });
  }
  setStatus('单位已重置');
}

for (let i = 0; i < ENEMY_SLOTS; i++) {
  const v = mkUnit(`e${i}`, 'enemy', 22);
  enemyViews.push(v);
  scene.add(v);
  animator.register(v.uniqueID, v); // 同上：无注册 = 一切体态拍在画廊里静默失效
}
setEnemySlot(0, 'slime');
setEnemySlot(1, 'mossBallA');
setEnemySlot(2, 'staticPuff');
placeUnits();
sharedUnitArtCache.addOnLoad?.(() => {
  applyArt(playerView, null, 'player');
  for (const v of enemyViews) applyArt(v, v._defId, 'enemy');
});

const focusView = () => enemyViews[focusIdx];
const focusLogic = () => logicEnemies[focusIdx];

// ============ 播放基建 ============
const statusEl = document.getElementById('fx-status');
function setStatus(text) { statusEl.textContent = text; }
const toastEl = document.getElementById('fx-toast');
let toastT = 0;
function toast(text) {
  toastEl.textContent = text;
  toastEl.style.opacity = 1;
  clearTimeout(toastT);
  toastT = setTimeout(() => { toastEl.style.opacity = 0; }, 1800);
}

const enemyActScript = getScript('enemyAct');
/** runScript 包一层（每拍独立协程，互不打断——验收场景要可连播对比）。 */
function runWith(fn) {
  return runFx(async (ctx) => { await fn(ctx); });
}

// 播放目录（分组渲染）。每项 = { label, run(ctx) }；run 里用 focusView() 拿目标敌。
const PREVIEWS = [];
const group = (title, items) => { const g = { title, items }; PREVIEWS.push(g); return g; };

// ---- 起手族（families）----
const fam = await import('../stage/fx/scripts/enemies/families.js');
const A = (view) => ({ ctx: null, deps: { scene, uiScene, particles, cast, shake, sceneDef }, unit: view, player: playerView, kinds: [] });
// families 的拍函数收 {ctx, deps, unit, player}——ctx 要 runScript 的真 ctx，经 runWith 注入
function famPlay(maker, view = focusView()) {
  return runWith(async (ctx) => { await maker()({ ...A(view), ctx }); });
}
group('起手族 · strikeWindup（五体态）', [
  { label: 'blob 胶质压团（绿）', enemy: 'mossBallA', run: () => famPlay(() => fam.strikeWindup('blob', { color: 0x7a9a5a })) },
  { label: 'crouch 兽类伏低（土）', enemy: 'diggerMole', run: () => famPlay(() => fam.strikeWindup('crouch', { color: 0x9a7a52 })) },
  { label: 'crouch 重击档', enemy: 'youngRakshasa', run: () => famPlay(() => fam.strikeWindup('crouch', { color: 0x9a7a52, heavy: true })) },
  { label: 'rear 虫类扬头（琥珀）', enemy: 'stoneCocoon', run: () => famPlay(() => fam.strikeWindup('rear', { color: 0xb09060 })) },
  { label: 'hover 飞行扑翼（黄）', enemy: 'buzzbugA', run: () => famPlay(() => fam.strikeWindup('hover', { color: 0xd8c088 })) },
  { label: 'lash 藤蔓预弹（绿）', enemy: 'thornWeed', run: () => famPlay(() => fam.strikeWindup('lash', { color: 0x8aba60 })) },
]);
group('起手族 · 施法/防御/发呆', [
  { label: '吐弹 毒液（绿·彗星）', enemy: 'thornWeed', run: () => famPlay(() => fam.spitGlob({})) },
  { label: '吐弹 粘液（灰·史莱姆）', enemy: 'slimeletA', run: () => famPlay(() => fam.spitGlob({ color: [0.55, 0.62, 0.58], hot: [0.88, 0.96, 0.92], size: 4.0, trailColor: 0x565c58, impactColor: 0x6e7671, muzzleK: 0.52 })) },
  { label: '咒弹 双环（紫）', enemy: 'wraithA', run: () => runWith((ctx) => fam.curseBolt(ctx, stageStub._spellDeps(), { unit: focusView(), player: playerView })) },
  { label: '聚能 gatherFocus（石茧）', enemy: 'stoneCocoon', run: () => famPlay(() => fam.gatherFocus({ vein: [0.85, 0.80, 0.64], moteColor: 0xd8c8a0 })) },
  { label: '爆怒 rageSwell（罗刹）', enemy: 'youngRakshasa', run: () => famPlay(() => fam.rageSwell({})) },
  { label: '竖刺 bristleFx（针鼠）', enemy: 'hedgehog', run: () => famPlay(() => fam.bristleFx({ color: 0xd8c060 })) },
  { label: '硬化 hardenFx（甲虫B）', enemy: 'carrionBeetleB', run: () => famPlay(() => fam.hardenFx({ color: 0xb0a890 })) },
  { label: '掘洞休整 burrowRest（鼹鼠）', enemy: 'diggerMole', run: () => famPlay(() => fam.burrowRest({ color: 0xa89070 })) },
  { label: 'hunker 蜷缩防御（深）', enemy: 'stoneCocoon', run: () => famPlay(() => fam.hunkerFx({ depth: 1.2, dustColor: 0xb8a98c })) },
  { label: 'dazeSway 发呆摇晃', enemy: 'swampAmbusher', run: () => famPlay(() => fam.dazeSway({})) },
  { label: 'wailFx 冰嚎（晶棱环）', enemy: 'snowwolf', run: () => famPlay(() => fam.wailFx({ theme: 'ice', rings: 4, upMotes: 8 })) },
  { label: 'wailFx 怨灵啸（阴波环）', enemy: 'wraithA', run: () => famPlay(() => fam.wailFx({ theme: 'wraith', rings: 3 })) },
  { label: 'trembleWarn 引线震颤', enemy: 'blastPod', run: () => famPlay(() => fam.trembleWarn({})) },
]);

// ---- 形体件（fxPieces 单件）----
const fxp = await import('../stage/fx/scripts/enemies/fxPieces.js');
// 锚点走 unitH 口径（与 fxPieces/families 同源——固定 4.9/3.4 对高立牌全错位）
const chest = (v) => ({ x: v.position.x, y: v.position.y + fxp.unitH(v) * 0.52, z: v.position.z });
const feet = (v) => ({ x: v.position.x, y: v.position.y + fxp.unitH(v) * 0.05, z: v.position.z });
const head = (v) => ({ x: v.position.x, y: v.position.y + fxp.unitH(v) * 0.92, z: v.position.z });
const throat = (v) => ({ x: v.position.x, y: v.position.y + fxp.unitH(v) * 0.42, z: v.position.z });
group('形体件（fxPieces 单件）', [
  { label: 'zapArc 电弧（毛球→玩家）', enemy: 'staticPuff', run: () => runWith(async (ctx) => {
    const a = fxp.zapArc(ctx, stageStub._spellDeps(), { from: chest(focusView()), to: chest(playerView) });
    for (let i = 0; i < 5; i++) { a.jolt(); await ctx.wait(110); }
    await a.promise;
  }) },
  { label: 'wailRing 晶棱环（冰）', enemy: 'snowwolf', run: () => runWith((ctx) => fxp.wailRing(ctx, stageStub._spellDeps(), { at: head(focusView()), color: [0.62, 0.78, 0.98], mode: 'crystal' })) },
  { label: 'wailRing 阴波环（怨灵）', enemy: 'wraithA', run: () => runWith((ctx) => fxp.wailRing(ctx, stageStub._spellDeps(), { at: head(focusView()), color: [0.62, 0.48, 0.90], mode: 'wraith' })) },
  { label: 'wailRing 气压环（素）', run: () => runWith((ctx) => fxp.wailRing(ctx, stageStub._spellDeps(), { at: head(focusView()), color: [0.65, 0.78, 1.10], mode: 'plain' })) },
  { label: 'fuseRing 引线收束圈', enemy: 'blastPod', run: () => runWith((ctx) => fxp.fuseRing(ctx, stageStub._spellDeps(), { at: feet(focusView()), ms: 900 })) },
  { label: 'mossCreep 蔓延根系（苔球→玩家脚底）', enemy: 'mossBallA', run: () => runWith((ctx) => fxp.mossCreep(ctx, stageStub._spellDeps(), { from: feet(focusView()), to: feet(playerView) }).promise) },
  { label: 'mossGrip 缠踝藤束（玩家脚下）', enemy: 'mossBallA', run: () => runWith((ctx) => fxp.mossGrip(ctx, stageStub._spellDeps(), { at: feet(playerView) })) },
  { label: 'mossBurst 湿苔迸裂（玩家命中点）', enemy: 'mossBallA', run: () => runWith((ctx) => fxp.mossBurst(ctx, stageStub._spellDeps(), { at: chest(playerView), size: 16, seed: 1.7 })) },
  { label: 'throatPuff 喉囊充气（绿）', enemy: 'pufferToadA', run: () => runWith((ctx) => fxp.throatPuff(ctx, stageStub._spellDeps(), { at: throat(focusView()), h: fxp.unitH(focusView()), dir: Math.sign(playerView.position.x - focusView().position.x) || -1 })) },
  { label: 'weightSwirl 坠尘旋进（金）', enemy: 'rockPangolin', run: () => runWith((ctx) => fxp.weightSwirl(ctx, stageStub._spellDeps(), { at: feet(focusView()), h: fxp.unitH(focusView()) })) },
  { label: 'edgeSurge 剪影边光（金）', enemy: 'rockPangolin', run: () => { fxp.playEdgeSurge(focusView(), 0xd8a860); toast('边光播放（约 0.6s 自清）'); } },
  { label: 'dustLanding 全域落地尘', enemy: 'diggerMole', run: () => runWith((ctx) => fxp.dustLanding(ctx, stageStub._spellDeps(), { at: feet(focusView()), unit: focusView(), dir: Math.sign(playerView.position.x - focusView().position.x) || -1, count: 18, lampIntensity: 420 })) },
  { label: 'scaleDust 鳞粉锋（妖蝶→玩家）', enemy: 'nymph', run: () => runWith((ctx) => fxp.scaleDust(ctx, stageStub._spellDeps(), { from: chest(focusView()), to: chest(playerView) }).promise) },
  { label: 'arriveDust 抵达粉晕（玩家胸口）', enemy: 'nymph', run: () => runWith((ctx) => fxp.arriveDust(ctx, stageStub._spellDeps(), { at: chest(playerView) })) },
]);

// ---- 腐败之源签名件（地根/根刺/根苞/腐息/菌丝/鞭痕）----
const csfx = await import('../stage/fx/scripts/bosses/corruptSource.js');
// 真剧本分发：boss + 其余两槽当友军（回血/力量拍需要友军）
const bossActRow = (label, kinds, fx) => ({
  label, enemy: 'corruptSource',
  run: () => runWith(async (ctx) => {
    stageStub._snapshot = {
      enemies: [{ uniqueID: focusView().uniqueID, intention: { kinds, hits: 1, damage: 8 } }],
      player: { uniqueID: 'p' },
    };
    await enemyActScript({
      ctx, palace: !!focusView()._fxLayer.body.palace,
      args: { unit: focusView().uniqueID, kinds, hits: 1, fx },
      cast, particles, shake, camera: stageStub._spellDeps().camera, sceneDef,
      unitById: (x) => enemyViews.find((v) => v.uniqueID === x) ?? null,
      scene, uiScene,
    });
  }),
});
group('腐败之源（Boss 剧本 · 真分发）', [
  { label: '酝酿 corruptBrew（真剧本）', enemy: 'corruptSource', run: () => runWith(async (ctx) => {
    const brew = getScript('bosses/corruptBrew');
    if (!brew) { toast('未注册 bosses/corruptBrew'); return; }
    await brew({
      ctx,
      args: { unit: focusView().uniqueID },
      cast, particles, shake,
      scene, uiScene,
      unitById: (x) => enemyViews.find((v) => v.uniqueID === x) ?? null,
    });
  }) },
  bossActRow('召唤（藤蔓推送 → 土丘根爪破土）', ['summon'], 'summon'),
  bossActRow('腐息（虚弱+脆弱）', ['strongDebuff'], 'debuff'),
  bossActRow('回血（菌丝输养）', ['strongBuff'], 'heal'),
  bossActRow('力量（友军根刺注入）', ['strongBuff'], 'strength'),
  bossActRow('攻击（三路藤蔓）', ['attack'], 'attack'),
]);
group('腐败之源（形体件）', [
  { label: '地根网（铺开）', enemy: 'corruptSource', run: () => runWith(async (ctx) => {
    const field = csfx.createRootField(focusView(), stageStub._spellDeps(), {
      size: fxp.unitH(focusView()) * 2.2, onDispose: (fn) => ctx.onKill(fn),
    });
    field.setTarget(1);
    field.pulse(0.6);
    await ctx.wait(2200);
    field.dispose();
  }) },
  { label: '根刺破土（玩家脚下）', enemy: 'corruptSource', run: () => runWith((ctx) => csfx.corruptRootSpike(ctx, stageStub._spellDeps(), {
    at: feet(playerView), h: fxp.unitH(playerView) * 0.85, w: fxp.unitH(playerView) * 0.32, ms: 620, lean: -0.1,
  })) },
  { label: '根苞破土（3D 土丘+根爪）', enemy: 'corruptSource', run: () => runWith((ctx) => csfx.corruptRootEmergence(ctx, stageStub._spellDeps(), {
    at: feet(focusView()), h: fxp.unitH(focusView()) * 0.52, w: fxp.unitH(focusView()) * 0.42, ms: 640,
  }).promise) },
  { label: '藤蔓疾走（3D · Boss→玩家）', enemy: 'corruptSource', run: () => runWith((ctx) => csfx.corruptVineRun(ctx, stageStub._spellDeps(), {
    from: feet(focusView()), to: feet(playerView), ms: 420,
  }).promise) },
  { label: '腐息雾浪（Boss→玩家）', enemy: 'corruptSource', run: () => runWith((ctx) => csfx.corruptMiasma(ctx, stageStub._spellDeps(), {
    from: feet(focusView()), to: feet(playerView), ms: 900,
  }).promise) },
  { label: '缠身腐气（玩家胸口）', enemy: 'corruptSource', run: () => runWith((ctx) => csfx.corruptCling(ctx, stageStub._spellDeps(), {
    at: chest(playerView), size: 14, ms: 620,
  })) },
  { label: '菌丝连（Boss→邻位友军）', enemy: 'corruptSource', run: () => runWith((ctx) => csfx.corruptSapLink(ctx, stageStub._spellDeps(), {
    from: feet(focusView()), to: feet(enemyViews[(focusIdx + 1) % ENEMY_SLOTS]), ms: 560,
  }).promise) },
  { label: '藤鞭抽痕（玩家胸口）', enemy: 'corruptSource', run: () => runWith((ctx) => csfx.corruptLashScar(ctx, stageStub._spellDeps(), {
    at: chest(playerView), dir: 1, scale: 1, ms: 520,
  })) },
]);

// ---- 卡达斯（Boss 剧本 · 世界空间雷电）----
const kardasActRow = (label, kinds, hits, { p2 = false } = {}) => ({
  label, enemy: 'kardas',
  run: () => runWith(async (ctx) => {
    const v = focusView();
    v._bossPhase = p2 ? 2 : 1;
    v._fxLayer?.overlay('bossPlasma', 2, (l) => makePlasmaStorm(l, { particles }));
    v._fxLayer?.setLevel('bossPlasma', p2 ? 0.8 : 0.55);
    stageStub._snapshot = {
      enemies: [{ uniqueID: v.uniqueID, intention: { kinds, hits } }],
      player: { uniqueID: 'p' },
    };
    await enemyActScript({
      ctx, palace: !!focusView()._fxLayer.body.palace,
      args: { unit: v.uniqueID, kinds, hits, fx: null },
      cast, particles, shake, camera: stageStub._spellDeps().camera, sceneDef,
      unitById: (x) => enemyViews.find((e) => e.uniqueID === x) ?? null,
      scene, uiScene,
    });
  }),
});
group('卡达斯（Boss 剧本 · 真分发）', [
  kardasActRow('普攻（2 段掠击 + 接地弧）', ['attack'], 2),
  kardasActRow('重击（撕碎：蓄电 + 双爪雷爆）', ['heavy', 'buff'], 1),
  kardasActRow('防御（植爪接地 + 电衣）', ['defend'], 0),
  kardasActRow('P2 普攻（爪间横雷）', ['attack'], 2, { p2: true }),
  kardasActRow('P2 重击（天雷灌体蓄力）', ['heavy'], 1, { p2: true }),
  { label: '阶段复位（清 P2 标记）', enemy: 'kardas', run: () => { focusView()._bossPhase = 0; toast('P2 标记已清'); } },
]);
group('卡达斯（形体件 · 世界空间雷电）', [
  { label: '常驻雷暴 P1（均值 ~4s 一场）', enemy: 'kardas', run: () => runWith(async (ctx) => {
    const v = focusView();
    v._bossPhase = 1;
    const h = v._fxLayer?.overlay('demoStorm', 2, (l) => makePlasmaStorm(l, { particles }));
    h?.setLevel(0.35);
    h?.burst(2, 420);
    await ctx.wait(2600);
    v._fxLayer?.clear('demoStorm');
    v._bossPhase = 0;
  }) },
  { label: '常驻雷暴 P2（均值 ~2s 一场）', enemy: 'kardas', run: () => runWith(async (ctx) => {
    const v = focusView();
    v._bossPhase = 2;
    const h = v._fxLayer?.overlay('demoStorm', 2, (l) => makePlasmaStorm(l, { particles }));
    h?.setLevel(1);
    h?.burst(6, 900);
    await ctx.wait(2800);
    v._fxLayer?.clear('demoStorm');
    v._bossPhase = 0;
  }) },
  { label: '雷电爪痕（三重斜线）', enemy: 'kardas', run: () => runWith((ctx) => plasmaSlash(ctx, stageStub._spellDeps(), {
    at: chest(playerView), size: fxp.unitW(playerView), dir: 1, strokes: 3, heavy: true,
  })) },
  { label: '命中迸裂（八向短雷）', enemy: 'kardas', run: () => runWith((ctx) => plasmaBurst(ctx, stageStub._spellDeps(), {
    at: chest(playerView), size: fxp.unitW(playerView) * 0.7, count: 8, ms: 240,
  })) },
  { label: '天雷（画面上方劈落）', enemy: 'kardas', run: () => runWith((ctx) => skyBolt(ctx, stageStub._spellDeps(), {
    at: chest(playerView), height: fxp.unitH(playerView) * 5.5, ms: 280,
  })) },
  { label: '地面雷环（转段嘶吼）', enemy: 'kardas', run: () => runWith((ctx) => lightningRing(ctx, stageStub._spellDeps(), {
    at: feet(focusView()), radius: fxp.unitH(focusView()) * 3.1, ms: 640,
  })) },
  { label: '命中·P2 撕碎（天雷 + 交叉爪痕）', enemy: 'kardas', run: () => runWith(async (ctx) => {
    const v = focusView();
    v._bossPhase = 2;
    stageStub._snapshot = { enemies: [{ uniqueID: v.uniqueID, intention: { kinds: ['heavy'], hits: 1, damage: 27 } }] };
    const fx = resolveEnemyHitFx(stageStub, {
      source: { side: 'enemy', defId: 'kardas', uniqueID: v.uniqueID }, type: 'major',
    }, 27, { damage: 27, hits: 1 });
    await runEnemyHitBeat(ctx, stageStub._spellDeps(), {
      fx, unit: playerView, dealt: 27, swing: 27, fromX: v.position.x, source: v,
    });
    v._bossPhase = 0;
  }) },
]);

// ---- 逐敌逐拍（真分发：enemyAct 注册表 + 真实意图枚举）----
const enemySelect = document.getElementById('fx-enemy');
function refreshEnemySelect() {
  const prev = enemySelect.value;
  enemySelect.innerHTML = '';
  for (const d of CAST) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.name ?? d.id}（${d.id}）`;
    enemySelect.appendChild(opt);
  }
  if (prev) enemySelect.value = prev;
}
refreshEnemySelect();
enemySelect.addEventListener('change', () => {
  motionPreview.stop();
  setEnemySlot(focusIdx, enemySelect.value);
  rebuildBeats();   // 逐敌逐拍组跟随下拉重建（换敌后拍的注册表分发也换人）
  // 同步回地址栏：刷新/热更新后仍停在当前敌
  const u = new URL(location.href);
  u.searchParams.set('enemy', enemySelect.value);
  history.replaceState(null, '', u);
});

/** 攻击节拍（真实 _damageHit 全链路：后拉→突进→命中→击退→回位 + 伤害数字）。 */
function playDamageBeat(kinds, hits = 1) {
  const dmg = kinds.includes('heavy') ? 18 : 8;
  stageStub._snapshot = {
    enemies: [{ uniqueID: focusView().uniqueID, intention: { kinds, hits, damage: dmg } }],
    player: { uniqueID: 'p' },
  };
  return new Promise((res) => stageStub._damageHit(playerView, {
    dealt: dmg, shieldAbsorbed: 0, type: 'major',
    source: { uniqueID: focusView().uniqueID, side: 'enemy', defId: focusView()._defId },
  }, res));
}

// 「逐敌逐拍」目录 = 当前下拉敌人的真实拍列表（切敌人时重建；标题带敌人名——
// 验收标记的 key 要自描述，贴回来的清单能直接定位）。攻击类拍自动补伤害
// 节拍——攻击的可视主体（突进/命中/击退/数字）在 damage 拍，不在 act 剧本。
const beatsGroupEl = { items: [] };
const beatsGroup = group('逐敌逐拍（当前目标敌 · 真分发）', beatsGroupEl.items);
function rebuildBeats() {
  beatsGroupEl.items.length = 0;
  const id = enemySelect.value;
  beatsGroup.title = `逐敌逐拍（${getEnemyDefinition(id)?.name ?? id}）`;
  for (const b of intentSamples(id)) {
    beatsGroupEl.items.push({
      label: `拍${b.i} ${b.kinds.join('+')}${b.hits > 1 ? ' ×' + b.hits : ''}${b.note ? ' · ' + b.note : ''}`,
      run: () => {
        // 快照意图（resolveEnemyHitFx 与分发都读它）：手动置 _snapshot
        stageStub._snapshot = {
          enemies: [{ uniqueID: focusView().uniqueID, intention: { kinds: b.kinds, hits: b.hits, damage: 8 } }],
          player: { uniqueID: 'p' },
        };
        return runWith(async (ctx) => {
          await enemyActScript({
            ctx, palace: !!focusView()._fxLayer.body.palace,
            args: { unit: focusView().uniqueID, kinds: b.kinds, hits: b.hits, fx: b.fx,
              targets: b.targets.map(i => enemyViews[(focusIdx + i) % ENEMY_SLOTS]?.uniqueID).filter(Boolean) },
            cast, particles, shake, sceneDef, renderCamera: camera,
            unitById: (x) => enemyViews.find((v) => v.uniqueID === x) ?? null,
            scene, uiScene,
          });
          // isAttackKind 是单 kind 谓词（intentKinds.js），数组判定要 some
          if (b.kinds.some(isAttackKind)) {
            for (let n = 0; n < (b.hits || 1) && !ctx.killed; n++) await playDamageBeat(b.kinds, b.hits);
          }
        });
      },
    });
  }
  renderGroups();
}

// ---- 攻击全链路（速播：起手不占时，突进+命中一气呵成）----
group('攻击全链路（当前敌 → 玩家）', [
  { label: '普攻全链（突进+命中 8 伤）', run: () => runWith(() => playDamageBeat(['attack'], 1)) },
  { label: '重击全链（18 伤）', run: () => runWith(() => playDamageBeat(['attack', 'heavy'], 1)) },
  { label: '连击全链 ×3', run: () => runWith(async () => {
    for (let i = 0; i < 3; i++) await playDamageBeat(['attack'], 3);
  }) },
]);

// ---- 命中三式 + 主题 ----
group('命中三式（受击者 = 玩家）', [
  { label: 'normal 普攻撞击', run: () => runWith(async (ctx) => {
    stageStub._snapshot = { enemies: [{ uniqueID: focusView().uniqueID, intention: { kinds: ['attack'], hits: 1, damage: 7 } }] };
    const fx = resolveEnemyHitFx(stageStub, { source: { side: 'enemy', defId: focusView()._defId, uniqueID: focusView().uniqueID }, type: 'major' }, 7, { damage: 7, hits: 1 });
    await runEnemyHitBeat(ctx, stageStub._spellDeps(), { fx, unit: playerView, dealt: 7, swing: 7, fromX: focusView().position.x });
  }) },
  { label: 'rapid 连击小快', run: () => runWith(async (ctx) => {
    for (let i = 0; i < 3; i++) {
      const fx = resolveEnemyHitFx(stageStub, { source: { side: 'enemy', defId: focusView()._defId, uniqueID: focusView().uniqueID }, type: 'major' }, 3, { damage: 3, hits: 4 });
      await runEnemyHitBeat(ctx, stageStub._spellDeps(), { fx, unit: playerView, dealt: 3, swing: 3, fromX: focusView().position.x });
    }
  }) },
  { label: 'heavy 重击大冲击', run: () => runWith(async (ctx) => {
    const fx = resolveEnemyHitFx(stageStub, { source: { side: 'enemy', defId: focusView()._defId, uniqueID: focusView().uniqueID }, type: 'major' }, 18, { damage: 18, hits: 1 });
    await runEnemyHitBeat(ctx, stageStub._spellDeps(), { fx, unit: playerView, dealt: 18, swing: 18, fromX: focusView().position.x });
  }) },
  { label: '主题行：当前敌（pal/garnish）', run: () => runWith(async (ctx) => {
    const fx = resolveEnemyHitFx(stageStub, { source: { side: 'enemy', defId: focusView()._defId, uniqueID: focusView().uniqueID }, type: 'major' }, 12, { damage: 12, hits: 1 });
    await runEnemyHitBeat(ctx, stageStub._spellDeps(), { fx, unit: playerView, dealt: 12, swing: 12, fromX: focusView().position.x });
    toast(`主题：${focusView()._defId}${fx?.pal ? '（已并入配色）' : '（通配）'}`);
  }) },
]);

// ---- 生死拍（unitBeats 真代码 + 覆写）----
group('生死拍（目标敌 = 当前选中）', [
  { label: '通用死亡（倒牌+焚毁）', run: () => new Promise((res) => stageStub._unitDeathBeat(focusView(), {}, () => { resetUnits(); res(); })) },
  { label: '重击死亡（击退+挣扎）', run: () => new Promise((res) => stageStub._unitDeathBeat(focusView(), { heavy: true }, () => { resetUnits(); res(); })) },
  { label: '假死留尸（复苏倒计时）', run: () => new Promise((res) => stageStub._unitDeathBeat(focusView(), { unit: { _reviveCountdown: 1 } }, res)) },
  { label: '复苏起立 + garnish', run: () => new Promise((res) => {
    focusView().billboard.rotation.x = -1.43; // 倒地姿态起播
    stageStub._unitSpawnBeat(focusView(), () => { enemySpawnGarnishOf(focusView()._defId)?.(stageStub, focusView()); res(); });
  }) },
  { label: '覆写：爆囊自爆（切爆囊后播）', run: () => new Promise((res) => {
    const v = focusView();
    if (!enemyDeathBeatOf(v._defId)) { toast('当前敌无死亡覆写（回落通用）'); }
    const r = enemyDeathBeatOf(v._defId)?.(stageStub, v, { tags: ['blast'] }, () => { setTimeout(resetUnits, 600); res(); });
    if (r === false) { stageStub._unitDeathBeat(v, {}, () => { resetUnits(); res(); }); }
  }) },
  { label: '覆写：史莱姆融化（切史莱姆后播）', run: () => new Promise((res) => {
    const v = focusView();
    const r = enemyDeathBeatOf(v._defId)?.(stageStub, v, {}, () => { setTimeout(resetUnits, 600); res(); });
    if (r === false) { stageStub._unitDeathBeat(v, {}, () => { resetUnits(); res(); }); }
  }) },
]);

// ---- aura 主题 ----
const auraHosts = [];
function setAura(effects) {
  const host = new AuraHost({ object3D: focusView() });
  host.set(resolveUnitAuras(effects, { particles, unit: focusView(), gpu: null }));
  auraHosts.push(host);
}
group('aura 主题（目标敌身上）', [
  { label: '燃烧 burn 3', run: () => setAura([{ effectId: 'burn', stacks: 3 }]) },
  { label: '燃烧 burn 30（烧透）', run: () => setAura([{ effectId: 'burn', stacks: 30 }]) },
  { label: '中毒 poison 5', run: () => setAura([{ effectId: 'poison', stacks: 5 }]) },
  { label: '眩晕 stun', run: () => setAura([{ effectId: 'stun', stacks: 1 }]) },
  { label: '引线 blastFuse 3（充足）', run: () => setAura([{ effectId: 'blastFuse', stacks: 3 }]) },
  { label: '引线 blastFuse 1（将爆）', run: () => setAura([{ effectId: 'blastFuse', stacks: 1 }]) },
  { label: '清空 aura', run: () => { for (const h of auraHosts.splice(0)) h.set(new Map()); } },
]);

// ============ 目录 UI 渲染 + 验收标记 ============
// 验收流：逐项播放 → ✓/✗ 标记（localStorage 持久，再点同键取消）→ 顶栏一键
// 复制「不通过清单 / 验收报告」贴回给开发。键盘：↑↓ 选 · Enter 播 · X/V 标 · C 复制名。
const groupsEl = document.getElementById('fx-groups');
const VERDICT_KEY = 'fxGallery:verdicts';
let verdicts = {};
try { verdicts = JSON.parse(localStorage.getItem(VERDICT_KEY) || '{}') ?? {}; } catch { verdicts = {}; }
const saveVerdicts = () => { try { localStorage.setItem(VERDICT_KEY, JSON.stringify(verdicts)); } catch { /* 隐私模式等 */ } };
const itemKey = (g, item) => `${g.title} / ${item.label}`;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

let onlyFail = false;   // 只看不通过（过滤重渲染）
let loopOn = false;     // 循环重播当前项（动作质量要反复看）
let playGen = 0;        // 播放代际：换播/Esc/关循环 = 递增，旧循环自然退出
let kbdIdx = -1;        // 键盘选中项（平面索引，跨渲染保持位置）

const visibleItems = () => PREVIEWS.flatMap((g) => g.items.map((it) => ({ g, it })));

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 走降级 */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

function markPlaying(row) {
  for (const el of groupsEl.querySelectorAll('.fx-item.playing')) el.classList.remove('playing');
  row?.classList.add('playing');
}
function highlightKbd() {
  for (const el of groupsEl.querySelectorAll('.fx-item.kbd-active')) el.classList.remove('kbd-active');
  const it = visibleItems()[kbdIdx]?.it;
  if (it?._row) { it._row.classList.add('kbd-active'); it._row.scrollIntoView({ block: 'nearest' }); }
}

function setVerdict(g, item, v) {
  const key = itemKey(g, item);
  const next = verdicts[key] === v ? null : v;   // 同键再点 = 取消标记
  if (next) verdicts[key] = next; else delete verdicts[key];
  saveVerdicts();
  renderGroups();
  highlightKbd();
  toast(`${next ? (v === 'fail' ? '已标记不通过' : '已标记通过') : '已取消标记'}：${item.label}`);
}

async function playItem(g, item) {
  motionPreview.stop();
  const gen = ++playGen;
  let round = 0;
  try {
    do {
      round++;
      // 预览项绑了消费者敌人 → 自动换装到该立绘（「不同 fx 用对应敌人播」）
      if (item.enemy && focusView()._defId !== item.enemy) {
        setEnemySlot(focusIdx, item.enemy);
        enemySelect.value = item.enemy; // 下拉静默同步（不触发 beats 重建）
        await sleepMs(160);
      }
      if (gen !== playGen) return;
      setStatus(loopOn ? `循环 ${round}：${item.label}` : `播放：${item.label}`);
      // runWith 返回 {ctx,promise,kill}——等真 promise（直接 await 对象 = 状态标签瞬跳「完」）
      const r = item.run();
      await (r?.promise ?? sleepMs(900)); // 无 promise 的 fire-and-forget 项给固定窗
      if (gen !== playGen) return;
      if (!loopOn) break;
      await sleepMs(650);
    } while (gen === playGen);
    setStatus(`完：${item.label}`);
  } catch (e) {
    console.error('[fxGallery] 播放异常', e);
    toast('播放异常（见控制台）');
  }
}

function appendItemRow(g, item) {
  const key = itemKey(g, item);
  const v = verdicts[key];
  const row = document.createElement('div');
  row.className = 'fx-item' + (v === 'fail' ? ' is-fail' : v === 'pass' ? ' is-pass' : '');
  const play = document.createElement('button');
  play.className = 'fx-play';
  play.textContent = item.label;
  play.title = item.label;
  play.addEventListener('click', () => { markPlaying(row); playItem(g, item); });
  row.appendChild(play);
  const mkBtn = (cls, txt, title, fn) => {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = txt;
    b.title = title;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    row.appendChild(b);
  };
  mkBtn('fx-v fail', '✗', '标记不通过', () => setVerdict(g, item, 'fail'));
  mkBtn('fx-v pass', '✓', '标记通过', () => setVerdict(g, item, 'pass'));
  mkBtn('fx-copy', '⧉', '复制效果名称', async () => {
    if (await copyText(item.label)) toast('已复制：' + item.label);
  });
  item._row = row;
  groupsEl.appendChild(row);
}

function refreshVStats() {
  const cur = visibleItems();
  const nP = cur.filter(({ g, it }) => verdicts[itemKey(g, it)] === 'pass').length;
  const nF = cur.filter(({ g, it }) => verdicts[itemKey(g, it)] === 'fail').length;
  document.getElementById('fx-vstats').textContent = `验收 ✓${nP} ✗${nF} 未验${cur.length - nP - nF}`;
}

function renderGroups() {
  groupsEl.innerHTML = '';
  for (const g of PREVIEWS) {
    const items = onlyFail ? g.items.filter((it) => verdicts[itemKey(g, it)] === 'fail') : g.items;
    if (!items.length) continue;
    const nFail = g.items.filter((it) => verdicts[itemKey(g, it)] === 'fail').length;
    const h = document.createElement('h2');
    h.textContent = g.title + (nFail ? ` ✗${nFail}` : '');
    groupsEl.appendChild(h);
    for (const item of items) appendItemRow(g, item);
  }
  refreshVStats();
}

// ---- 顶栏工具条 ----
document.getElementById('fx-only-fail').addEventListener('change', (e) => {
  onlyFail = e.target.checked;
  kbdIdx = -1;
  renderGroups();
});
const loopBtn = document.getElementById('fx-loop');
loopBtn.addEventListener('click', () => {
  loopOn = !loopOn;
  if (!loopOn) playGen++;
  loopBtn.textContent = `循环重播：${loopOn ? '开' : '关'}`;
});
const stamp = () => new Date().toLocaleString('zh-CN', { hour12: false });
const failedKeys = () => Object.keys(verdicts).filter((k) => verdicts[k] === 'fail');
const passedKeys = () => Object.keys(verdicts).filter((k) => verdicts[k] === 'pass');
document.getElementById('fx-copy-fails').addEventListener('click', async () => {
  const fails = failedKeys();
  if (!fails.length) { toast('还没有不通过标记'); return; }
  const text = `fxGallery 不通过（${stamp()}）：\n${fails.map((k) => `- ${k}`).join('\n')}`;
  if (await copyText(text)) toast(`已复制 ${fails.length} 项不通过`);
});
document.getElementById('fx-copy-report').addEventListener('click', async () => {
  const fails = failedKeys();
  const passes = passedKeys();
  if (!fails.length && !passes.length) { toast('还没有任何标记'); return; }
  const sect = (title, keys) => `${title} ${keys.length}：\n${keys.length ? keys.map((k) => `- ${k}`).join('\n') : '（无）'}`;
  const text = `fxGallery 验收报告（${stamp()}）\n${sect('不通过', fails)}\n${sect('通过', passes)}`;
  if (await copyText(text)) toast('已复制验收报告');
});
const clearBtn = document.getElementById('fx-clear-verdicts');
let clearArmed = 0;
clearBtn.addEventListener('click', () => {
  if (Date.now() - clearArmed > 2500) { clearArmed = Date.now(); toast('再点一次确认清除全部标记'); return; }
  clearArmed = 0;
  verdicts = {};
  saveVerdicts();
  renderGroups();
  toast('已清除全部标记');
});

// ---- 键盘验收流 ----
window.addEventListener('keydown', (e) => {
  if (e.target instanceof Element && e.target.closest('input, select, textarea, #fx-motion')) return;
  const items = visibleItems();
  if (!items.length) return;
  const cur = items[Math.min(kbdIdx, items.length - 1)];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    kbdIdx = Math.min(items.length - 1, Math.max(0, (kbdIdx < 0 ? 0 : kbdIdx) + (e.key === 'ArrowDown' ? 1 : -1)));
    highlightKbd();
  } else if (e.key === 'Enter') {
    if (kbdIdx < 0) { kbdIdx = 0; highlightKbd(); }
    const pick = items[kbdIdx];
    markPlaying(pick.it._row);
    playItem(pick.g, pick.it);
  } else if (e.key === 'x' || e.key === 'X') {
    if (cur) setVerdict(cur.g, cur.it, 'fail');
  } else if (e.key === 'v' || e.key === 'V') {
    if (cur) setVerdict(cur.g, cur.it, 'pass');
  } else if (e.key === 'c' || e.key === 'C') {
    if (cur && cur.it?._row) copyText(cur.it.label).then((ok) => { if (ok) toast('已复制：' + cur.it.label); });
  } else if (e.key === 'Escape') {
    playGen++;
    setStatus('已停止');
  }
});

document.getElementById('fx-reset').addEventListener('click', resetUnits);
rebuildBeats();
renderGroups();

// ============ 主题战生成器（POST /forge-save → 跳真实战斗） ============
const forgePicksEl = document.getElementById('fx-forge-picks');
const FORGE_LIST = CAST;
for (const d of FORGE_LIST) {
  const lab = document.createElement('label');
  lab.style.display = 'inline-block';
  lab.style.marginRight = '4px';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.value = d.id;
  lab.appendChild(cb);
  lab.appendChild(document.createTextNode(d.name ?? d.id));
  forgePicksEl.appendChild(lab);
}
document.getElementById('fx-forge-go').addEventListener('click', async () => {
  const ids = [...forgePicksEl.querySelectorAll('input:checked')].map(i => i.value);
  if (!ids.length) { toast('先勾选至少一个敌人'); return; }
  const floor = Number(document.getElementById('fx-forge-floor').value) || 3;
  const hp = Number(document.getElementById('fx-forge-hp').value) || 65;
  try {
    const res = await fetch('/forge-save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enemies: ids, floor, hp }),
    });
    const data = await res.json();
    if (!data.save) throw new Error(data.error ?? '生成失败');
    toast(`存档 ${data.save} 已生成，跳转战斗…`);
    setTimeout(() => { location.href = `/?debug=1&save=${data.save}`; }, 500);
  } catch (e) {
    toast('生成失败：' + e.message);
  }
});

// ============ 交互（拖拽/滚轮，roomGallery 同款） ============
let dragging = false, lastX = 0, lastY = 0;
canvas.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', e => {
  if (!dragging) return;
  orbit.az -= (e.clientX - lastX) * 0.004;
  orbit.el = THREE.MathUtils.clamp(orbit.el + (e.clientY - lastY) * 0.003, 0.1, 1.4);
  lastX = e.clientX; lastY = e.clientY;
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  orbit.dist = THREE.MathUtils.clamp(orbit.dist * (1 + Math.sign(e.deltaY) * 0.08), 60, 520);
}, { passive: false });

// ============ 主循环 ============
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const halfH = WORLD_HEIGHT / 2;
  const halfW = halfH * camera.aspect;
  uiCamera.left = -halfW; uiCamera.right = halfW;
  uiCamera.top = halfH; uiCamera.bottom = -halfH;
  uiCamera.updateProjectionMatrix();
  moonComposer?.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

const _shakeVec = new THREE.Vector3();
const viewDirection = new THREE.Vector3(), tint = new THREE.Color();
const actors = [playerView, ...enemyViews];
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  motionPreview?.tick(dt);
  room.update(dt, particles, camera.position);
  // 相机 = 轨道基位 + Σ震屏偏移（迷你导演合成）
  const ce = Math.cos(orbit.el), se = Math.sin(orbit.el);
  camera.position.set(
    orbit.target.x + orbit.dist * ce * Math.sin(orbit.az),
    orbit.target.y + orbit.dist * se,
    orbit.target.z + orbit.dist * ce * Math.cos(orbit.az),
  );
  director.sumInto(_shakeVec);
  camera.position.add(_shakeVec);
  camera.lookAt(orbit.target);
  camera.getWorldDirection(viewDirection).negate();
  for (const actor of actors) {
    actor.update(motionPreview.delta(actor, dt));
    actor.faceCamera(viewDirection);
    actor.applyLightTint(room.sampleStandeeTint(actor.position, tint));
  }
  particles.update(dt);
  drawFrame({ scene, camera, world: moonComposer, particles: [particles2World], dt, uiScene, uiCamera });
  window.__ready = true;
});

// URL 参数（刷新/热更新保持现场）：
//   ?enemy=<defId>  预选目标敌（下拉同步；换敌后地址栏自动更新）
//   ?phase=2        预设 Boss 相（MEFM 等：逐拍 attack 走 P2 支路）
{
  const params = new URLSearchParams(location.search);
  const want = params.get('enemy');
  if (want && getEnemyDefinition(want)) {
    enemySelect.value = want;
    setEnemySlot(focusIdx, want);
    rebuildBeats();
    if (params.get('phase') === '2') enemyViews[focusIdx]._bossPhase = 2;
  }
}

motionPreview = installMotionPreview({
  player: playerView, enemy: focusView, actors,
  prepare() {
    playGen++;
    if (playerView._dead || !playerView.visible) resetUnits();
  },
  async share(url) {
    try { if (await copyText(url)) return toast('已复制当前帧链接'); } catch { /* 可手动复制 */ }
    window.prompt('复制当前帧链接', url);
  },
  selectEnemy(id) {
    if (focusView()._defId === id && !focusView()._dead) return;
    setEnemySlot(focusIdx, id);
    enemySelect.value = id;
    rebuildBeats();
  },
  camera, orbit, cast, particles, shake, notify: stageStub.notify,
});
window.__fxGallery = { scene, uiScene, renderer, camera, enemyViews, playerView, stageStub };
