// 卡纸自己的局部动作。外层的位置、旋转、缩放、可见性只能由牌区和 StageAnimator 写。
// 手牌、奖励、图鉴共用；牌面和文字用同一张曲面做拾取，不另做一张透明热区。
import { MathUtils } from 'three';

// 纸面弯折、火星和着色器共用同一条自下向上的火线，两端留出噪声余量。
export const BURN_TRAVEL = 1.45, BURN_LEAD = 0.2;
const { clamp, damp } = MathUtils;
const snap = (v, dest, k, dt) => Math.abs(v - dest) < 0.0005 ? dest : damp(v, dest, k, dt);
const inks = {
  // 种类、图内受光点（左下为原点）。在固有画面亮部收光，换牌画时退回流派的通用落点。
  slash: [1, 0.61, 0.62], rockCleave: [1, 0.24, 0.29],
  fastPunch: [2, 0.21, 0.55], trueFist: [2, 0.23, 0.51],
  guard: [3, 0.54, 0.49], block: [3, 0.33, 0.28],
  fireBall: [4, 0.19, 0.64], fireBolt: [4, 0.22, 0.63],
  blade: [1, 0.52, 0.47], fist: [2, 0.42, 0.52], defense: [3, 0.5, 0.52],
  fire: [4, 0.48, 0.49], neutral: [0, 0.5, 0.5],
};

export function inkOf(card) {
  const family = card?.type === 'fire' ? 'fire' : card?.subsystem === 'block' ? 'defense' : card?.subsystem;
  return inks[card?.image] ?? inks[family] ?? inks.neutral;
}

export class CardPaper {
  constructor(leaf, face, fx, makeBack) {
    this.leaf = leaf;
    this.face = face;
    this.body = fx.body;
    this.fx = fx;
    this.makeBack = makeBack;
    this._flat = face.geometry.attributes.position.array.slice();
    face.geometry.computeBoundingSphere();
    face.geometry.boundingSphere.radius += 2;
    this.reset();
  }

  bind(card, art) {
    const [family, x, y] = inkOf(card);
    this.body.uInk.value.set(x, y, family, art ? 1 : 0);
  }

  point(uv) {
    if (uv && !this.hovered) this.sweep = 0;
    this.hovered = !!uv;
    if (!this.held) {
      this.x = uv ? 2 * uv.x - 1 : 0;
      this.y = uv ? 2 * uv.y - 1 : 0;
    }
  }

  hold(on) {
    this.held = on;
    if (!on && !this.hovered) this.x = this.y = 0;
    if (on) this.sweep = 0;
    this.speedX = this.speedY = 0;
    this.last = false;
  }

  // 飞行进度由唯一的卡牌补间提供，不另建移动时钟。
  // 翻面只在牌库抽入时用。半途换区或转为展示，reset 同步撤下背面和纸角位移。
  flight(t, direction, reveal = false) {
    this.turn = t > 0 && t < 1 ? direction * Math.sin(t * Math.PI) : 0;
    this.glide = t;
    this.flip = reveal ? -direction * Math.PI * (1 - MathUtils.smoothstep(t, 0.34, 0.90)) : 0;
    if (this.flip) this.back ??= this.makeBack();
    if (this.back) this.back.visible = Math.abs(this.flip) > 0.68;
    this.fx.visible = Math.abs(this.flip) < 0.64;
  }

  land() {
    this.flight(1, 0);
    // 可能在第一帧还没飞离牌库就被接管。清除翻角，但保留刚刚接手的瞄准、拖拽或施术。
    this.leaf.rotation.set(0, 0, 0);
    this.bend(0);
  }
  play() {
    this.hold(false);
    this.point(null);
    this.sweep = 0;
    this.cast = 0;
  }

  reset() {
    this.hold(false);
    this.point(null);
    this.sweep = 1;
    this.cast = 1;
    this.land();
    this.pressure = this.focus = 0;
    this.tiltX = this.tiltY = 0;
    this.body.uPaper.value.set(0, 0, 0, 0);
  }

