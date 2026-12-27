// TextBlockObject：一行/一块文本的 Three 面片（UI pass 空间）。
// 烘焙器可注入（text → {texture,width,height}），缺省 bakeAutoLine。
//
// 坐标：纹理 width/height 是**逻辑像素**，按全局 10px/世界单位 约定换算（textBakers 同律）。
// 锚点：默认左对齐到 (x, y)（面板的行流布局用左锚最省心）。

import * as THREE from 'three';
import { GpuResourceScope } from '../gpuResources.js';
import { bakeAutoLine } from './textBakers.js';

const PX_PER_WU = 10;

export class TextBlockObject extends THREE.Mesh {
  /**
   * @param {object} options
   *   bakeText: (text, {fontPx, tint, maxWidth}) => {texture,width,height}
   *   fontPx / tint: 缺省样式
   */
  constructor({ bakeText = null, fontPx = 16, tint = '#d4d4d4' } = {}) {
    const gpu = new GpuResourceScope('textBlock');
    super(
      gpu.create(() => new THREE.PlaneGeometry(1, 1)),
      gpu.create(() => new THREE.MeshBasicMaterial({ transparent: true, fog: false })),   // 文本不产大气衰减（世界场景内亦不雾）
    );
    this._gpu = gpu;
    this._bakeText = bakeText || defaultBakeText;
    this._fontPx = fontPx;
    this._tint = tint;
    this._sig = null;
    this.text = '';
  }

  /**
   * 设置文本（同签名不重烘——面板每次 notify 都会重推快照）。
   * @param {string} text
   * @param {object} opts fontPx / tint / maxWidth
   */
  setText(text, { fontPx, tint, maxWidth } = {}) {
    const value = text ?? '';
    const px = fontPx ?? this._fontPx;
    const color = tint ?? this._tint;
    const sig = `${value}|${px}|${color}|${maxWidth ?? 0}`;
    if (sig === this._sig) return;
    this._sig = sig;
    this.text = value;
    this._gpu.release(this.material.map);
    const baked = this._gpu.createWith(
      () => this._bakeText(value, { fontPx: px, tint: color, maxWidth }),
      (b) => b.texture,
      'text',
    );
    this.material.map = baked.texture;
    this.material.needsUpdate = true;
    const w = Math.max(1, baked.width) / PX_PER_WU;
    const h = Math.max(1, baked.height) / PX_PER_WU;
    this.scale.set(w, h, 1);
  }

  /** 左锚：把面片左上角放到 (x, y)（几何原点在中心，故按半尺寸回退）。 */
  placeLeftTop(x, y) {
    this.position.set(x + this.scale.x / 2, y - this.scale.y / 2, this.position.z);
  }

  /** 上边中点锚：把面片顶边中点放到 (x, y)（模态面板的居中行用）。 */
  placeCenterTop(x, y) {
    this.position.set(x, y - this.scale.y / 2, this.position.z);
  }

  dispose() {
    this.removeFromParent();
    this._gpu.dispose();
  }
}

// 缺省烘焙：bakeAutoLine。
function defaultBakeText(text, { fontPx = 16, tint = '#ffffff' } = {}) {
  return bakeAutoLine(text, { fontPx, tint });
}
