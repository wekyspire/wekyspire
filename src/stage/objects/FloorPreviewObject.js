// FloorPreviewObject：prep 的楼层内容预告（塔左半屏大立牌列）——FloorChromeObject 的子件
// （世界空间 billboard 链的末端：塔钉→层号→引出线→本件），自身局部单位按 ui 尺寸建、
// 由宿主缩放折到塔深处世界尺寸。
// 塔楼改制（0.15.0）泛化（前身 EnemyPreviewObject）：**任何楼层都有内容锚**——
//   · 战斗类层（battle/elite/boss）：敌人立牌列 + 名称（立牌走 unitArt 共享缓存，晚到补挂；
//     Boss 放大一档吃敌人红，精英名称吃精英橙）
//   · 房间类层（rest/shop/event/challenge/market/myth/gurpas）：楼层身份符号 + 类型名
//     （kindGlyphs 与小标尺同源一份语言）
// 入场 = 逐张上浮淡入（交错）；hover = 立牌抬升 + 名称提亮（拾取走 Picker
// world 空间，kind 'row'；房间类符号不拾取）；宿主整体淡出经 setFade 乘进。
import * as THREE from 'three';
import { TextBlockObject } from './TextBlockObject.js';
import { sharedUnitArtCache } from '../art/unitArt.js';
import { KIND_SEMANTICS, kindGlyphTexture } from './kindGlyphs.js';
import { UI_FONT } from '../richtext/uiFont.js';
import { GpuResourceScope, pinGpuResource } from '../gpuResources.js';

const STANDEE_H = 17;        // 立牌高（wu）
const STANDEE_GAP = 2.6;     // 立牌间距
const NAME_GAP = 1.2;        // 名称与立牌底的间距
const ENTER_DUR = 0.5;       // 单张入场时长（秒）
const ENTER_STAGGER = 0.12;  // 逐张交错
const ROOM_GLYPH_H = 14;     // 房间类符号边长（wu；比立牌略小——单体居中）

// 排版口径导出：楼层通过演出（fx/floorClearFx.js）的残影行与预告同版式
export const PREVIEW_LAYOUT = { STANDEE_H, STANDEE_GAP, NAME_GAP, BOSS_SCALE: 1.22 };

// 脚下软影：共享烘焙（径向渐变黑椭圆——悬浮立牌的「落地」锚）
let _shadowTex = null;
export function previewShadowTexture() {
  if (_shadowTex || typeof document === 'undefined') return _shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.5)');
  grad.addColorStop(0.7, 'rgba(0,0,0,0.22)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  _shadowTex = new THREE.CanvasTexture(c);
  _shadowTex.colorSpace = THREE.SRGBColorSpace;
  pinGpuResource(_shadowTex, 'floorPreview:shadow');
  return _shadowTex;
}

const ROOM_KINDS = new Set(['rest', 'shop', 'event', 'challenge', 'market', 'restEvent', 'myth', 'gurpas']);
const tintCss = (c) => `#${(c & 0xffffff).toString(16).padStart(6, '0')}`;

export class FloorPreviewObject extends THREE.Group {
  constructor({ bakeText = null, unitArt = null, picker = null } = {}) {
    super();
    this.name = 'floorPreview';
    this._bakeText = bakeText;
    this._unitArt = unitArt ?? ((typeof document !== 'undefined') ? sharedUnitArtCache : null);
    this._picker = picker;
    this._pickIds = [];
    this._entries = [];   // { defId, name, standee, mesh, mat, shadow, label, lift, liftT, index }
    this._sig = null;
    this._t = 0;
    this._fade = 1;       // 宿主淡出系数（爬升/prep 显隐），乘进入场不透明度
    this._layoutHalf = 0; // 当前编排半宽（宿主定引出线落点用）
    this._gpu = new GpuResourceScope('floorPreview');
    this._content = null; // 每次内容重建一个子 scope（_clear 时整体释放）
    this._unsubArt = this._unitArt?.addOnLoad(() => this._applyArt()) ?? null;
  }

