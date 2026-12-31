// node tools/testChapters.mjs · 固定局面只用真实指令与事件入口，不需要图形环境。
import assert from 'node:assert/strict';
import '../src/core/content/index.js';
import { BattleDriver } from '../src/core/sdk/driver.js';
import { projectCardFull } from '../src/bridge/projection.js';
import { DealDamageInstruction, GainShieldInstruction } from '../src/core/instructions/combat.js';
import { UnitSpawnInstruction } from '../src/core/instructions/units.js';
import { AddEffectInstruction } from '../src/core/instructions/effects.js';
import { refreshIntentions } from '../src/core/instructions/aiAct.js';
import { getEventDefinition } from '../src/core/events/registry.js';
import { campHealAmount, campRest } from '../src/core/run/rooms/camp.js';
import { eventView, playEvent } from '../src/core/run/rooms/event.js';
import { createRun, completeRoom, enterRoomFromPrep, roomOf } from '../src/core/run/runFlow.js';
import { snapshotRun } from '../src/shell/saves.js';
import { restoreRunFromSave } from '../src/core/run/saveRestore.js';
import { generateEncounter, spawnEnemy } from '../src/core/run/floorEnemyGenerator.js';
import { isBattleKind } from '../src/core/run/towerLayout.js';
import { createSkillRuntime } from '../src/core/state/skillRuntime.js';
import { allSkills, getSkillDefinition } from '../src/core/skills/registry.js';
import { getEffectDefinition } from '../src/core/effects/registry.js';
import { ENEMY_INITIAL_SLOTS, lowestFreeEnemySlot } from '../src/core/state/battleState.js';
import { activeRelics } from '../src/core/run/prep.js';
import { promoteCard } from '../src/core/run/promotion.js';
import { keywordsOf } from '../src/core/skills/cardModifiers.js';
import { initGuard } from '../src/core/state/guard.js';
import { commonPool, spawnRewards, chooseRewardPack, rollTrainingChoices } from '../src/core/run/rewards.js';
import { recordKills } from '../src/core/run/runStats.js';

// 按钮用实际可恢复的生命，不溢出，不漏常驻遗物的治疗。
for (const [hp, flask, amount] of [[5, false, 23], [5, true, 31], [50, true, 15], [65, true, 0]]) {
  const run = createRun({ seed: 2712 });
  run.currentRoom = 'campRest';
  run.player.hp = hp;
  if (flask) run.player.relics.push('springFlask');
  assert.equal(campHealAmount(run), amount);
  assert.equal(run.player.hp, hp);
  campRest(run);
  assert.equal(run.player.hp, hp + amount);
}

const punches = Array(10).fill('punchC');
function battle(enemies, relics = [], deck = punches) {
  const d = new BattleDriver({ enemies, deck });
  d.player.relics.push(...relics);
  d.start();
  return d;
}
function hit(d, target, amount) {
  d.dispatch(new DealDamageInstruction({ source: d.player, target, amount }));
}

// 原有取整与两个上限都翻倍。首层三拳只走一半，下回合要重新集火。
{
  for (const defId of ['slime', 'weirdRemi']) {
    for (let maxHp = 18; maxHp <= 600; maxHp++) {
      const e = { maxHp, defId };
      initGuard(e, false);
      const cap = defId === 'weirdRemi' ? 30 : 40;
      const previous = Math.max(8, Math.min(cap, Math.round(maxHp <= 60 ? 0.32 * maxHp : 10 + 0.17 * maxHp)));
      assert.equal(e.guard.threshold, previous * 2);
      assert.ok(e.guard.threshold < maxHp);
    }
  }
  for (const [defId, hp, story] of [['slime', 47, true], ['slime', 17], ['intactDrone', 200], ['blastPod', 45]]) {
    const unit = { maxHp: hp, defId };
    initGuard(unit, story);
    assert.equal(unit.guard, null);
  }
  const d = battle(['slime']);
  const [enemy] = d.state.enemies;
  d.playAll(['punchC', 'punchC', 'punchC']);
  assert.equal('defense' in enemy, false);
  assert.equal(enemy.getEffectStacks('defense'), 1);
  assert.equal(enemy.normalDefense, 1);
  assert.deepEqual(enemy.guard, { threshold: 30, lost: 15, broken: false });
  d.endTurn();
  assert.equal(enemy.guard.lost, 0);
  hit(d, enemy, 30);
  assert.equal(enemy.guard.lost, 29);
  assert(!enemy.guard.broken);
  hit(d, enemy, 2);
  assert(enemy.guard.broken);
  assert.equal(enemy.getEffectStacks('defense'), 0);
  assert.deepEqual(enemy.intention.kinds, ['stun']);
  const before = enemy.actionIndex;
  d.state.scratch.skipEnemyTurns = 1;
  d.endTurn();
  assert(enemy.guard.broken);
  assert.equal(enemy.getEffectStacks('defense'), 0);
  d.endTurn();
  assert.equal(enemy.actionIndex, before);
  assert(!enemy.guard.broken);
  assert.equal(enemy.getEffectStacks('stun'), 0);
  assert.equal(enemy.getEffectStacks('defense'), enemy.normalDefense);
  assert(!enemy.intention.kinds.includes('stun'));
  const [wolf, king] = battle(['snowwolf', 'pangolinKing']).state.enemies;
  assert.equal(wolf.guard.threshold, 36);
  assert.equal(wolf.getEffectStacks('defense'), 2);
  assert.equal(king.guard, null);
  assert.equal(king.getEffectStacks('defense'), 0);
}

