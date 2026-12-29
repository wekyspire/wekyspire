// 塔楼和南孚宫共用陈列页。每个输入种子只建一次楼层表，正式游戏仍然只读本局的遭遇。
import '../core/content/index.js';
import { getEnemyDefinition } from '../core/enemies/registry.js';
import { buildRoomTable, roomOf, deriveBattleSeed } from '../core/run/runFlow.js';
import { isBattleKind, chapterOf, chapterStart } from '../core/run/towerLayout.js';
import { generateEncounter, generateSideBattle } from '../core/run/floorEnemyGenerator.js';
import { battleRoomOverride } from '../shell/battleRoom.js';
import { roomFraming, screenBox } from '../stage/scenes/rooms/roomFraming.js';

const names = {
  post: '夜班分信局', seal: '签押文房', conductor: '引雷工坊', dial: '校时厅',
  banquet: '宴厅', audience: '候见厅', oath: '授剑厅', belfry: '烛钟厅', chalice: '圣餐席', verdict: '裁决厅',
  hoist: '军械间 · 绞盘', loft: '军械间 · 木廊', arcade: '回廊 · 联拱',
  choir: '回廊 · 高拱', pens: '兽栏 · 断栅', rafters: '兽栏 · 倒梁', portcullis: '看守者之闸',
};
const tower = ['pyro', 'kardas', 'mefm1', 'pangolinKing', 'corruptSource'];
const palace = ['knightCommander', 'candleWarden', 'bishopMarchand', 'oracleYes'];
const labels = { battle: '普通', elite: '精英', boss: '首领', challenge: '挑战' };
const previewable = kind => isBattleKind(kind) || kind === 'challenge';

