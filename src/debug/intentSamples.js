// 画廊里的逻辑偶。只摆出条件，具体意图、目标、段数一律由敌人自己计算。
import { DEFAULT_MAX_ENEMIES, createBattleState } from '../core/state/battleState.js';
import { getEnemyDefinition } from '../core/enemies/registry.js';
import Player from '../core/state/player.js';

export function intentSamples(defId) {
  const def = getEnemyDefinition(defId);
  if (!def?.getIntention) return [];
  const seen = new Set(), out = [];
  function read(i, props = {}, setup, player) {
    const u = Object.assign(def.createUnit(), { actionIndex: i, lastSummonTurn: 1, _beat: i }, props);
    const bs = createBattleState({ enemies: [u] });
    bs.turn.count = 1;
    bs.config = { maxEnemies: DEFAULT_MAX_ENEMIES };
    const paired = id => {
      const other = getEnemyDefinition(id).createUnit();
      bs.enemies.push(other);
      return other;
    };
    setup?.(u, bs, paired);
    const it = def.getIntention(u, bs, player);
    if (!it) return;
    const kinds = it.kinds ?? ['unknown'];
    const key = [kinds.join('+'), it.note, it.fx, it.hits, it.damage, it.followUp, it.shield].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      i, kinds, note: it.note ?? '', fx: it.fx ?? null, hits: it.hits ?? 1,
      targets: (it.targets ?? []).map(id => bs.enemies.findIndex(e => e.uniqueID === id)),
    });
  }
  if (defId === 'divineShell' || defId === 'masterEcho') {
    for (let phase = 1; phase <= 3; phase++) {
      const steps = defId === 'divineShell' ? [4, 7, 5][phase - 1] : 4;
      for (let i = 0; i < steps; i++) read(i, { _phase: phase, _beat: i, examIndex: phase - 1 });
    }
    if (defId === 'divineShell') {
      read(6, { _phase: 2, _pressure: 100 });
      read(3, { _phase: 2, effects: [{ effectId: 'scatterJam', stacks: 4 }] });
    }
    return out;
  }
  for (let i = 0; i < 10; i++) read(i);
  if (['pyro', 'kardas', 'mefm1', 'pangolinKing', 'candleWarden', 'bishopMarchand', 'intactDrone'].includes(defId)) {
    read(1, { hp: 1 });
    for (let i = 0; i < 5; i++) read(i + 1, { _phase2: true, _phaseBeat: i, _redBeat: i });
    if (defId === 'pangolinKing') for (let i = 0; i < 3; i++) read(i + 1, { _beat: i, shield: 30 });
    if (defId === 'candleWarden') {
      for (let i = 0; i < 3; i++) {
        read(i, { _bellCount: 3 });
        read(i, { _bellCount: 3 }, (_, bs) => { bs.zones.hand.length = 5; });
      }
    }
    if (defId === 'intactDrone') {
      read(1, { _phase2Pending: true });
      read(1, { _detonated: true });
      read(1, { _phase2: true, _redBeat: 0, _pressure: 100 });
    }
  } else if (defId === 'greenhouseQueen') {
    for (const _soloRage of [true, false]) read(2, { _soloRage }, (_, bs, pair) => {
      pair('butterflyLarva');
      pair('butterflyLarva');
    });
  } else if (defId === 'essenceEater') {
    read(0, { hp: 120 });
    read(0, { hp: 70 });
    for (const _phase of [2, 3]) for (let i = 0; i < 3; i++) read(i, { _phase });
    read(0, { _phase: 2 }, null, { effects: [] });
  } else if (defId === 'oracleYes' || defId === 'oracleNo') {
    for (const played of [0, 3]) read(0, {}, (_, bs, pair) => {
      pair(defId === 'oracleYes' ? 'oracleNo' : 'oracleYes');
      bs.history.turn.played = played;
    });
  } else if (defId === 'wireGuard') {
    read(1, {}, (u, bs) => {
      bs.scratch['wireGuard:' + u.uniqueID] = 4;
      bs.scratch['wireGuard:' + u.uniqueID + ':turn'] = bs.turn.count;
    });
  } else if (['lateBugler', 'pageBinder', 'tabletMender', 'starReader'].includes(defId)) {
    read(0, {}, (_, bs, pair) => { pair('soldier').hp = 11; });
  } else if (['meridianEye', 'understudy', 'lampClerk', 'wellBell', 'echoShade'].includes(defId)) {
    read(0, {}, (_, bs) => {
      const n = ['meridianEye', 'understudy'].includes(defId) ? 2 : 3;
      bs.history.turn.played = n;
      bs.history.turn.playedCards = Array(n).fill('punchC');
    });
  } else if (defId === 'ledgerImp') {
    const player = new Player();
    read(0, {}, (_, bs) => { bs.zones.hand.length = player.maxHandSize; }, player);
  } else if (defId === 'nightPress') {
    read(1, {}, (u, bs) => { bs.scratch['nightPress:' + u.uniqueID] = 5; });
  }
  return out;
}