// 召唤和开战用相同的防御来源。临时增益不会混入常态值。
{
  const d = battle(['slime']);
  const u = spawnEnemy('rockPangolin');
  d.dispatch(new UnitSpawnInstruction({ unit: u }));
  assert.equal(u.normalDefense, 4);
  assert.equal(u.getEffectStacks('defense'), 4);
  const grant = () => d.dispatch(new AddEffectInstruction({ target: u, effectId: 'defense', stacks: 3 }));
  grant();
  hit(d, u, u.guard.threshold + 7);
  assert(u.guard.broken);
  grant();
  assert.equal(u.getEffectStacks('defense'), 0);
  d.endTurn();
  assert.equal(u.getEffectStacks('defense'), 4);
  assert.equal(u.actionIndex, 0);
}

// 穿山甲王即使损血超过通用上限也照常行动；打碎 50 护盾才触发原有的一拍眩晕。
{
  const d = battle(['pangolinKing']);
  const [u] = d.state.enemies;
  d.endTurn();
  assert.equal(u.getEffectStacks('defense'), 2);
  hit(d, u, 85);
  assert.equal(u.getEffectStacks('stun'), 0);
  d.endTurn();
  assert.equal(u.shield, 50);
  hit(d, u, 52);
  assert.equal(u.getEffectStacks('stun'), 1);
  assert.equal(u.getEffectStacks('defense'), 2);
  d.endTurn();
  assert.equal(u.actionIndex, 2);
  assert.equal(u.getEffectStacks('stun'), 0);
}

// 新增散卡不挤占常规选牌。首层和同通道的后续楼层应走同一条抽取路径。
{
  const excluded = new Set(['testEdgeC', 'downpourB', 'gatherForceC']);
  for (const route of ['body', 'fire']) {
    for (let seed = 1; seed <= 32; seed++) {
      const make = floor => {
        const run = createRun({ seed, route });
        run.floor = floor;
        spawnRewards(run);
        if (!run.rewards.packId) chooseRewardPack(run, route);
        return run;
      };
      const first = make(1);
      assert.deepEqual(first.rewards, make(2).rewards);
      assert(!commonPool(first, 'A').some(def => excluded.has(def.id)));
      for (const ids of [first.rewards.skillChoices, rollTrainingChoices(first)]) {
        assert(!ids.some(id => excluded.has(id)));
        assert.equal(new Set(ids).size, ids.length);
      }
    }
  }
}

// 普通抽牌只写「抽N」，指定牌种、位置等额外条件仍要写明。
{
  assert.equal(getSkillDefinition('adrenalineB').describe(), '获得1行动点，抽2');
  assert.equal(getSkillDefinition('adrenalineA').describe(), '获得1行动点，抽3');
  const d = battle(['slime']);
  for (const { id } of allSkills()) {
    const { text, textAlt } = projectCardFull(d.battle, createSkillRuntime(id));
    for (const face of [text, textAlt]) {
      if (face) assert.doesNotMatch(face, /抽(?:\s+\d|\d+\s*(?:张|[牌卡](?![库组堆])))/u, id);
    }
  }
}

