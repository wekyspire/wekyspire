import { registerEvent } from '../../events/registry.js';
import { hasFlag, grantManaBonus, healPlayer } from '../../run/runEffects.js';
import { shrineChoices, takeOffering } from './myth.js';

function reply(run) {
  const entry = run.eventFlags?.weatherEntry;
  if (hasFlag(run, 'cloudLetter')) {
    if (entry === 'letter') return '铁卫来信。\n“还下着呢。今天我们换了班，大家都到屋檐底下看了一会儿晴天这两个字。”';
    if (entry === 'sample') return '铁卫来信。\n“蓝色那一块已经晾干了。装在我头盔里。一下雨，我就能听见晴天。”';
  }
  if (entry === 'write') return '有人在“摸着很凉”旁边加了一行小字。\n“试过了。是很凉。”';
  if (entry === 'fee') return '书上添了一个新词条。\n“校对员。将两处错误变成两处空白的人。”';
  return '镜头里有一盏还亮着的灯。你顺着铜管看过去，这架望远镜一直朝着塔下。';
}

registerEvent({
  id: 'lastFolio', name: '倒着装的望远镜', art: 'lastFolio', fixed: true,
  pages: run => [{ speaker: '旁白', text: reply(run) }],
  prompt: '镜座下是最后一截断剑。带一件东西去赴考吧。',
  choices: shrineChoices,
  resolve(run, choice, ctx) {
    const out = takeOffering(run, choice, ctx);
    if (hasFlag(run, 'cloudLetter') && ['letter', 'sample'].includes(run.eventFlags?.weatherEntry)) {
      grantManaBonus(ctx, 1, { source: '铁卫的回信' });
      healPlayer(ctx, 10, { source: '铁卫的回信' });
      out.pages.push({ speaker: '附言', text: '“给您也捎了点儿。”\n信封里裹着两块热糖。恢复至多 10 生命，下一战初始魏启 +1。' });
    }
    return out;
  },
});
