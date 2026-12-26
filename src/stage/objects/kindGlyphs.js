// kindGlyphs：楼层身份符号的共享烘焙（towerLayout kind → 几何符号纹理）。
// 塔楼改制（0.15.0）：战斗层是少数派（18 层里 7 场），**每层都有符号**——符号 =
// 楼层身份而非房层装饰。小标尺（TowerRulerObject）与楼层预告（FloorPreviewObject）
// 同源一份纹理，两处的楼层语言不会漂移。
// 形谱（小尺寸下几何形最易分辨；与语义色正交——色由消费方按 kind 查 KIND_SEMANTICS）：
//   battle ✕ 细线交叉 / elite ✕ 实心斜十字带外轮廓 / boss ♛ 三峰冠 / rest ▲ 帐篷
//   shop ■ 货箱 / event ? 问号 / challenge ⚑ 旗 / market ○ 金币 / myth ◆ 宝石 / gurpas ★
// 色：战斗类除 Boss 外全灰（2026-10-26 用户定）——普通/精英只靠符号与刻度长短区分。
import * as THREE from 'three';
import { UI_FONT } from '../richtext/uiFont.js';
import { pinGpuResource } from '../gpuResources.js';

// 楼层语义表（小标尺刻度长短/配色 + 预告文案共用）：
// len = 刻度长档（wu；current 档由标尺自身 HDR 通道接管，不在此表）；
// color = 线体与符号的语义色（Boss 敌人红/精英橙沿用既有口径；金色只留给金钱相关 → market）；
// label = 一句话身份（hover 冒泡/楼层预告标题）；hint = 可选副行（冒泡第二行用，可空）。
export const KIND_SEMANTICS = Object.freeze({
  battle:    { draw: 'cross',    len: 2.7, color: 0xc9c9c9, label: '战斗',              hint: null },
  elite:     { draw: 'crossOutline', len: 3.5, color: 0xc9c9c9, label: '精英战斗',      hint: null },
  boss:      { draw: 'crown',    len: 4.6, color: 0xe85a5a, label: 'Boss',              hint: null },
  rest:      { draw: 'triangle', len: 2.0, color: 0xa8c6e8, label: '营地与训练场',      hint: '篝火休整与训练' },
  shop:      { draw: 'square',   len: 2.0, color: 0xa8c6e8, label: '商店',              hint: '售货机、老虎机与银行机' },
  event:     { draw: 'question', len: 2.0, color: 0xa8c6e8, label: '事件',              hint: null },
  challenge: { draw: 'flag',     len: 2.4, color: 0xeda24e, label: '挑战事件',          hint: '挑战精英、遭遇敌人或走安全小路' },
  market:    { draw: 'coin',     len: 2.0, color: 0xe8c86a, label: '购物事件',          hint: '光顾商店或领取金币' },
  restEvent: { draw: 'question', len: 2.2, color: 0xa8c6e8, label: '休息事件',          hint: '篝火休整或领取其它补给' },
  myth:      { draw: 'gem',      len: 2.4, color: 0xc9a6e8, label: '神话事件',          hint: '建设中，暂无事发生' },
  gurpas:    { draw: 'star',     len: 2.3, color: 0xa8c6e8, label: '古尔帕斯之店',      hint: null },
});

const GLYPH_WU = 2.25; // 符号面片边长（wu；刻度间距内不打架——统一单尺寸，形状即身份）