// 「待发」保持为可悬停的效果词条，说明只随词条走。下回合兑现时不受上限裁切。
{
  const effect = getEffectDefinition('bankedAction');
  const face = getSkillDefinition('gatherForceC').describe();
  assert.ok(face.includes(`/effect{${effect.name}}1`));
  assert.ok(!face.includes('下回合') && effect.description.includes('下回合'));
  const d = battle(['knightCommander'], [], Array(10).fill('gatherForceC'));
  const ap = d.player.actionPoints;
  d.play('gatherForceC');
  assert.equal(d.player.getEffectStacks('bankedAction'), 1);
  d.endTurn();
  assert.equal(d.player.actionPoints, ap + 1);
  assert.equal(d.player.getEffectStacks('bankedAction'), 0);
  assert.deepEqual(d.state.enemies.map(e => e.slot).sort(), ENEMY_INITIAL_SLOTS[2]);
}
// 幼虫出生在花瓣两侧。击倒右边的一只，第三拍要补回原空位，不挪动仍在场的单位。
{
  const d = battle(['greenhouseQueen']);
  const [queen, left, right] = d.state.enemies;
  assert.deepEqual([left.slot, queen.slot, right.slot], ENEMY_INITIAL_SLOTS[2]);
  assert.equal(lowestFreeEnemySlot(d.state, 3), lowestFreeEnemySlot(d.state));
  hit(d, right, 500);
  assert.ok(right.isDead());
  for (let i = 0; i < 3; i++) d.endTurn();
  const next = d.state.enemies.at(-1);
  assert.notEqual(next, right);
  assert.equal(next.defId, 'butterflyLarva');
  assert.deepEqual([left.slot, queen.slot, next.slot], ENEMY_INITIAL_SLOTS[2]);
}

{
  const d = battle(['candleWarden']);
  const [e] = d.state.enemies;
  e.actionIndex = 2; // 添烛和半血加速撞上同一回合
  e._bellCount = 3;
  e.hp = e.maxHp / 2;
  refreshIntentions(d.ctx);
  assert.equal(e.intention.fx, 'toll');
  assert.equal(e.intention.damage, 16);
  assert.equal(e.intention.shield, 16);
  d.play('punchC');
  assert.equal(e.intention.fx, 'muted');
  assert.equal(e.intention.damage, undefined);
  d.endTurn();
  assert.equal(e._bellCount, 0);
  assert.equal(d.player.hp, d.player.maxHp);
}
{
  const d = battle(['divineShell']);
  const [e] = d.state.enemies;
  hit(d, e, 120);
  assert.equal(e._phase, 2);
  d.endTurn();
  assert.equal(e.intention.fx, 'feathers');
  hit(d, e, 999);
  assert.equal(e._phase, 3);
  assert.equal(e.hp, 1);
  const calls = d.calls('playScript').map(c => c.args[0]).filter(p => p.script === 'bosses/unfurl');
  assert.deepEqual(calls.map(p => p.phase), [2, 3]);
}
{
  const d = battle(['essenceEater']);
  const [e] = d.state.enemies;
  e.hp = 125;
  d.endTurn(); // 吸食回到 70% 以上，不能回退到一阶段
  assert.equal(e.hp, 137);
  assert.equal(e._phase, 2);
  assert.equal(e.intention.damage, 6 + e.getStat('attack'));
  d.dispatch(new AddEffectInstruction({ target: d.player, effectId: 'strength', stacks: 1 }));
  refreshIntentions(d.ctx);
  assert.equal(e.intention.fx, 'siphon');
  d.endTurn();
  assert.equal(d.player.hp, d.player.maxHp);
  assert.equal(d.player.getEffectStacks('strength'), 0);
  assert.equal(e.intention.hits, 2);
}
{
  const d = battle(['wireGuard']);
  const [e] = d.state.enemies;
  d.endTurn();
  assert.equal(e.shield, 10);
  for (let n = 4; n > 0; n--) {
    assert.equal(e.intention.hits, n);
    hit(d, e, 2);
  }
  assert.equal(e.hp, e.maxHp);
  assert.equal(e.intention.fx, 'grounded');
  d.endTurn();
  assert.equal(d.player.hp, d.player.maxHp);
  d.endTurn();
  assert.equal(e.intention.hits, 4);
}
{
  const d = battle(['oracleYes', 'oracleNo']);
  const [yes, no] = d.state.enemies;
  d.playAll(['punchC', 'punchC']);
  assert.equal(no.intention.fx, 'no');
  d.play('punchC');
  assert.equal(no.intention.fx, 'twinWard');
  assert.equal(yes.intention.fx, 'yes');
  hit(d, yes, yes.guard.threshold);
  assert(yes.guard.broken);
  d.endTurn();
  assert.equal(yes.actionIndex, 0);
  assert.equal(d.player.hp, d.player.maxHp);
  assert.equal(yes.intention.fx, 'twinWard');
  hit(d, yes, 500);
  assert.equal(no.intention.fx, 'severed');
}
{
  const d = battle(['lastSentinel']);
  const [old, sub] = d.state.enemies;
  assert(old.retired && old.isDead() && !d.isFinished());
  assert.equal(sub.defId, 'understudy');
  assert.equal(sub.slot, old.slot);
  assert.equal(d.calls('unitDeath').length, 1);
  assert.equal(d.calls('unitSpawned').length, 1);
  d.playAll(['punchC', 'punchC']);
  assert.equal(sub.intention.fx, 'lostLine');
  d.endTurn();
  assert.equal(d.player.hp, d.player.maxHp);
  assert.equal(sub.intention.fx, 'prompt');
  hit(d, sub, 999);
  assert.equal(d.verdict, 'victory');
  const run = createRun();
  recordKills(run, d.state.enemies);
  assert.deepEqual(run.stats.kills, { understudy: 1 });
}
{
  const d = battle(['wellBell','echoShade']);
  const [bell, shade] = d.state.enemies;
  assert.equal(bell.intention.damage, 3);
  d.play('punchC');
  assert.equal(bell.intention.damage, 16);
  d.play('punchC');
  assert.equal(bell.intention.damage, 3);
  assert.equal(shade.intention.hits, 2);
  d.endTurn();
  assert.equal(shade.intention.hits, 1);
}
{
  const d = battle(['ferryKeeper']);
  const [e] = d.state.enemies;
  assert.equal(e.intention.damage, 7);
  d.dump(d.state.zones.hand.slice(0, 3).map(c => c.uniqueID));
  assert.equal(e.intention.damage, 15);
  d.endTurn();
  assert.equal(d.player.hp, d.player.maxHp - 12);
}
{
  const d = battle(['meridianEye', 'nightPress']);
  const [e, press] = d.state.enemies;
  d.playAll(['punchC', 'punchC']);
  assert.equal(e.intention.fx, 'reflect');
  e.shield = 10; // 反射击穿现有护盾，意图说明的 22 点生命必须兑现。
  const hp = e.hp;
  d.endTurn();
  assert.equal(e.hp, hp - 22);
  assert.equal(press.intention.hits, 2);
  assert.equal(d.player.hp, d.player.maxHp);
}
{
  const d = battle(['ferryKeeper'], ['cloudBottle','rainStamp','slowWatch','lightningBell']);
  const [e] = d.state.enemies;
  d.dispatch(new GainShieldInstruction({ target: e, amount: 50 }));
  d.playAll(['punchC', 'punchC']);
  assert.equal(e.hp, e.maxHp - 6);
  d.endTurn();
  assert.equal(d.player.shield, 7);
  assert.equal(d.player.mana, 3);
  assert.equal(d.handIds().length, d.player.maxHandSize + 2);
  assert.equal(d.player.actionPoints, d.player.maxActionPoints + 1);
  d.endTurn();
  assert.equal(d.player.actionPoints, d.player.maxActionPoints);
}
console.log('通过 · 连击卸雷、感应与破防、换班、回声、渡船、光束、制版、四件信物');

