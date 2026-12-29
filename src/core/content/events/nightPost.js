import { registerEvent } from '../../events/registry.js';
import { gainMoney, hasFlag, setFlag } from '../../run/runEffects.js';

const found = run => hasFlag(run, 'keptMitten');

registerEvent({
  id: 'nightPost', name: '夜班邮局', art: 'nightPost', fixed: true,
  pages: run => [
    { speaker: '旁白', text: '宫门口的铁卫把信投进邮筒。信从筒底掉了出来，他伸手接住。' },
    { speaker: '铁卫', text: '底板锈穿了。上回没接住，得重写。您往上走吗？' },
    { speaker: '信封上', text: '寄给站在云上面的人。\n请问，云的背面也下雨吗？' },
    ...(found(run) ? [{ speaker: '铁卫', text: '这手套您在哪儿捡的？瞧，拇指上这块蓝布，还是从我袖子里剪的。' }] : []),
  ],
  prompt: '铁卫把信裹进油纸里，腾出一只手指了指身后的小店。',
  choices: run => [
    { id: 'carry', label: '替他捎一程', hint: found(run) ? '归还手套，获得 30 金币，带上信' : '收下 12 金币邮资，带上信' },
    { id: 'shop', label: '进店避雨', hint: '进入商店' },
    { id: 'gold', label: '留下来替一班岗', hint: '获得 30 金币' },
  ],
  resolve(run, choice, ctx) {
    if (choice === 'shop') return { pages: [], outcome: { room: 'shop' } };
    if (choice === 'gold') {
      gainMoney(ctx, 30, { source: '替班' });
      return { pages: [{ speaker: '旁白', text: '交班时你才明白他为什么总踮着脚。岗亭里那摊水，刚过靴口。' }] };
    }
    setFlag(ctx, 'cloudLetter');
    gainMoney(ctx, found(run) ? 30 : 12, { source: '邮资' });
    return { pages: [
      ...(found(run) ? [{ speaker: '旁白', text: '他戴好左手套，用牙把袖口拽紧。' }] : []),
      { speaker: '铁卫', text: '要是有人肯回，叫他往下扔。我就在这儿接。' },
    ] };
  },
});
