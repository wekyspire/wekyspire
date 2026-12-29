// ZonePileObject：牌库等区域图标（卡背样式 + 计数）。
// 点击交互由 BattleStage 处理（kind:'pile' → 打开区域查看器），本类只管视觉与计数重烘。

import * as THREE from 'three';
import { GpuResourceScope } from '../gpuResources.js';
import gsap from 'gsap';
import { cardBackTexture } from '../art/cardBack.js';
import { UI_FONT } from '../richtext/uiFont.js';

const ICON_LAYOUT = { width: 100, height: 120 }; // 10x12 世界单位 × 10px（icon 型小图标）

export class ZonePileObject extends THREE.Group {
  /**
   * @param {object} options
   *   zoneKey: 'deck'|'burnt'
   *   label: 显示名（牌库/焚毁）
   *   color: 边框/主题色
   */
  constructor({ zoneKey, label, color = '#5aa2e8', width = 10, height = 12 }) {
    super();
    this.zoneKey = zoneKey;
    this.label = label;
    this._color = color;

    this._gpu = new GpuResourceScope('zonePile');
    this._mesh = this._gpu.create(() => new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ transparent: true }),
    ));
    this._material = this._mesh.material;
    this.add(this._mesh);

    this._count = null;
  }

  /** 计数更新：变化才重烘。返回是否有变化（供脉冲判断）。 */
  setCount(n) {
    if (n === this._count) return false;
    this._count = n;
    this._gpu.release(this._material.map);
    const { texture } = this._gpu.createWith(
      () => bakeIcon(this.label, n, this._color, this.zoneKey),
      (b) => b.texture,
      'icon',
    );
    this._material.map = texture;
    this._material.needsUpdate = true;
    return true;
  }

  get count() { return this._count; }

  /** 染色闪光（冷却节拍等 UI 空间反馈）：图标材质瞬时染成指定色再缓释回白。
   *  粒子层在世界场景、打不到 UI 空间的图标，故反馈必须做在图标自己身上。 */
  pulse(colorHex = 0x66ff99) {
    const mat = this._material;
    const c = new THREE.Color(colorHex);
    gsap.killTweensOf(mat.color);
    mat.color.setRGB(1, 1, 1); // 从白闪向目标色，再缓释回白：两跳都有颜色信息
    gsap.to(mat.color, {
      r: c.r, g: c.g, b: c.b, duration: 0.09, ease: 'power1.in',
      onComplete: () => gsap.to(mat.color, {
        r: 1, g: 1, b: 1, duration: 0.5, ease: 'power2.out',
      }),
    });
  }

  dispose() {
    this.removeFromParent();
    this._gpu.dispose();
  }
}

function drawCover(ctx, w, h, color, deck) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(2, 2, w - 4, h - 4, 9);
  ctx.fillStyle = '#232634';
  ctx.fill();
  ctx.clip();
  if (deck) {
    ctx.save();
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(cardBackTexture().image, 0, 0, w, h);
    ctx.restore();
  }
  ctx.lineWidth = 4;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.restore();
}

// 图标烘焙：卡背 + 区域名 + 大计数
function bakeIcon(label, count, color, zone) {
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = ICON_LAYOUT.width * scale;
  canvas.height = ICON_LAYOUT.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const { width: W, height: H } = ICON_LAYOUT;

  // 与实际发到手里的牌背共用底图，下方留一块素底给牌库余量。
  drawCover(ctx, W, H, color, zone === 'deck');
  ctx.fillStyle = 'rgba(10,18,34,0.9)';
  ctx.fillRect(4, 69, W - 8, 44);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#acc1df';
  ctx.font = `bold 15px ${UI_FONT}`;
  ctx.fillText(label, 24, 91, 32);
  ctx.fillStyle = '#f2f4fa';
  ctx.font = `bold 34px ${UI_FONT}`;
  ctx.fillText(String(count), 65, 92, 46);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  return { texture, width: W, height: H };
}
