// tooltip 内容契约（塔楼/房间层共享的唯一解析器）：tooltipModel(kind, payload) →
// 结构化模型 { title, body, tint? }，渲染统一走 TooltipOverlay（App.vue
// 挂载的唯一样式宿主），本模块不产 HTML。
//
// token 源（Picker 3D 热区 / CardFacePreview DOM 热区 / 意图图标条）只产
// { kind, payload }，内容解析全部集中在此：
//   effect   优先 effectId 反查（单位效果行——投影自带 id，注册表按 id 命中）；
//            缺省按显示名反查（卡面富文本 markup 以显示名为载体——烘焙即快照，
//            名字匹配与卡面上印的文本天然一致，这是有意为之的快照语义）
//   relic    遗物效果预览：名称（稀有度 · 槽位）+ 效果描述
//   item     通用文本说明（无卡面/立绘的东西：售货机的药水/卡包等）——payload { title, body, tint? }
//   card     卡牌整卡预览：按 id 反查（markup 只存 id，印出的名字永远等于定义名）；
//            模型带 cardPreview { skillId, params }，TooltipOverlay 渲染 CardFacePreview
//            （应用前口径 describe，params 经 ctx.params 透传插值）
//   cards    多卡并列预览（升级分叉 hover）：模型带 cardPreviews [{ skillId, params }]
//   named    术语文档（namedTerms，键即术语名，含参数如「咏唱2」）
//   mod      卡牌 modifier 词条（卡面页脚热区——锁定等瞬时挂载状态的效果说明）
//   intention 意图投影数据直译短句（与 UnitObject 意图条图标一一对应）
//   shift    Shift 详情方标（文案由热区携带）

import { allEffects, getEffectDefinition } from '../core/effects/registry.js';
import { isAttackKind, ATTACK_KIND_NAMES } from '../core/intentKinds.js';
import { getSkillDefinition, hasSkill } from '../core/skills/registry.js';
import { getCardModifier, hasCardModifierDef } from '../core/skills/cardModifiers.js';
import { getNamedTerm } from '../core/skills/namedTerms.js';
import { getRelicDefinition, hasRelic } from '../core/relics/registry.js';
import { hasMarkup } from '../stage/richtext/inline.js';

// 整卡预览的估算尺寸（tooltipHub 边缘翻转用）：CardFacePreview 宽 200 + 宿主 padding
export const CARD_PREVIEW_SIZE = Object.freeze({ w: 216, h: 294 });

export function tooltipModel(kind, payload = {}) {
  switch (kind) {
    case 'effect': return effectModel(payload);
    case 'card': return cardModel(payload);
    case 'cards': return cardsModel(payload);
    case 'relic': return relicModel(payload);
    case 'item': return { title: payload.title ?? '', body: payload.body ?? '', tint: payload.tint, markup: hasMarkup(payload.body) };
    case 'named': return namedModel(payload);
    case 'mod': return modModel(payload);
    case 'intention': return intentionModel(payload);
    case 'shift': return { title: payload.name ?? '', body: '' };
    default: return { title: `[${kind}] ${payload.name ?? ''}`, body: '' };
  }
}

function effectModel({ effectId, name }) {
  const def = (effectId != null ? getEffectDefinition(effectId) : null)
    ?? allEffects().find(d => d.name === name);
  if (!def) return { title: `[effect] ${name ?? effectId}`, body: '' };
  return { title: `${def.icon ?? ''}${def.name}`, body: def.description ?? '', markup: hasMarkup(def.description) };
}

// card：整卡预览模型——文字只有标题兜底（定义缺失时），正常路径 TooltipOverlay
// 渲染 CardFacePreview 整卡（自身已含卡名/费用/正文，不重复文本摘要）
function cardModel({ cardId, params }) {
  const def = (cardId != null && hasSkill(cardId)) ? getSkillDefinition(cardId) : null;
  if (!def) return { title: `[card] ${cardId}`, body: '' };
  return {
    title: def.name,
    body: '',
    cardPreview: { skillId: def.id, params: params ?? {} },
    size: CARD_PREVIEW_SIZE,
  };
}

