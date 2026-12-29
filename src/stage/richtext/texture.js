// RichTextEngine 烘焙器：placements → 离屏 canvas → THREE.CanvasTexture。
// renderRichTextBlock 返回的 { texture, hitRegions } 永远成对替换，
// 调用方不得单独缓存其中之一。hitRegions 保持排版局部坐标，与烘焙分辨率（scale）无关。
//
// 需要真实 canvas。

import * as THREE from 'three';
import { parseRichText } from './parser.js';
import { layoutRichText, DEFAULT_TEXT_STYLE } from './layout.js';
import { effectLook, namedLook, cardLook } from './appearance.js';
import { UI_FONT, UI_FONT_BODY } from './uiFont.js';

/**
 * 浏览器环境的默认 measure：单个共享 canvas context 做 measureText。
 */
export function createCanvasMeasurer(style = {}) {
  const st = { ...DEFAULT_TEXT_STYLE, ...style };
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  return (text) => {
    const weight = st.fontWeight && st.fontWeight !== 'normal' ? `${st.fontWeight} ` : '';
    ctx.font = `${weight}${st.fontSize}px ${st.fontFamily ?? UI_FONT_BODY}`;
    return ctx.measureText(text).width;
  };
}

/**
 * 烘焙一段富文本为纹理 + hit map。
 * @param {string} text  markup 文本
 * @param {object} options
 *   maxWidth, style, colorTable, resolveNamed, resolveEffect, resolveCard —— 同 layoutRichText
 *     （外观解析缺省接 appearance.js，显式传参可覆盖）
 *   scale: number = 2                  烘焙分辨率倍率（清晰度，按最大显示尺寸取）
 *   textStroke: { width, color } = null  文本深描边（与 bakeBoldText 同语言）：小字号
 *     billboard 文本缩小采样后发灰，描边保对比度；null 关闭（卡面等大字号不用）
 * @returns {{ texture: THREE.CanvasTexture, hitRegions: Array, width: number, height: number }}
 *   width/height 为排版局部坐标尺寸（plane 几何直接用），texture 内部为 scale 倍分辨率。
 */
export function renderRichTextBlock(text, options = {}) {
  const { scale = 2 } = options;

  // 行内引用的外观解析缺省接 appearance.js（与卡面正文同一份口径）：
  // 不接的话 `/card{relicRapidC}` 会退化成「● rapidFire」——原始 id + 兜底圆点徽章，
  // 这正是"卡面正文认得 markup、面板/特写文字不认得"的症状。显式传参仍可覆盖。
  const layout = layoutRichText(parseRichText(text), {
    resolveEffect: (name) => { const { color } = effectLook(name); return color ? { color } : {}; },
    resolveNamed: (name) => { const { color } = namedLook(name); return color ? { color } : {}; },
    resolveCard: cardLook,
    ...options,
    measure: createCanvasMeasurer(options.style),
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(layout.width * scale));
  canvas.height = Math.max(1, Math.ceil(layout.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  drawPlacements(ctx, layout.placements, { style: options.style, textStroke: options.textStroke });

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter; // 按最大尺寸烘焙 + mipmap
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;

  return { texture, hitRegions: layout.hitRegions, width: layout.width, height: layout.height };
}

/**
 * 把排版结果画到任意 2d context（可指定偏移，供 cardFace 等复合烘焙复用）。
 * 调用方负责 ctx.scale；offset 单位为排版局部坐标。
 * textStroke 开启时两遍绘制：先描边全部字形、再填充——圆角描边外扩 ~width/2，
 * 逐字 stroke-then-fill 会让后字的描边咬掉前字填充的边缘。
 */
export function drawPlacements(ctx, placements, { style, drawIcon = defaultDrawIcon, offsetX = 0, offsetY = 0, textStroke = null }) {
  const st = { ...DEFAULT_TEXT_STYLE, ...(style || {}) };
  // 字族取块级 style.fontFamily（per-glyph 无字族切换需求），缺省正文字族
  const glyphFont = (s) => `${s.fontWeight && s.fontWeight !== 'normal' ? `${s.fontWeight} ` : ''}${s.fontSize}px ${st.fontFamily ?? UI_FONT_BODY}`;
  if (textStroke) {
    ctx.textBaseline = 'middle'; // 与填充共用基线，避免描边落在字形上方
    ctx.lineJoin = 'round';
    ctx.lineWidth = textStroke.width ?? 3;
    ctx.strokeStyle = textStroke.color ?? 'rgba(5, 7, 12, 0.85)';
    for (const p of placements) {
      if (p.kind !== 'glyph') continue;
      ctx.font = glyphFont(p.style);
      ctx.strokeText(p.char, offsetX + p.x, offsetY + p.y + st.lineHeight / 2);
    }
  }
  for (const p of placements) {
    if (p.kind === 'glyph') {
      ctx.font = glyphFont(p.style);
      ctx.fillStyle = p.style.color;
      ctx.textBaseline = 'middle';
      ctx.fillText(p.char, offsetX + p.x, offsetY + p.y + st.lineHeight / 2);
    } else {
      drawIcon(ctx, { iconType: p.iconType, name: p.name, x: offsetX + p.x, y: offsetY + p.y, size: p.size });
    }
  }
}

// 默认图标：圆形徽章（effect 橙圆 / card = 系列字形徽章），比白框占位耐看。
// card 徽章按 appearance 契约走 cardLook：卡面主题色圆底 + seriesGlyph 字形
// （glyph 恒有——series→type→'技' 三级回落）。
export function defaultDrawIcon(ctx, { iconType, name, x, y, size }) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  if (iconType === 'card') {
    const look = cardLook(name ?? '');
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2 - 1, 0, Math.PI * 2);
    ctx.fillStyle = look.color ?? '#4c8de8';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = `${Math.round(size * 0.62)}px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(look.glyph ?? '技', cx, cy + size * 0.04);
    ctx.textAlign = 'left';
    return;
  }
  // effect 图标（layout 的 placeIcon 只产出 'effect' 与 'card' 两种）
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2 - 1, 0, Math.PI * 2);
  ctx.fillStyle = '#e8843c';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  ctx.stroke();
}
