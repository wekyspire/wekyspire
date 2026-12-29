// 事件：购物事件（固定事件——kind 表 market 层专用，永不进随机池）。
// 本层分岔（TOWER.md）：选择本层变成商店（outcome 换房，三机同房），或绕行领取金币。
import { registerEvent } from '../../events/registry.js';
import { gainMoney } from '../../run/runEffects.js';

const DETOUR_GOLD = 30; // 绕行补偿（放弃商店机会的定价，调平衡只动这里）

registerEvent({
  id: 'market',
  name: '集市岔口',
  art: 'market',
  fixed: true,
  pages: [
    { speaker: '旁白', text: '一枚金币滚下楼梯，撞在你靴尖上。顺着台阶往上看，店门底下还卡着一把。' },
  ],
  choices: () => [
    { id: 'shop', label: '进店看看', hint: '进入商店，可购物、拉杆、存取金币' },
    { id: 'gold', label: '捡了零钱就走', hint: `获得 ${DETOUR_GOLD} 金币` },
  ],
  resolve(run, choiceId, ctx) {
    if (choiceId === 'shop') {
      return {
        pages: [{ speaker: '旁白', text: '你用肩膀顶开门。几枚金币在地上打着转，滚进了柜子底下。' }],
        outcome: { room: 'shop' },
      };
    }
    gainMoney(ctx, DETOUR_GOLD, { source: '集市岔口 · 零钱' });
    return { pages: [{ speaker: '旁白', text: `最后一枚嵌进了木缝。你拿剑尖剔了半天，凑齐 ${DETOUR_GOLD} 枚。` }] };
  },
});
