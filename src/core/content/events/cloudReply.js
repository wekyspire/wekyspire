import { registerEvent } from '../../events/registry.js';
import { gainRelic, grantManaBonus, gainMoney, hasFlag, setFlag } from '../../run/runEffects.js';
import { relicPool } from '../../relics/draft.js';

registerEvent({
  id: 'cloudReply', name: '云的背面', art: 'cloudReply', fixed: true,
  pages: run => [
    { speaker: '旁白', text: '整排书架只摆着一本书。翻到“云”，纸上写着“气象的一种。详见气象。”' },
    { speaker: '气象', text: '详见云。' },
    ...(hasFlag(run, 'cloudLetter') ? [{ speaker: '旁白', text: '你展开铁卫的信。雨水晕开了半行字，末尾那个问号还在。' }] : []),
  ],
  prompt: '窗台上晒着一支红铅笔。云底下还在下雨。',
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
      text = '你照着原来的折痕把信折成一架飞机。机头有点歪，你又掰了掰。';
    } else if (choice === 'sample') {
      gainRelic(ctx, 'cloudBottle', { source });
      text = hasLetter ? '你在信纸上晒出一块瓶底那么大的蓝斑，折飞机时特意让它露在外头。'
        : '你把瓶子揣进怀里。隔着胸甲，能摸到一小块晒热的地方。';
    } else if (choice === 'write') {
      grantManaBonus(ctx, 2, { source });
      text = '红铅笔上也结了霜。你添了一句，“最好戴手套。”';
    } else {
      gainMoney(ctx, 35, { source });
      text = '你签了名。合上书，书脊里滚出一摞薄薄的金币。';
    }
    // 原信才有收件人。独自带瓶子上来，只得到瓶中晴天。
    const sent = hasLetter && (choice === 'letter' || choice === 'sample');
    return {
      pages: [{ speaker: '旁白', text }],
      outcome: { event: 'myth', ...(sent ? { replyFlight: choice } : {}) },
    };
  },
});