function at(run, floor) {
  run.gameStage = 'prep';
  run.floor = floor;
  run.roomData = null;
  enterRoomFromPrep(run);
  return eventView(run);
}
function pick(run, choice) {
  const r = playEvent(run, { choice });
  assert.throws(() => playEvent(run, { choice }), /已经结算/);
  completeRoom(run);
  return r;
}
function restore(run) {
  const copy = createRun({ seed: run.seed });
  restoreRunFromSave(copy, JSON.parse(JSON.stringify(snapshotRun(run))));
  return copy;
}
for (const method of ['letter', 'sample', 'write', 'fee']) {
  let run = createRun({ seed: 39 });
  assert.equal(at(run, 33).id, 'nightPost');
  pick(run, 'carry');
  run = restore(run);
  assert(run.eventFlags.cloudLetter);
  assert.equal(at(run, 47).id, 'lastBoat');
  pick(run, 'sound');
  run = restore(run);
  assert.equal(run.pendingManaBonus, 2);
  assert.equal(at(run, 54).id, 'cloudGate');
  pick(run, 'climb');
  assert.equal(eventView(run).id, 'myth');
  pick(run, 'leave');
  assert.equal(run.floor, 55);
  assert.equal(at(run, 55).id, 'cloudReply');
  const mailed = pick(run, method);
  assert.equal(mailed.outcome.replyFlight, ['letter', 'sample'].includes(method) ? method : undefined);
  assert.equal(eventView(run).id, 'myth');
  pick(run, 'leave');
  assert.equal(run.floor, 56);
  assert.equal(run.eventFlags.weatherEntry, method);
  const plus = ['letter', 'sample'].includes(method);
  if (plus) assert(activeRelics(run).includes(method === 'letter' ? 'rainStamp' : 'cloudBottle'));
  const view = at(run, 65);
  assert.equal(view.id, 'lastFolio');
  assert.equal(view.pages[0].text.includes('铁卫来信'), plus);
  const bonus = run.pendingManaBonus;
  pick(run, 'leave');
  assert.equal(run.pendingManaBonus, bonus + Number(plus));
}
{
  const noLetter = createRun();
  noLetter.eventFlags = { cloudSample: true };
  at(noLetter, 55);
  assert.equal(pick(noLetter, 'sample').outcome.replyFlight, undefined);
}
{
  const run = createRun();
  at(run, 54);
  pick(run, 'finish');
  assert.deepEqual([run.floor, run.gameStage, run.result], [54, 'end', 'victory']);
  const replay = restore(run);
  assert.deepEqual([replay.floor, replay.gameStage, replay.result], [54, 'end', 'victory']);
  const story = createRun();
  story.storyMode = true;
  for (const [f,id] of [[33,'market'],[47,'restEvent'],[54,'myth'],[55,'myth']]) assert.equal(at(story, f).id, id);
}
for (const [total, floor, result] of [[67,68,'victory'], [67,35,'defeat'], [18,19,'victory']]) {
  const run = createRun({ totalFloors: total, seed: 52 });
  Object.assign(run, { gameStage: 'end', floor, result });
  if (result === 'defeat') run.player.hp = 0;
  for (const debugMode of [false, true]) {
    const replay = restore({ ...run, debugMode });
    assert.equal(replay.totalFloors, total);
    assert.equal(replay.floor, Math.min(total, floor));
    assert.equal(replay.result, result);
    assert.equal(replay.gameStage, 'end');
    assert.equal(replay.encounter, null);
    assert.equal(replay.player.hp, run.player.hp);
  }
}
{
  let run = createRun();
  run.player.deck = punches.map(id => createSkillRuntime(id));
  run.player.money = 0;
  run.roomTable[21] = 'event';
  at(run, 21);
  run.roomData = { eventId: 'punchPress' };
  const choice = eventView(run).choices[0];
  assert(choice.disabled);
  assert.throws(() => playEvent(run, { choice: choice.id }), /不能选/);
  run.player.money = 50;
  pick(run, choice.id);
  run = restore(run);
  const punched = run.player.deck.filter(c => keywordsOf(c).includes('innate'));
  assert.equal(punched.length, 1);
  run.player.bodyLevel = 5;
  assert(promoteCard(run, punched[0].uniqueID));
  assert(keywordsOf(punched[0]).includes('innate'));
  const d = battle(['slime'], [], run.player.deck);
  assert.equal(d.handIds().length, 5);
  assert(d.handIds().includes(punched[0].defId));
}
console.log('通过 · 送信四种结局、同层奖励、读档、主动结算、故事隔离、检票后晋升');

