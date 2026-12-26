// 房间层面板分发器：按快照的 room 字段组装表头 + 各房型 widget。
// 只服务没有场景的房间（古尔帕斯之店）：有配方的房间（营地训练场 / 商店房）由 RoomStage
// 的机器面板接管，事件房走幕间。具体房型内容在 roomGurpas.js。

import { roomHeader } from './shared.js';
import { gurpasWidgets } from './roomGurpas.js';

export function buildRoomPanel(snap) {
  const w = [];
  roomHeader(w, snap);

  if (snap.room === 'gurpas') {
    gurpasWidgets(w, snap);
    return w;
  }

  if (snap.room === 'event') {
    // 事件房进房即自动播幕间（runController.playEventScene）；没播起来时面板回到塔楼层，
    // 这里给一个手动入口，玩家不会被卡住
    w.push({ kind: 'sub', align: 'center', tint: '#9aa3b8', text: '一间弥漫着迷雾的房间……' });
    w.push({
      kind: 'button', id: 'event:play', width: 260, size: 'sub',
      label: '看看发生了什么', action: { action: 'triggerEvent' },
    });
    return w;
  }

  w.push({ kind: 'sub', align: 'center', tint: '#77809a', text: '（此房间暂无面板）' });
  return w;
}
