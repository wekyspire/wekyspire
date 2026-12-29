import { registerEvent } from '../../events/registry.js';
import { damagePlayer, gainMoney, grantManaBonus, hasFlag, setFlag } from '../../run/runEffects.js';

registerEvent({
  id: 'lastBoat', name: '末班渡船', art: 'lastBoat', fixed: true,
  pages: run => [
    { speaker: '旁白', text: '一条小船拴在栏杆上，船底贴着云。每晃一下，舱里那排空瓶就碰得叮当响。' },
    { speaker: '摆渡人', text: hasFlag(run, 'cloudLetter')
      ? '你替守门的捎信？拿个空瓶去，他老问我云上头什么样。'
      : '劳驾，帮我把绳子绕两圈。别看它现在老实，起了风，两个人都拉不住。' },
  ],
  prompt: '船头够得着云。岸边有人生了火。',
  choices: run => [
    { id: 'rest', label: '在岸上烤火', hint: '进入休息房' },
    { id: 'sound', label: '伏在船帮上捞云', disabled: run.player.hp <= 6,
      hint: '失去 6 生命，下场战斗初始魏启 +2，装一瓶云' },
    { id: 'supply', label: '替船家缠好缆绳', hint: '获得 30 金币' },
  ],
  resolve(run, choice, ctx) {
    if (choice === 'rest') return { pages: [], outcome: { room: 'campRest' } };
    if (choice === 'supply') {
      gainMoney(ctx, 30, { source: '缠缆绳' });
      return { pages: [{ speaker: '摆渡人', text: '你这结打得好。上个客人绑了个活扣，我找了四十年船。' }] };
    }
    damagePlayer(ctx, 6, { source: '捞云' });
    grantManaBonus(ctx, 2, { source: '捞云' });
    setFlag(ctx, 'cloudSample');
    return { pages: [{ speaker: '旁白', text: '你冻得险些没拧上瓶塞。把瓶子倒过来，雨点噼噼啪啪地打在软木塞上。' }] };
  },
});