  // 有厚度的手感来自边角向后卷，只改变内层网格。顶边与手指有相位差，放下后不留残差。
  bend(amount) {
    if (Math.abs(amount) < 0.001) amount = 0;
    if (this._bent === amount) return;
    this._bent = amount;
    const { position, uv } = this.face.geometry.attributes;
    if (!amount) position.array.set(this._flat);
    else for (let j = 0; j < position.count; j++) {
      const u = uv.getX(j) * 2 - 1, v = uv.getY(j);
      const edge = (1 + u * Math.sign(amount)) * 0.5;
      const curl = edge ** 2 * (0.1 + 0.9 * v * v);
      position.setXYZ(j,
        this._flat[j * 3] - amount * curl * 0.97,
        this._flat[j * 3 + 1] - Math.abs(amount) * curl * 1.17,
        -Math.abs(amount) * curl * 1.78,
      );
    }
    position.needsUpdate = true;
  }

  // 燃线经过时两角向内皱缩，热翘完全留在纸面。终结动画从不写外层坐标。
  scorch(line, t) {
    const { position, uv } = this.face.geometry.attributes;
    this.leaf.rotation.z = Math.sin(t * 28) * 0.012 * (1 - t);
    for (let j = 0; j < position.count; j++) {
      const u = uv.getX(j) * 2 - 1, v = uv.getY(j);
      const edge = MathUtils.smoothstep(line - v + u * u * 0.08, -0.31, 0.18);
      const curl = edge * (0.3 + 0.67 * u * u + 0.15 * Math.sin(t * 15 + u * 7));
      position.setXYZ(j,
        this._flat[j * 3] - u * curl * 1.4,
        this._flat[j * 3 + 1] + curl * 1.75,
        curl * 2.4);
    }
    this._bent = null;
    position.needsUpdate = true;
  }
  update(dt, position) {
    if (!this.hovered && !this.held && !this.turn && !this.flip && !this.focus && !this.pressure
      && !this.tiltX && !this.tiltY && this.cast >= 1 && this.sweep >= 1 && !this._bent && !this.body.uPaper.value.x) return;
    const t = Math.min(Math.max(dt, 0.0001), 0.12);
    const x = position.x, y = position.y;
    if (this.held) {
      if (this.last) {
        this.speedX = snap(this.speedX, clamp((x - this.px) / (t * 260), -1, 1), 26, t);
        this.speedY = snap(this.speedY, clamp((y - this.py) / (t * 260), -1, 1), 26, t);
      }
      this.last = true;
      this.px = x; this.py = y;
    }
    this.sweep = Math.min(1, this.sweep + t / 0.52);
    this.cast = Math.min(1, this.cast + t / 0.44);
    const load = this.cast < 1 ? Math.sin(Math.PI * this.cast ** 0.77) : 0;
    this.focus = snap(this.focus, this.hovered || this.held ? 1 : 0, 15, t);
    this.pressure = snap(this.pressure, this.held ? 1 : 0, 19, t);
    const tiltX = this.y * 0.079 - this.speedY * 0.29 - 0.07 * this.pressure;
    const tiltY = -this.x * 0.113 + this.speedX * 0.32;
    this.tiltX = snap(this.tiltX, tiltX, 18, t);
    this.tiltY = snap(this.tiltY, tiltY, 18, t);
    const tilt = this.turn;
    if (this.back?.visible) this.back.material.opacity = this.face.material.opacity;
    // 层叠中的低位卡不跨越相邻牌深度。拿起、展示后才完全展开。
    const room = MathUtils.smoothstep(position.z, 14, 29);
    const k = 0.025 + 0.975 * room;
    this.leaf.rotation.set(
      k * (this.tiltX + load * 0.21 + tilt * 0.28),
      this.flip + k * (this.tiltY - tilt * 0.44 + load * 0.11),
      this.speedX * 0.07 + tilt * 0.12 - load * 0.04, 'YXZ',
    );
    this.bend(k * clamp(this.tiltY * 1.8 + this.tiltX * 1.1 + tilt - load * 0.53, -1, 1));
    const stroke = tilt ? this.glide : load ? this.cast : this.sweep;
    const shine = Math.max(Math.abs(tilt), load, this.focus * (this.sweep < 1 ? 0.88 : 0.36));
    this.body.uPaper.value.set(shine, stroke, Math.max(this.pressure * 0.52, load), this.tiltY * 2.6 + 0.5);
  }
}
