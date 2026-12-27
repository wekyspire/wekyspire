import { registerEvent } from '../../events/registry.js';
import { gainMoney, hasFlag, setFlag } from '../../run/runEffects.js';

const found = run => hasFlag(run, 'keptMitten');

registerEvent({
  id: 'nightPost', name: '夜班邮局', art: 'nightPost', fixed: true,
  pages: run => [
    { speaker: '旁白', text: '铁卫把一封信塞进邮筒。雨水顺着盔沿哗啦啦地往下淌。他等了一会儿，又把信抽了出来。' },
    { speaker: '铁卫', text: '我过不了这层的门。邮差也过不了。您猜这邮筒是干吗用的？' },
    { speaker: '信封上', text: '寄给站在云上面的人。\n请问，云的背面也下雨吗？' },
    ...(found(run) ? [{ speaker: '铁卫', text: '咦！您的左手套跟我右手这只是一对。谁扔得这么远？' }] : []),
  ],
  prompt: '门边的小店亮着灯。铁卫正把信往油纸里裹。',
  choices: run => [
    { id: 'carry', label: '替他捎一程', hint: found(run) ? '归还手套，获得 30 金币，带上信' : '收下 12 金币邮资，带上信' },
    { id: 'shop', label: '借屋檐躲雨', hint: '进入商店' },
    { id: 'gold', label: '留下来替一班岗', hint: '获得 30 金币' },
  ],
  resolve(run, choice, ctx) {
    if (choice === 'shop') return { pages: [], outcome: { room: 'shop' } };
    if (choice === 'gold') {
      gainMoney(ctx, 30, { source: '替班' });
      return { pages: [{ speaker: '旁白', text: '雨灌满了你的第一只靴子。他回来时，另一只也满了。' }] };
    }
    setFlag(ctx, 'cloudLetter');
    gainMoney(ctx, found(run) ? 30 : 12, { source: '邮资' });
    return { pages: [{ speaker: '铁卫', text: '回信往窗外一扔就行。我站在雨底下，多少能接着点。' }] };
  },
});
