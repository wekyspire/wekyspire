import { registerEvent } from '../../events/registry.js';
import { damagePlayer, gainMoney, grantManaBonus, hasFlag, setFlag } from '../../run/runEffects.js';

registerEvent({
  id: 'lastBoat', name: '末班渡船', art: 'lastBoat', fixed: true,
  pages: run => [
    { speaker: '旁白', text: '一条小船拴在半空。船底蹭着云，吱呀，吱呀。船上坐着一排空瓶子。' },
    { speaker: '摆渡人', text: hasFlag(run, 'cloudLetter')
      ? '云背面？你把手从船帮伸下去，穿过雨，再翻个手心。记得替他捎一瓶。'
      : '船只开到栏杆那头。按里程不够收钱，按年头你坐不起。' },
  ],
  prompt: '火塘和小船都还有一个空位。',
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
    return { pages: [{ speaker: '旁白', text: '指节冻得通红。你把瓶子翻过来，一阵小雨落在瓶塞上。再翻回来，瓶底亮得晃眼。' }] };
  },
});