export function createBattleRoomPreview(params, updateUrl) {
  const controls = document.getElementById('battle-controls');
  const floors = document.getElementById('floor-select');
  const enemy = document.getElementById('enemy-select');
  const challenge = document.getElementById('challenge-select');
  challenge.value = params.get('challenge') === 'elite' ? 'elite' : 'fight';
  const ally = document.getElementById('ally-toggle');
  const guide = document.getElementById('guide-toggle');
  const layer = document.getElementById('room-guide');
  const gate = document.getElementById('gate');
  let chapter = null;
  function resetBosses(index) {
    const chosen = chapter == null ? params.get('enemy') : '';
    const bosses = index ? palace : tower;
    enemy.replaceChildren(new Option('按种子', ''));
    for (const id of bosses) {
      enemy.add(new Option(id === 'oracleYes' ? '确认使 · 是与否' : getEnemyDefinition(id).name, id));
    }
    enemy.value = bosses.includes(chosen) ? chosen : '';
  }
  ally.checked = params.get('ally') === '1';
  guide.checked = params.get('guide') === '1';
  let route = null, preview = null, phase = 0;

  function prepare(recipe, text, floor) {
    const index = recipe === 'palace' ? 1 : 0;
    const active = index === 1 || recipe === 'fortress' || recipe === 'boss';
    controls.hidden = !active;
    layer.hidden = true;
    phase = 0;
    gate.textContent = index ? '亮相' : '落闸';
    if (!active) return { recipe, seed: text };
    const numeric = /^-?\d+$/.test(text) && Number.isSafeInteger(Number(text));
    const seed = numeric ? Number(text) : 0;
    const newSeed = route?.seed !== seed;
    if (newSeed) route = { seed, roomTable: buildRoomTable(seed) };
    if (index !== chapter || newSeed) {
      if (index !== chapter) resetBosses(index);
      chapter = index;
      floors.replaceChildren();
      for (let f = chapterStart(index); chapterOf(f) === index; f++) {
        const kind = roomOf(route, f);
        if (previewable(kind)) floors.add(new Option(f + ' 层 · ' + labels[kind], f));
      }
    }
    const requested = roomOf(route, floor);
    const boss = index === 1 ? chapterOf(floor) === index && requested === 'boss' : recipe === 'boss';
    if (chapterOf(floor) !== index || !previewable(requested) || (requested === 'boss') !== boss) {
      floor = Number([...floors.options].find(o => (roomOf(route, o.value) === 'boss') === boss).value);
    }
    floors.value = String(floor);
    enemy.hidden = gate.hidden = !boss;
    const side = roomOf(route, floor) === 'challenge';
    challenge.hidden = !side || !numeric;
    // 文字种子沿用独立拼房入口，数字种子沿用旅途的遭遇。挑战按玩家可选的分支生成。
    let encounter = [];
    if (boss && enemy.value) encounter = enemy.value === 'oracleYes'
      ? [{ defId: 'oracleYes' }, { defId: 'oracleNo' }] : [{ defId: enemy.value }];
    else if (numeric) {
      const run = { ...route, floor };
      encounter = side ? generateSideBattle(run, { elite: challenge.value === 'elite' }) : generateEncounter(run);
    }
    return {
      recipe, seed: numeric ? deriveBattleSeed(seed, floor) + ':room:' + floor : text,
      override: battleRoomOverride(floor, numeric ? seed : text, encounter, ally.checked ? [{}] : []),
    };
  }

  function outline(box, className, label) {
    const o = document.createElement('div');
    o.className = 'guide-box ' + className;
    Object.assign(o.style, {
      left: box.l * 100 + '%', top: box.t * 100 + '%',
      width: (box.r - box.l) * 100 + '%', height: (box.b - box.t) * 100 + '%',
    });
    o.textContent = label;
    layer.appendChild(o);
  }

  function overlay(recipe) {
    layer.replaceChildren();
    layer.hidden = !guide.checked || !recipe.layout;
    if (layer.hidden) return;
    const { bounds, units, controls } = roomFraming(recipe.encounter, !!(recipe.fortress ?? recipe.palace).apron, recipe.allyCount);
    outline(bounds, 'view', '');
    for (const ui of controls) outline(ui, 'ui', '');
    for (const unit of units) outline(unit, '', '');
    const { exhibit, fires = [], station, focus, guaranteed = [] } = recipe.layout;
    if (focus) outline(screenBox(focus), 'item', '主件');
    exhibit?.pieces.forEach((p, i) => outline(screenBox(p), 'item', ['主件', '伴件', '台前'][i]));
    for (const p of [...station, ...fires]) outline(screenBox(p), 'item', p.id === 'brazierFire' ? '火盆' : '');
    for (const p of guaranteed) if (!p.onWall) outline(screenBox(p), 'item', '');
  }

  function show(room) {
    preview = room;
    const r = room.recipe, hall = r.fortress ?? r.palace, exhibit = r.layout?.exhibit;
    const group = r.encounter?.map(e => getEnemyDefinition(e.defId).name).join('、');
    const parts = hall ? [names[hall.structure], group || '独立房间'] : [r.id];
    const visible = exhibit?.visible ?? r.layout?.visible;
    if (visible != null) parts.push('主件预计可见 ' + Math.round(visible * 100) + '%');
    document.getElementById('room-title').textContent = parts.join('  ·  ');
    overlay(r);
  }

  function bind({ rebuild, reset }) {
    floors.addEventListener('change', () => {
      const floor = Number(floors.value);
      rebuild(chapter ? 'palace' : roomOf(route, floor) === 'boss' ? 'boss' : 'fortress', floor);
    });
    for (const control of [enemy, challenge, ally]) control.addEventListener('change', () => rebuild());
    guide.addEventListener('change', reset);
    document.getElementById('impact').addEventListener('click', () => {
      preview?.interior?.interactions.guardBreak.respond(null, { at: { x: -9, z: -14 } });
    });
    gate.addEventListener('click', () => {
      if (phase === 2) return rebuild();
      const event = phase === 0 ? 'bossReveal' : 'phaseChange';
      const { fortress, palace } = preview.recipe;
      const { interactions, works } = preview.interior;
      if (palace && phase === 1) {
        const troop = preview.recipe.encounter.map(e => ({ ...e, hp: 1, intention: { fx: e.defId === 'candleWarden' ? 'toll' : 'yes' } }));
        if (palace.structure === 'oath') troop.push({ defId: 'courtSquire', hp: 1 }, { defId: 'courtSquire', hp: 1 });
        works.sync(troop);
      }
      interactions[event].respond(null, { id: (fortress ?? palace).guardian, at: { x: 23, z: -27 } });
      phase++;
      gate.textContent = phase === 1 ? (palace ? '应招' : '转段') : '复位';
    });
  }
  function sync(url) {
    for (const [key, value] of Object.entries({
      floor: floors.value, enemy: !enemy.hidden && enemy.value, challenge: !challenge.hidden && challenge.value,
      ally: ally.checked && '1', guide: guide.checked && '1',
    })) {
      if (controls.hidden || !value) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
  }
  return {
    prepare, show, bind, sync, floor: () => Number(floors.value),
    release() { preview = null; },
    orbit() {
      if (!guide.checked) return;
      layer.hidden = true;
      guide.checked = false;
      updateUrl();
    },
  };
}
