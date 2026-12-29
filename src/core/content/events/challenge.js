// 事件：挑战事件（固定事件——kind 表 challenge 层专用，永不进随机池）。
// 三选一（TOWER.md）：挑战精英 / 遭遇普通敌人 / 走安全小路（无事发生）。
// 战斗选项走 resolve 的 outcome 出口：completeRoom 在过场播完后切 battle，
// 遭遇由 generateSideBattle 生成（不写 once 模板历史；精英位钳到本章精英池下沿）。
import { registerEvent } from '../../events/registry.js';
import { generateSideBattle } from '../../run/floorEnemyGenerator.js';

registerEvent({
  id: 'challenge',
  name: '挑战',
  art: 'challenge',
  fixed: true,
  pages: [
    { speaker: '旁白', text: '路牌上刻了三条路。正门那条被人拿剑划掉了。旁边又挤着一行小字。' },
    { speaker: '路牌', text: '“换岗时走侧门。要是赶不上，贴着外墙绕。”' },
  ],
  choices: () => [
    { id: 'elite', label: '走正门', hint: '一场精英战斗，战后奖励更好' },
    { id: 'fight', label: '从侧门溜进去', hint: '一场普通战斗' },
    { id: 'safe', label: '沿外墙绕过去', hint: '跳过战斗' },
  ],
  resolve(run, choiceId) {
    if (choiceId === 'elite') {
      return {
        pages: [{ speaker: '旁白', text: '你刚推开半扇门，一记重击便把门板砸回了门框里。' }],
        outcome: { battle: generateSideBattle(run, { elite: true }) },
      };
    }
    if (choiceId === 'fight') {
      return {
        pages: [{ speaker: '旁白', text: '门轴吱地响了一声。门里的脚步声停了。' }],
        outcome: { battle: generateSideBattle(run, {}) },
      };
    }
    return { pages: [{ speaker: '旁白', text: '走到路的另一头，你才看见换岗的时刻表。' }] };
  },
});
