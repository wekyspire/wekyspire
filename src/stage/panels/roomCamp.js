// 营地 & 训练场的两半面板：点篝火开营地半场，点训练桩开训练半场。
// 训练节拍 = 开始（升阶，达标当场进阶）→ 可选段（4 选 1 抓一张 → 抓了欠一次升级）→ 篝火解锁。

import { CAMP_PLACEHOLDER } from '../../core/run/rooms/camp.js';

/** 营地动作瓦片（休整/找回瑞米）。 */
function pushCampGroup(w, c) {
  const tiles = [];
  if (c.options.includes('recoverRemi')) {
    tiles.push({ id: 'recoverRemi', name: '🐾 找回瑞米', desc: '瑞米回到身边', action: { action: 'campChoose', option: 'recoverRemi' } });
  }
  if (c.options.includes('rest')) {
    // ⚠ 瓦片副标题是**单行不换行**（bakeButtonFace 的 sublabel，画在瓦片画布上）：
    // 超出瓦片宽度会被**画布裁掉**（症状：两头的字没了只剩中间）。故 desc 压到 ~6 个汉字
    tiles.push({ id: 'rest', name: '🔥 休整', desc: `恢复${Math.round(CAMP_PLACEHOLDER.restHealRatio * 100)}%生命值`, action: { action: 'campChoose', option: 'rest' } });
  }
  if (tiles.length) w.push({ kind: 'tiles', idPrefix: 'camp', tileHeight: 96, gapY: 14, items: tiles });
}

/**
 * 训练部分（营地&训练场合并房的训练半场）：
 * 开始训练（必做）→ 抓牌四选一（可选，抓了欠升级尾款）→ 尾款（升 2 张 C→B / 升 1 张 B→A）。
 * 抓牌与升级全部走全屏 overlay（自动唤起），面板只剩入口与状态——
 * 「挑选/升级」类按钮只保留**重入保险**（overlay 被返回/异常关掉时再开一次），正常流程
 * 玩家一个也不用点。
 */
function trainingWidgets(w, snap) {
  const t = snap.training ?? {};
  if (!t.started) {
    w.push({ kind: 'button', id: 'train:begin', width: 260, size: 'main', label: '开始训练', action: { action: 'trainingBegin' } });
  } else if (t.pendingUpgrade) {
    // 尾款未清：正常流程在抓牌落地那拍自动弹「模式二选一 → 全屏选卡」；这里只留重入
    w.push({ kind: 'sub', align: 'center', tint: '#e8c85a', text: '选择需要升级的卡牌' });
    w.push({ kind: 'button', id: 'train:resume', width: 260, size: 'main', label: '继续修行…', action: { action: 'trainingUpgradeResume' } });
  } else if (t.choices?.length) {
    // 抓牌候选已掷出（正常自动开全屏四选一）：重开入口兜底
    w.push({ kind: 'button', id: 'train:pickDraw', width: 260, size: 'main', label: '选择一张新卡牌…', action: { action: 'trainingDrawPick' } });
  } else if (!t.optionalDone) {
    // 可选段入口：按钮只写动作，代价与收益走下方说明小字（两层结构）
    w.push({ kind: 'button', id: 'train:roll', width: 260, size: 'main', label: '继续训练', action: { action: 'trainingDrawRoll' } });
    w.push({ kind: 'sub', align: 'center', tint: '#77809a', text: '获得一张新卡牌，并升级现有卡牌' });
  } else {
    w.push({ kind: 'sub', align: 'center', tint: '#6f7a92', text: '训练完成' });
  }
}

/** 营地部分（休整 / 找回瑞米）。 */
function campWidgets(w, snap) {
  const c = snap.camp ?? { options: [] };
  if (c.locked) {
    w.push({ kind: 'sub', align: 'center', tint: '#6f7a92', text: '训练之后，再来火边歇息吧！' });
    return;
  }
  if (!c.used) pushCampGroup(w, c);
}

/**
 * **场景式房间：点篝火开的面板**——只有营地部分。
 * 与训练桩的面板（buildTrainingPartPanel）**必须区分开**：两件交互物各管半边，
 * 点哪件处理哪半边（两件都开合并面板会让交互物形同虚设，点哪件都没区别）。
 */
export function buildCampPartPanel(snap) {
  const w = [];
  campWidgets(w, snap);
  return w;
}

/** **场景式房间：点训练桩开的面板**——只有训练部分。 */
export function buildTrainingPartPanel(snap) {
  const w = [];
  trainingWidgets(w, snap);
  return w;
}