const _texCache = new Map();
/** kind → 共享烘焙纹理（透明底、白色墨——着色由消费方材质 color 通道完成）。 */
export function kindGlyphTexture(kind) {
  if (_texCache.has(kind)) return _texCache.get(kind);
  const S = 64, c = typeof document === 'undefined' ? null : document.createElement('canvas');
  if (!c) { _texCache.set(kind, null); return null; }
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(6,8,14,0.9)';
  g.shadowBlur = 6;
  g.shadowOffsetY = 2.5;
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#ffffff';
  const m = S / 2, r = S * 0.30;
  switch (KIND_SEMANTICS[kind]?.draw) {
    case 'cross': { // 战斗：交叉双线
      g.lineWidth = S * 0.11; g.lineCap = 'round';
      g.beginPath();
      g.moveTo(m - r, m - r); g.lineTo(m + r, m + r);
      g.moveTo(m + r, m - r); g.lineTo(m - r, m + r);
      g.stroke(); break;
    }
    case 'crossOutline': { // 精英：实心斜十字 + 外轮廓（比普通战的细线 X 更重、有描边）
      g.save();
      g.translate(m, m);
      g.rotate(Math.PI / 4);
      const r2 = r * 0.95, t = r * 0.52;
      g.beginPath();
      g.moveTo(r2, -t / 2); g.lineTo(t / 2, -t / 2); g.lineTo(t / 2, -r2);
      g.lineTo(-t / 2, -r2); g.lineTo(-t / 2, -t / 2); g.lineTo(-r2, -t / 2);
      g.lineTo(-r2, t / 2); g.lineTo(-t / 2, t / 2); g.lineTo(-t / 2, r2);
      g.lineTo(t / 2, r2); g.lineTo(t / 2, t / 2); g.lineTo(r2, t / 2);
      g.closePath();
      g.fillStyle = '#ffffff';
      g.fill();
      g.shadowColor = 'rgba(0,0,0,0)';   // 描边不吃投影（投影已随 fill 落过一次）
      g.lineWidth = S * 0.055;
      g.strokeStyle = 'rgba(8,10,16,0.9)';
      g.stroke();
      g.restore();
      break;
    }
    case 'crown': { // Boss：三峰冠
      g.beginPath();
      g.moveTo(m - r, m + r * 0.62);
      g.lineTo(m - r, m - r * 0.35);
      g.lineTo(m - r * 0.42, m + r * 0.12);
      g.lineTo(m, m - r * 0.8);
      g.lineTo(m + r * 0.42, m + r * 0.12);
      g.lineTo(m + r, m - r * 0.35);
      g.lineTo(m + r, m + r * 0.62);
      g.closePath(); g.fill(); break;
    }
    case 'triangle': { // 休息：帐篷
      g.beginPath();
      g.moveTo(m, m - r * 0.9); g.lineTo(m + r, m + r * 0.62); g.lineTo(m - r, m + r * 0.62);
      g.closePath(); g.fill(); break;
    }
    case 'square': { // 商店：货箱（方角语言）
      g.fillRect(m - r * 0.82, m - r * 0.82, r * 1.64, r * 1.64); break;
    }
    case 'question': { // 事件：问号
      g.font = `700 ${Math.round(S * 0.62)}px ${UI_FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('?', m, m + S * 0.03); break;
    }
    case 'flag': { // 挑战：旗（杆 + 三角旗面）
      g.lineWidth = S * 0.09; g.lineCap = 'round';
      g.beginPath(); g.moveTo(m - r * 0.55, m - r); g.lineTo(m - r * 0.55, m + r); g.stroke();
      g.beginPath();
      g.moveTo(m - r * 0.45, m - r * 0.95);
      g.lineTo(m + r, m - r * 0.45);
      g.lineTo(m - r * 0.45, m + r * 0.05);
      g.closePath(); g.fill(); break;
    }
    case 'coin': { // 购物：金币（环——着色走金色）
      g.lineWidth = S * 0.13;
      g.beginPath(); g.arc(m, m, r * 0.82, 0, Math.PI * 2); g.stroke(); break;
    }
    case 'gem': { // 神话：宝石菱形
      g.beginPath();
      g.moveTo(m, m - r); g.lineTo(m + r * 0.78, m); g.lineTo(m, m + r); g.lineTo(m - r * 0.78, m);
      g.closePath(); g.fill(); break;
    }
    case 'star': { // 古尔帕斯：五角星
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
        g[i ? 'lineTo' : 'moveTo'](m + Math.cos(a) * rr, m + Math.sin(a) * rr);
      }
      g.closePath(); g.fill(); break;
    }
    default: break;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  pinGpuResource(tex, `kindGlyph:${kind}`);
  _texCache.set(kind, tex);
  return tex;
}

/** 符号面片边长（wu）——统一单尺寸，形状即身份。 */
export const KIND_GLYPH_WU = GLYPH_WU;
