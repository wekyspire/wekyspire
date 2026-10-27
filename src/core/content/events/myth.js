// 事件：神话事件（占位——kind 表 myth 层专用，永不进随机池）。
// 正式内容（丰厚奖励、S 卡升级事件）后续大更新落地；当前按用户定案以
// 无事发生的 no-op 过场填充，保证楼层走通。
import { registerEvent } from '../../events/registry.js';

registerEvent({
  id: 'myth',
  name: '寂静的神龛',
  art: 'myth',
  fixed: true,
  pages: [
    { speaker: '旁白', text: '一间空旷的大厅，正中是一座蒙尘的神龛。' },
    { speaker: '旁白', text: '你在龛前站了片刻。什么也没有发生。' },
  ],
  choices: () => [
    { id: 'leave', label: '离开', hint: '' },
  ],
  resolve() {
    return { pages: [{ speaker: '旁白', text: '（尘埃在光柱里缓缓落定。你继续向上。）' }] };
  },
});