const chapter = { redMitten: 1, thunderChimes: 2, punchPress: 2, rollCall: 2, backwardClock: 3, echoRecord: 3, cloudWell: 3 };
const creatures = new Set();
const events = new Set();
for (let seed = 1; seed <= 120; seed++) {
  const run = createRun({ seed });
  run.player.money = 80;
  run.player.bodyLevel = 2;
  for (let f = 1; f <= run.totalFloors; f++) {
    const kind = roomOf(run, f);
    if (isBattleKind(kind)) {
      run.floor = f;
      const encounter = generateEncounter(run);
      assert.deepEqual(encounter, generateEncounter(run));
      for (const e of encounter) {
        assert(spawnEnemy(e).maxHp > 0);
        creatures.add(e.defId);
      }
    } else if (kind === 'event') {
      const view = at(run, f);
      events.add(view.id);
      const before = run.rng.getState();
      assert.deepEqual(eventView(run), view);
      assert.equal(run.rng.getState(), before);
      for (const ch of view.choices.filter(ch => !ch.disabled)) {
        const fork = restore(run);
        fork.currentRoom = 'event';
        fork.gameStage = 'room';
        fork.roomData = { eventId: view.id };
        pick(fork, ch.id);
        if (view.id in chapter) assert(!getEventDefinition(view.id).requires(fork));
      }
    }
  }
}
for (const id of Object.keys(chapter)) assert(events.has(id), id);
for (const id of 'wireGuard lateBugler lampClerk oracleYes oracleNo echoShade wellBell tabletMender bridgeStatue ferryKeeper lastSentinel meridianEye starReader pageBinder nightPress'.split(' ')) assert(creatures.has(id), id);
console.log('通过 · 120 个种子的编成与偶遇分支', creatures.size, '种敌人，', events.size, '种随机事件');
