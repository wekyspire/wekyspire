// 事件：休息事件（固定事件——kind 表 restEvent 层专用，永不进随机池）。
// 必然包含「休息」选项（TOWER.md）：选择则本层变成休息房 campRest——只有篝火，
// 训练桩已移走、不能训练；另一选项领取一份其它补给（金币）。
import { registerEvent } from '../../events/registry.js';
import { gainMoney } from '../../run/runEffects.js';

const SUPPLY_GOLD = 30; // 放弃篝火休整的补偿（与购物事件绕行同价）

registerEvent({
  id: 'restEvent',
  name: '避风的营地',
  art: 'restEvent',
  fixed: true,
  pages: [
    { speaker: '旁白', text: '楼梯拐角有一处用石块圈起的火塘，灰烬还是温的。' },
    { speaker: '旁白', text: '旁边的木箱上放着几张毛毯，还有一小袋没人带走的零钱。' },
  ],
  choices: () => [
    { id: 'rest', label: '在火塘边休息', hint: '进入休息房，篝火休整（不能训练）' },
    { id: 'supply', label: '拿了零钱就走', hint: `获得 ${SUPPLY_GOLD} 金币` },
  ],
  resolve(run, choiceId, ctx) {
    if (choiceId === 'rest') {
      return {
        pages: [{ speaker: '旁白', text: '（你添了几根柴，火光慢慢亮起来。）' }],
        outcome: { room: 'campRest' },
      };
    }
    gainMoney(ctx, SUPPLY_GOLD, { source: '避风的营地 · 零钱' });
    return { pages: [{ speaker: '旁白', text: `（袋子里正好 ${SUPPLY_GOLD} 枚金币。你继续向上。）` }] };
  },
});
