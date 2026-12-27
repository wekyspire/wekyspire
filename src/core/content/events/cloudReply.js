import { registerEvent } from '../../events/registry.js';
import { gainRelic, grantManaBonus, gainMoney, hasFlag, setFlag } from '../../run/runEffects.js';
import { relicPool } from '../../relics/draft.js';

registerEvent({
  id: 'cloudReply', name: '云的背面', art: 'cloudReply', fixed: true,
  pages: run => [
    { speaker: '旁白', text: '整排书架只摆着一本书。翻到“云”，纸上写着“气象的一种。详见气象。”' },
    { speaker: '气象', text: '详见云。' },
    ...(hasFlag(run, 'cloudLetter') ? [{ speaker: '旁白', text: '纸页的背面，刚好放得下铁卫那张皱巴巴的信纸。' }] : []),
  ],
  prompt: '窗户开着。你能听见下头淅淅沥沥的雨声。',
  choices(run) {
    const choices = [];
    const available = relicPool(run, { sources: ['event'] });
    if (hasFlag(run, 'cloudLetter') && available.some(r => r.id === 'rainStamp')) {
      choices.push({ id: 'letter', label: '“我这儿晴。你那儿呢？”', hint: '寄回信，获回邮信封。每场战斗第 2 回合多抽 2 张牌，行动力 +1' });
    }
    if (hasFlag(run, 'cloudSample') && available.some(r => r.id === 'cloudBottle')) {
      choices.push({ id: 'sample', label: '把瓶子放在窗外晒一晒', hint: '获一瓶晴天。回合末留两张未咏唱的手牌，下回合多 4 护盾' });
    }
    return [...choices,
      { id: 'write', label: '在“云”旁写上“摸着很凉”', hint: '下场战斗初始魏启 +2' },
      { id: 'fee', label: '先把两条都划掉', hint: '领 35 金币校对费' }];
  },
  resolve(run, choice, ctx) {
    const hasLetter = hasFlag(run, 'cloudLetter');
    setFlag(ctx, 'weatherEntry', choice);
    const source = '云的背面';
    let text;
    if (choice === 'letter') {
      gainRelic(ctx, 'rainStamp', { source });
      text = '纸飞机落进云底。过了一会儿，雨声里传来铁手套拍在一块儿的声音。';
    } else if (choice === 'sample') {
      gainRelic(ctx, 'cloudBottle', { source });
      text = hasLetter ? '你把瓶口对准信纸，照出一小块蓝天，趁它还没干，连忙把信投下去。'
        : '瓶里攒住了一小块蓝天。往哪儿揣，哪儿就暖和。';
    } else if (choice === 'write') {
      grantManaBonus(ctx, 2, { source });
      text = '笔尖抬起来，又落下去。你在下面补了一句，“最好戴手套。”';
    } else {
      gainMoney(ctx, 35, { source });
      text = '钱从书脊里滚了出来。好像有谁盼这两行消失很久了。';
    }
    // 原信才有收件人。独自带瓶子上来，只得到瓶中晴天。
    const sent = hasLetter && (choice === 'letter' || choice === 'sample');
    return {
      pages: [{ speaker: '旁白', text }],
      outcome: { event: 'myth', ...(sent ? { replyFlight: choice } : {}) },
    };
  },
});
