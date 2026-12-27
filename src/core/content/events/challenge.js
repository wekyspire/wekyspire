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
    { speaker: '旁白', text: '前方的岔口立着一座石碑：近路穿过强敌的领地，绕路要多走很久。' },
    { speaker: '旁白', text: '石碑背面刻着潦草的字迹——有人从这里活着回来了，也有人没有。' },
  ],
  choices: () => [
    { id: 'elite', label: '挑战精英', hint: '一场精英战斗，战后奖励更好' },
    { id: 'fight', label: '遭遇敌人', hint: '一场普通战斗' },
    { id: 'safe', label: '走安全小路', hint: '绕开麻烦，无事发生' },
  ],
  resolve(run, choiceId) {
    if (choiceId === 'elite') {
      return {
        pages: [{ speaker: '旁白', text: '（你踏上近路。领地的主人从阴影里直起身来。）' }],
        outcome: { battle: generateSideBattle(run, { elite: true }) },
      };
    }
    if (choiceId === 'fight') {
      return {
        pages: [{ speaker: '旁白', text: '（你踏上近路。几双眼睛在暗处亮了起来。）' }],
        outcome: { battle: generateSideBattle(run, {}) },
      };
    }
    return { pages: [{ speaker: '旁白', text: '（小路安静得只听见风声。你绕过了所有的麻烦。）' }] };
  },
});
