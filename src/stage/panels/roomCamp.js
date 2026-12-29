// 一排就近操作。训练记录、抽牌和营地休整仍各自结算。
const note = text => ({ kind: 'sub', align: 'center', text });
const actionRow = (items, width = 224) => ({ kind: 'tiles', items, tileWidth: width, tileHeight: 68 });

export function buildCampPartPanel(snap) {
  const c = snap.camp;
  if (!c || c.used) return [];
  const remi = c.options.includes('recoverRemi');
  const items = [];
  if (c.options.includes('rest')) {
    items.push({ id: 'rest', name: '休整', desc: `生命 +${c.heal}，魏启回满${remi ? '，找回瑞米' : ''}`,
      action: { action: 'campChoose', option: 'rest' } });
  }
  if (remi) items.push({ id: 'recoverRemi', name: '找回瑞米', desc: '只找回瑞米',
    action: { action: 'campChoose', option: 'recoverRemi' } });
  return [{ kind: 'tiles', items, idPrefix: 'camp', tileWidth: remi ? 372 : 306, tileHeight: 98 }];
}

export function buildTrainingPartPanel(snap) {
  const t = snap.training;
  if (!t) return [];
  const w = [];
  const items = [];
  if (!t.started) {
    if (t.untilAscension === 1) w.push(note('本次进阶'));
    items.push({ id: 'begin', name: '开始训练', action: { action: 'trainingBegin' } });
  } else if (t.pendingUpgrade) {
    items.push({ id: 'resume', name: '升级卡牌', action: { action: 'trainingUpgradeResume' } });
  } else if (t.choices?.length) {
    items.push({ id: 'pickDraw', name: '挑选新卡', action: { action: 'trainingDrawPick' } });
  } else if (!t.optionalDone) {
    items.push({ id: 'roll', name: '挑选新卡', action: { action: 'trainingDrawRoll' } });
  }
  if (items.length) w.push({ ...actionRow(items), idPrefix: 'train' });
  return w;
}
