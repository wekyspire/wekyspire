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
    { speaker: '旁白', text: '头顶传来叮当的铃铛声——再上一层，是一间灯火通明的商店。' },
    { speaker: '旁白', text: '楼梯边的角落里，散落着前人掉落的零钱。' },
  ],
  choices: () => [
    { id: 'shop', label: '上楼逛逛', hint: '本层变成商店（售货机、老虎机与银行机）' },
    { id: 'gold', label: '捡了零钱就走', hint: `获得 ${DETOUR_GOLD} 金币` },
  ],
  resolve(run, choiceId, ctx) {
    if (choiceId === 'shop') {
      return {
        pages: [{ speaker: '旁白', text: '（你推开店门。暖光、货架，和三台嗡嗡作响的机器。）' }],
        outcome: { room: 'shop' },
      };
    }
    gainMoney(ctx, DETOUR_GOLD, { source: '集市岔口 · 零钱' });
    return { pages: [{ speaker: '旁白', text: `（零钱不少，凑起来正好 ${DETOUR_GOLD} 枚金币。铃声在身后远去。）` }] };
  },
});
