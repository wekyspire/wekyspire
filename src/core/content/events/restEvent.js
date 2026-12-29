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
    { speaker: '旁白', text: '木箱上铺着半条毯子。你一掀毯角，几枚金币掉进了火灰里。' },
  ],
  prompt: '拨开灰，底下还有几块红炭。',
  choices: () => [
    { id: 'rest', label: '给火塘添柴', hint: '进入篝火房，只能休整' },
    { id: 'supply', label: '拿了零钱就走', hint: `获得 ${SUPPLY_GOLD} 金币` },
  ],
  resolve(run, choiceId, ctx) {
    if (choiceId === 'rest') {
      return {
        pages: [{ speaker: '旁白', text: '你把毯子搭在火边。靠近火的那一头开始往下滴水。' }],
        outcome: { room: 'campRest' },
      };
    }
    gainMoney(ctx, SUPPLY_GOLD, { source: '避风的营地 · 零钱' });
    return { pages: [{ speaker: '旁白', text: `你从灰里摸出 ${SUPPLY_GOLD} 枚金币。有几枚还烫手。` }] };
  },
});