// cards：多卡并列预览（升级分叉的 hover）：候选卡的全部可升方向并排摆。
// 单张时退化为与 card 相同的单卡模型，少一层并列样式分叉。
function cardsModel({ cardIds = [], params }) {
  const defs = cardIds.filter(id => id != null && hasSkill(id)).map(id => getSkillDefinition(id));
  if (!defs.length) return { title: `[cards] ${cardIds.join(',')}`, body: '' };
  if (defs.length === 1) return cardModel({ cardId: defs[0].id, params });
  return {
    title: defs.map(d => d.name).join(' / '),
    body: '',
    cardPreviews: defs.map(d => ({ skillId: d.id, params: params ?? {} })),
    size: { w: CARD_PREVIEW_SIZE.w * defs.length + 8 * (defs.length - 1), h: CARD_PREVIEW_SIZE.h },
  };
}

// relic：遗物效果预览（面板遗物行 / 顶端资源栏遗物槽 hover）。标题带稀有度与槽位
// （购物与装卸都要看这两个数），正文即效果描述。**正文是富文本**：遗物效果里常
// 引用具体卡牌（如「将 1 张/card{relicRapidC}加入手牌」），渲染成卡名 + 系列徽章
// （markup 标记交给 TooltipOverlay → RichTextInline；tooltip 宿主 pointer-events:none，
// 正文里的引用不弹嵌套预览）。
function relicModel({ relicId }) {
  if (relicId == null || !hasRelic(relicId)) return { title: `[relic] ${relicId}`, body: '' };
  const def = getRelicDefinition(relicId);
  const slot = def.nonSlot ? '非槽位式 · 恒生效' : `${def.cost ?? 1} 槽`;
  // flavor（铭刻）：效果描述之后另起一段的铭文（补：宗师的心得；
  // 靠 .tip-body 的 pre-line 换行）。铭刻是散文、不含 markup，与效果描述拼成一段
  // 统一按 markup 解析——散文段原样落成纯文本片段
  const effect = def.description ?? '';
  const body = def.flavor ? `${effect}\n\n${def.flavor}` : effect;
  return {
    title: `${def.name ?? relicId}（${def.rarity ?? 'C'} · ${slot}）`,
    body,
    markup: hasMarkup(body),
  };
}

function namedModel({ name }) {
  const term = getNamedTerm(name);
  return term
    ? { title: `${term.name}${term.param ?? ''}`, body: term.text, markup: hasMarkup(term.text) }
    : { title: name ?? '', body: '' };
}

// 卡牌 modifier 词条（卡面页脚热区）：锁定等瞬时挂载状态的效果说明
function modModel({ modId }) {
  const def = (modId != null && hasCardModifierDef(modId)) ? getCardModifier(modId) : null;
  if (!def) return { title: `[mod] ${modId}`, body: '' };
  const body = def.describe?.() ?? '';
  return { title: `${def.icon ?? ''}${def.name}`, body, markup: hasMarkup(body) };
}

function intentionModel({ intention, unitName }) {
  const short = intentionSentence(intention);
  const note = intention?.note;
  return { title: unitName ? `${unitName}的意图` : '意图',
    body: note && note !== short ? `${short}\n${note}` : short, markup: hasMarkup(note ?? '') };
}

// 意图释义：设计稿（ENEMIES_1.md「意图预告」列）的简略口径——词元碎片逗号相接，
// 详情在悬停时另起一行。与 UnitObject 意图条图标一一对应
// （剑/阔剑/斧/钉剑/盾/升降箭头/星光/?）。
const INTENTION_ACTS = Object.freeze({
  defend: '防御',
  buff: '强化',
  strongBuff: '强大强化',
  debuff: '削弱',
  strongDebuff: '强大削弱',
  summon: '召唤',
  stun: '晕眩',
});

function intentionSentence(intention) {
  const kinds = (intention?.kinds?.length ? intention.kinds : ['unknown']).slice(0, 2);
  if (kinds.includes('unknown')) return '未知';
  return kinds.map((k) => {
    if (isAttackKind(k)) {
      if (intention.damage == null) return ATTACK_KIND_NAMES[k];
      return intention.hits > 1
        ? `${ATTACK_KIND_NAMES[k]}${intention.damage}×${intention.hits}`
        : `${ATTACK_KIND_NAMES[k]}${intention.damage}`;
    }
    if (k === 'defend' && intention.shield != null) return `防御${intention.shield}`;
    return INTENTION_ACTS[k] ?? '行动';
  }).join('，');
}