  /**
   * 楼层内容注入（签名去重；kind 无遭遇 = 清空整组）。
   * @param kind     楼层身份（towerLayout kind；battle/elite/boss 走立牌列，房间类走符号）
   * @param encounter [{defId, name}] 战斗类层的编成
   * @param boss     本层即 Boss（立牌放大一档吃敌人红）
   */
  setFloorContent({ kind = 'battle', encounter = [], boss = false } = {}) {
    const room = ROOM_KINDS.has(kind);
    const sig = kind + '|' + (room ? 'room' : (encounter ?? []).map(e => e.defId).join(','))
      + (boss && !room ? '|boss' : '');
    if (sig === this._sig) return;
    this._sig = sig;
    this._clear();
    this._content = this._gpu.child('content');
    if (room) {
      this._buildRoomContent(kind);
      return;
    }
    const items = (encounter ?? []).slice(0, 5);   // 超出 5 只的编成不予预告（版面纪律 = 敌位上限）
    if (!items.length) return;
    this._t = 0;
    const scale = boss ? 1.22 : 1;
    const h = STANDEE_H * scale;
    items.forEach((e, i) => {
      const g = new THREE.Group();
      // 脚下软影（立牌底缘之下，z 垫底；node 无 document 时纯黑素面回落）
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(h * 0.72, h * 0.2),
        new THREE.MeshBasicMaterial({
          transparent: true, opacity: 0, fog: false,
          ...(previewShadowTexture() ? { map: previewShadowTexture() } : { color: 0x000000 }),
        }),
      );
      shadow.position.set(0, -h / 2 + h * 0.06, -0.05);
      g.add(shadow);
      const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, fog: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(h, h), mat);
      g.add(mesh);
      const label = new TextBlockObject({
        bakeText: this._bakeText, fontPx: boss ? 17 : 14,
        tint: boss ? '#f08080' : (kind === 'elite' ? '#eda24e' : '#c2c2c2'),
      });
      label.setText(e.name ?? e.defId, { maxWidth: 120 });
      label.position.set(0, -h / 2 - NAME_GAP, 0.1);
      g.add(label);
      this.add(g);
      const entry = { defId: e.defId, name: e.name, standee: g, mesh, mat, shadow, label, lift: 0, liftT: 0, index: i };
      this._content.adopt(g, e.defId);
      this._entries.push(entry);
      if (this._picker) {
        const pid = `floorPreview:${i}:${e.defId}`;
        g.userData.floorPreview = { index: i };
        this._picker.addPickable(pid, g, { kind: 'row' });   // world 空间（宿主是场景内 billboard）
        this._pickIds.push(pid);
      }
    });
    this._layout();
    this._applyArt();
  }

  /** 房间类层：身份符号 + 类型名（与立牌列同一入场/淡出通道；不拾取）。 */
  _buildRoomContent(kind) {
    const sem = KIND_SEMANTICS[kind];
    if (!sem) return;
    this._t = 0;
    const g = new THREE.Group();
    const tex = kindGlyphTexture(kind);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM_GLYPH_H * 0.7, ROOM_GLYPH_H * 0.18),
      new THREE.MeshBasicMaterial({
        transparent: true, opacity: 0, fog: false,
        ...(previewShadowTexture() ? { map: previewShadowTexture() } : { color: 0x000000 }),
      }),
    );
    shadow.position.set(0, -ROOM_GLYPH_H / 2 + ROOM_GLYPH_H * 0.05, -0.05);
    g.add(shadow);
    const mat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, fog: false,
      ...(tex ? { map: tex } : { color: 0xffffff }),
    });
    mat.color.set(sem.color);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_GLYPH_H, ROOM_GLYPH_H), mat);
    g.add(mesh);
    const label = new TextBlockObject({
      bakeText: this._bakeText, fontPx: 16, tint: tintCss(sem.color),
    });
    label.setText(sem.label, { maxWidth: 140 });
    label.position.set(0, -ROOM_GLYPH_H / 2 - NAME_GAP, 0.1);
    g.add(label);
    this.add(g);
    this._content.adopt(g, kind);
    this._entries.push({ defId: kind, name: sem.label, standee: g, mesh, mat, shadow, label, lift: 0, liftT: 0, index: 0 });
    this._layout();
  }

  _layout() {
    const n = this._entries.length;
    if (!n) { this._layoutHalf = 0; return; }
    if (n === 1) {   // 房间符号/单敌：居中
      this._layoutHalf = this._entries[0].mesh.geometry.parameters.width / 2;
      this._entries[0].standee.position.set(0, 0, 0);
      return;
    }
    const h = STANDEE_H;
    const widths = this._entries.map(() => h);   // 立牌方幅（纵横比由 _applyArt 校正）
    const total = widths.reduce((a, b) => a + b, 0) + STANDEE_GAP * (n - 1);
    this._layoutHalf = total / 2;
    let x = -total / 2;
    this._entries.forEach((e, i) => {
      e.standee.position.set(x + widths[i] / 2, 0, 0);
      x += widths[i] + STANDEE_GAP;
    });
  }

  /** 当前编排半宽（自身局部单位）——宿主 FloorChromeObject 定位引出线终点用。 */
  get layoutHalfWidth() { return this._layoutHalf; }

  /** 是否持有内容（空编成 = 隐藏整组——多层实例共存时宿主据此压 visible）。 */
  get hasContent() { return this._entries.length > 0; }

  /** 立牌贴图套用（含晚到补挂）：按素材纵横比校正平面宽度。房间类符号无贴图校正（方幅）。 */
  _applyArt() {
    if (this._sig?.endsWith('|room')) return;   // 房间类：身份符号，无 unitArt
    for (const e of this._entries) {
      const img = this._unitArt?.get(e.defId, 'enemy');
      if (!img?.width) continue;
      const oldMap = e.mat.map;
      const tex = this._content.create(() => {
        const t = new THREE.Texture(img);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        t.needsUpdate = true;
        return t;
      }, 'art');
      e.mat.map = tex;
      e.mat.color.set(0xffffff);
      e.mat.needsUpdate = true;
      const aspect = img.width / img.height;
      this._content.release(oldMap);
      this._content.disposeNow(e.mesh.geometry);
      const h = STANDEE_H * (this._sig?.endsWith('|boss') ? 1.22 : 1);
      e.mesh.geometry = this._content.create(
        () => new THREE.PlaneGeometry(h * aspect, h),
        'artGeo',
      );
      e.shadow.scale.x = aspect;   // 椭圆影随立牌宽度拉伸
      e.label.position.set(0, -h / 2 - NAME_GAP, 0.1);
    }
    this._layout();
  }

  _clear() {
    for (const id of this._pickIds) this._picker?.removePickable(id);
    this._pickIds = [];
    for (const e of this._entries) {
      e.label.dispose?.();
      this.remove(e.standee);
    }
    this._entries = [];
    this._content?.dispose();
    this._content = null;
  }

  /** 换/脱拾取器（舞台 attachInput/detachInput 时注入；重登记现存立牌）。 */
  attachPicker(picker) {
    for (const id of this._pickIds) this._picker?.removePickable(id);
    this._pickIds = [];
    this._picker = picker ?? null;
    if (this._picker) {
      this._entries.forEach((e, i) => {
        const pid = `floorPreview:${i}:${e.defId}`;
        e.standee.userData.floorPreview = { index: i };
        this._picker.addPickable(pid, e.standee, { kind: 'row' });   // world 空间
        this._pickIds.push(pid);
      });
    }
    return this;
  }

  /** 宿主整体淡出系数（爬升/prep 显隐）：乘进立牌/影/名称的不透明度。 */
  setFade(v) { this._fade = v; }

  /** hover：index 或 null。 */
  setHover(index) {
    this._entries.forEach((e, i) => { e.liftT = (i === index) ? 1 : 0; });
  }

  static indexOfPickId(id) {
    const m = /^floorPreview:(\d+):/.exec(id ?? '');
    return m ? Number(m[1]) : null;
  }

  update(dt) {
    this._t += dt;
    const fade = this._fade;
    for (const e of this._entries) {
      // 入场：上浮 + 淡入（交错）
      const local = Math.min(1, Math.max(0, (this._t - e.index * ENTER_STAGGER) / ENTER_DUR));
      const ease = 1 - (1 - local) * (1 - local);
      e.mat.opacity = ease * fade;
      e.shadow.material.opacity = ease * 0.9 * fade;   // 影随入场淡入
      e.label.material.opacity = fade;                  // 名称随宿主整体淡出
      // hover 抬升
      e.lift += (e.liftT - e.lift) * Math.min(1, dt * 10);
      const enterOffset = (1 - ease) * -2.2;
      e.standee.position.y = enterOffset + e.lift * 0.9;
      e.mesh.scale.setScalar(1 + e.lift * 0.05);
    }
  }

  dispose() {
    this._unsubArt?.();
    this._clear();
    this.removeFromParent();
    this._gpu.dispose();
  }
}
