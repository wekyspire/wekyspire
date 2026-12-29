import { registerEvent } from '../../events/registry.js';
import { hasFlag, grantManaBonus, healPlayer } from '../../run/runEffects.js';
import { shrineChoices, takeOffering } from './myth.js';

function reply(run) {
  const entry = run.eventFlags?.weatherEntry;
  if (hasFlag(run, 'cloudLetter')) {
    if (entry === 'letter') return '铁卫来信。\n“下着呢。您的信我贴岗亭里了。换岗的人都要摸摸那个‘晴’字，快给蹭掉了。”';
    if (entry === 'sample') return '铁卫来信。\n“纸是湿透了，您晒的那块蓝还在。我把它剪下来，夹在值班簿里了。”';
  }
  if (entry === 'write') return '有人在“摸着很凉”旁边加了一行小字。\n“试过了。是很凉。”';
  if (entry === 'fee') return '书上添了一个新词条。\n“校对员。详见本页空白处。”';
  return '镜头里有一盏还亮着的灯。你顺着铜管看过去，这架望远镜一直朝着塔下。';
}

registerEvent({
  id: 'lastFolio', name: '倒着装的望远镜', art: 'lastFolio', fixed: true,
  pages: run => [{ speaker: '旁白', text: reply(run) }],
  prompt: '镜座下压着最后一截断剑。',
  choices: shrineChoices,
  resolve(run, choice, ctx) {
    const out = takeOffering(run, choice, ctx);
    if (hasFlag(run, 'cloudLetter') && ['letter', 'sample'].includes(run.eventFlags?.weatherEntry)) {
      grantManaBonus(ctx, 1, { source: '铁卫的回信' });
      healPlayer(ctx, 10, { source: '铁卫的回信' });
      out.pages.push({ speaker: '附言', text: '“糖在信封角上，拆的时候留神。”\n两块糖还热着。恢复至多 10 生命，下一战初始魏启 +1。' });
    }
    return out;
  },
});
