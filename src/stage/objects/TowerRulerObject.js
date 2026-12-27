// TowerRulerObject：本章楼层刻度条（塔左缘、楼层牌右侧，Three.js uiScene）。
// 楼层身份 = towerLayout **静态编排**，**每层都有符号**
//（战斗层是少数派，符号是身份而非房层装饰；形谱与楼层预告共享 kindGlyphs 烘焙）。
// 事件层即使掷成了战斗/商店，标尺仍显示为事件房——掷取结果是到层才揭晓的内容，
// 不在路径图上提前泄露。刻度语言按 kind 驱动：Boss 最长 + 敌人红、
// 精英长、战斗中档（两者同为灰，只靠刻度长短区分）、房间类短 + 冷灰；
// 当前层 = 最长 HDR 白刻度（起辉）。
// 只列**本章**楼层（章长 18/13 由 layout 定）：楼层 1 在下、章末 Boss 在上；
// 条带顶部挂章号小标（一/二/三/四）。
// 滚动形式：条带窗口半高 WIN_H，滚轮/换层驱动 scroll（楼层单位的平滑游标）——
//   换层自动回中当前层；滚轮在本章内浏览。刻度随 |距窗口中心| 边缘渐隐。
// 交互：指针靠近标尺竖带 → 本章全部刻度弱显示（一览全章格局）；带内指针附近刻度
//   按距离 smooth-zoomin；hover 单根 → 强化 + 左侧冒泡框（Three 层烘焙件）报楼层身份。
// 跨层亮浪（同章内 arriveFloor 同拍）保留：亮头骑 scroll 游标，爬升 tween 途经即亮。
import * as THREE from 'three';
import gsap from 'gsap';
import { chapterOf, chapterStart, chapterLength, kindStaticOf, TOWER_TOTAL_FLOORS } from '../../core/run/towerLayout.js';
import { KIND_SEMANTICS, kindGlyphTexture, KIND_GLYPH_WU, floorGlyphKind } from './kindGlyphs.js';
import { UI_FONT, UI_FONT_BODY } from '../richtext/uiFont.js';
import { pinGpuResource, releaseGpuResource, replaceGpuResource } from '../gpuResources.js';
import { lerp } from 'three/src/math/MathUtils.js';

const LEN_CURRENT = 6.2;          // 当前层刻度长（wu；其余档位在 KIND_SEMANTICS.len）
// 当前层 HDR 基色（分量略过 bloom 阈值 1.45 起辉——uiScene 终段过 bloom 链；无辉光档退化为纯白）
const COL_CURRENT_HDR = [1.62, 1.78, 2.24];
const TICK_H = 0.4;              // 刻度线粗（wu；雪地背景上再细就消失）
const TICK_PLANE_H = TICK_H * 4;  // 刻度面片高（纹理上方是线、下方挂软阴影）
const OPACITY = { idle: 0.72, hover: 0.95, current: 0.98 };
const SPACING = 3.3;              // 刻度纵向间距（wu）
const WIN_H = 11;                 // 条带窗口半高（wu）：|局部 y| 超出即隐，边缘带渐隐
const EDGE_FADE = 2.4;            // 窗口边缘的渐隐带宽
// 指针临近：横向上只在刻度列附近生效（局部 x），纵向上 radius 内按距离平滑推放大
const PROX = { radius: 4.5, xIn: -16, xOut: 6, len: 0.55, speed: 12 };
// 总览（指针靠近标尺竖带）：本章全部刻度弱显示。竖带半高覆盖本章最大伸展，
//  hovered 根强化走既有 hov 通道；glyph 给独立下限（符号是总览的信息主体，线体可以比它弱）
const OVERVIEW = { v: 0.5, glyph: 0.62, yIn: 35, speed: 5 };
const UI_PX_PER_WU = 7.2;         // uiScene 100wu = 720p 视口高（烘焙 px → wu 换算）
const CHAPTER_NUMERALS = ['一', '二', '三', '四'];

const _smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// 刻度纹理（共享烘焙）：白线 + 线下软阴影——白刻度在雪地上靠这团影衬出
let _tickTex = null;
function tickTexture() {
  if (_tickTex) return _tickTex;
  const c = document.createElement('canvas');
  c.width = 32; c.height = 24;
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(6,8,14,0.9)';
  g.shadowBlur = 5;
  g.shadowOffsetY = 2.5;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 7, 32, 6);
  _tickTex = new THREE.CanvasTexture(c);
  _tickTex.colorSpace = THREE.SRGBColorSpace;
  pinGpuResource(_tickTex, 'towerRuler:tick');
  return _tickTex;
}

export class TowerRulerObject extends THREE.Group {
  constructor({ picker = null } = {}) {
    super();
    this.name = 'towerRuler';
    this._picker = picker;
    this._pickIds = [];
    this._floor = 1;
    this._total = TOWER_TOTAL_FLOORS;
    this._storyMode = false;
    this._chapter = -1;           // 当前章（0 起；变章重建刻度）
    this._ticks = [];             // { mesh, hit, glyph, floor, baseLen, len, zoom, bright, brightT, op }
    this._chapterMark = null;     // 章号小标（mesh + mat；随滚动逐帧对位）
    this._sweep = null;           // { from, to, head } 跨层亮浪（head 骑 scroll 游标）
    this._hoverFloor = null;
    this._pointer = null;         // 指针的 UI 世界坐标（null = 不在图上/被模态吞掉）
    this._overview = 0;           // 总览包络（0..1 平滑）：指针在标尺竖带内 → 全章弱显示
    this._scroll = 1;             // 窗口中心（楼层单位，平滑）
    this._scrollT = 1;            // 窗口中心目标（换层回中 / 滚轮浏览）
    this._anchorT = null;         // 条带锚点目标（UI 世界坐标，宿主每帧喂）
    // 冒泡框（hover 楼层身份）：右缘中心为原点——pop 时从刻度尖向左长出
    this._bubbleGeo = new THREE.PlaneGeometry(1, 1);
    this._bubbleGeo.translate(-0.5, 0, 0);
    this._bubbleMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    this._bubble = new THREE.Mesh(this._bubbleGeo, this._bubbleMat);
    this._bubble.visible = false;
    this._bubble.position.z = 1.2;
    this._bubbleFx = { k: 0 };    // pop 包络（gsap）
    this._bubbleKey = null;
    this._bubbleSize = { w: 1, h: 1, tail: 1 };
    this.add(this._bubble);
    this._geo = new THREE.PlaneGeometry(1, 1);   // 共享几何（长度走 scale.x）
    this.position.z = 6;
  }

  /** 该层 kind：恒读静态编排（事件层掷取结果不在路径图上显示）。 */
  _kindOf(f) {
    return floorGlyphKind(kindStaticOf(f), { floor: f, totalFloors: this._total, storyMode: this._storyMode });
  }

  setStoryMode(storyMode) {
    if (this._storyMode === !!storyMode) return;
    this._storyMode = !!storyMode;
    if (this._ticks.length) this._build();
  }

  /** 本章楼层区间 [lo, hi]（末章可能不满一章；章长由 towerLayout 定）。 */
  _chapterRange() {
    const ch = this._chapter;
    const lo = chapterStart(ch);
    return [lo, Math.min(lo + chapterLength(ch) - 1, this._total)];
  }

  /** 换/脱拾取器（舞台 attachInput/detachInput 时注入；重登记当前刻度）。 */
  attachPicker(picker) {
    for (const id of this._pickIds) this._picker?.removePickable(id);
    this._pickIds = [];
    this._picker = picker ?? null;
    if (this._picker) {
      for (const t of this._ticks) this._register(t);
    }
    return this;
  }

  _register(t) {
    const pid = `ruler:${t.floor}`;
    t.hit.userData.rulerFloor = t.floor;
    this._picker.addPickable(pid, t.hit, { kind: 'row', space: 'ui' });
    this._pickIds.push(pid);
  }

  /** 刻度局部 y（条带窗口中心为 0）：scroll 以楼层单位滑动。 */
  _yOf(f) { return (f - this._scroll) * SPACING; }

  _baseLenOf(f) { return KIND_SEMANTICS[this._kindOf(f)]?.len ?? 2.0; }
  _colOf(f) { return KIND_SEMANTICS[this._kindOf(f)]?.color ?? 0xc4c4c4; }

  /** 本章刻度全量重建（变章/首建/总数变）。 */
  _build() {
    for (const t of this._ticks) {
      this.remove(t.mesh, t.hit);
      releaseGpuResource(t.mesh.material);
      releaseGpuResource(t.hit.material);
      if (t.glyph) { this.remove(t.glyph); releaseGpuResource(t.glyph.material); } // 符号纹理是共享烘焙，只弃材质
    }
    this._ticks = [];
    if (this._chapterMark) {
      this.remove(this._chapterMark);
      releaseGpuResource(this._chapterMark.material.map);
      releaseGpuResource(this._chapterMark.material);
      this._chapterMark = null;
    }
    for (const id of this._pickIds) this._picker?.removePickable(id);
    this._pickIds = [];
    const [lo, hi] = this._chapterRange();
    for (let f = lo; f <= hi; f++) {
      const kind = this._kindOf(f);
      const mat = new THREE.MeshBasicMaterial({
        map: tickTexture(), color: this._colOf(f), transparent: true, opacity: 0, depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._geo, mat);
      const len = this._baseLenOf(f);
      // 刻度向右缘对齐（漂浮短线从右缘往左伸出）；面片中心上移一点让**线**（纹理上部）对准层位
      mesh.scale.set(len, TICK_PLANE_H, 1);
      mesh.position.set(-len / 2, this._yOf(f) + TICK_PLANE_H * (1 / 12), 0);
      this.add(mesh);
      // 加高加宽的隐形拾取带：可见线只有 ~2px 高，直接 pick 它太抠手
      const hit = new THREE.Mesh(
        this._geo,
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      );
      const hitW = LEN_CURRENT + 2.4;
      hit.scale.set(hitW, SPACING * 0.72, 1);
      hit.position.set(-hitW / 2 + 0.9, this._yOf(f), -0.5);
      this.add(hit);
      // 楼层身份符号：每层都有（符号 = 身份）；独立小面片挂线尖
      //（位置/明度逐帧随刻度同步，见 update）
      const tex = kindGlyphTexture(kind);
      const glyph = new THREE.Mesh(
        this._geo,
        new THREE.MeshBasicMaterial({
          ...(tex ? { map: tex } : { color: 0xffffff }),
          color: this._colOf(f), transparent: true, opacity: 0, depthWrite: false,
        }),
      );
      glyph.scale.set(KIND_GLYPH_WU, KIND_GLYPH_WU, 1);
      glyph.position.set(-len - 0.35 - KIND_GLYPH_WU / 2, mesh.position.y, 0.1);
      glyph.visible = false;
      this.add(glyph);
      const entry = { mesh, hit, glyph, floor: f, baseLen: len, len, zoom: 0, bright: 0, brightT: 0, op: 0 };
      this._ticks.push(entry);
      if (this._picker) this._register(entry);
    }
    // 章号小标：条带顶部（章末 Boss 之上），常显弱亮度、总览时随包络抬升
    const numeral = CHAPTER_NUMERALS[this._chapter] ?? String(this._chapter + 1);
    const c = document.createElement('canvas');
    const S = 3;
    c.width = 40 * S; c.height = 40 * S;
    const g = c.getContext('2d');
    g.font = `700 30px ${UI_FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(6,8,14,0.9)'; g.shadowBlur = 6; g.shadowOffsetY = 2.5;
    g.fillStyle = '#e8eef6';
    g.fillText(numeral, 20 * S, 21 * S);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this._chapterMark = new THREE.Mesh(this._geo, new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0.3, depthWrite: false,
    }));
    this._chapterMark.scale.set(4.2, 4.2, 1);
    this.add(this._chapterMark);
  }

  /**
   * 楼层推进：同章 animate=true 时从旧层扫亮浪到新层（arriveFloor 爬升同拍）；
   * 变章重建刻度并直落滚动位（跨章不播亮浪）。换层一律回中当前层（滚轮浏览态让位）。
   * defer = 爬升待播（战后换台先把塔摆到新层、相机还在旧层）：呈现按兵不动，
   *   当前层/亮浪/回中全留给 arriveFloor 的 animate 拍——静默预推进会吃掉亮浪
   *   （floor 已等 → animate 拍早退），且预收敛的 scroll 撞上爬升 tween 的绝对
   *   驱动 = 全条带瞬移跳变。变章重建不受 defer 约束（内容换了
   *   必须重排），但 scroll/当前层同样留给 animate 拍。
   */
  setFloor(floor, totalFloors, { animate = false, defer = false } = {}) {
    floor = Math.max(1, floor ?? 1);
    const resized = totalFloors && totalFloors !== this._total;
    if (resized) this._total = totalFloors;
    const ch = chapterOf(floor);
    if (resized || ch !== this._chapter || !this._ticks.length) {
      this._chapter = ch;
      this._build();
      if (!defer) {
        this._scroll = this._scrollT = floor;
        this._sweep = null;
        this._floor = floor;
      }
      return;
    }
    if (floor === this._floor) return;
    if (defer) return;
    if (animate) {
      this._sweep = { from: this._floor, to: floor, head: this._floor };
      this._floor = floor;
      this._scrollT = floor;   // scroll 由爬升 tween 逐帧直写（无 tween 兜底路径靠 dt·8 收敛）
    } else {
      // 直落（调试跳层/读档，走 snapCameraToFloor 核销）：无过渡
      this._floor = floor;
      this._scroll = this._scrollT = floor;
    }
  }

  /** hover 命中（MapStage 转发；null = 离开）。 */
  setHover(floor) {
    if (floor === this._hoverFloor) return;
    this._hoverFloor = floor;
    if (floor == null) this._hideBubble();
    else this._showBubble(floor);
  }

  /** 指针位置（UI 世界坐标；null = 移出/被模态吞掉）——附近刻度 smooth-zoomin 的驱动源。 */
  setPointer(pt) {
    this._pointer = pt ? { x: pt.x, y: pt.y } : null;
  }

  /** 滚轮浏览（宿主转发；指针悬在条带竖带内才生效）：本章区间内步进一页游标。 */
  addWheel(deltaY) {
    const [lo, hi] = this._chapterRange();
    this._scrollT = Math.min(hi, Math.max(lo, this._scrollT + Math.sign(deltaY)));
  }

  /** 滚动游标直写（爬升补间逐帧喂——当前值与目标同写，帧内平滑 lerp 自然空转）。 */
  setScrollFloat(v) {
    this._scroll = this._scrollT = v;
  }

  /** 指针（UI 世界坐标）是否落在条带竖带内（滚轮门控用）。 */
  containsPoint(pt) {
    const lx = pt.x - this.position.x, ly = pt.y - this.position.y;
    return lx > PROX.xIn && lx < PROX.xOut + 2 && Math.abs(ly) < WIN_H + 2;
  }

  /** 条带锚点（UI 世界坐标：塔左缘投影位，宿主每帧喂）——平滑跟随，首帧直落。 */
  setAnchor(x, y) {
    if (!this._anchorT) {
      this._anchorT = { x, y };
      this.position.set(x, y, this.position.z);
      return;
    }
    this._anchorT.x = x;
    this._anchorT.y = y;
  }

  /** 命中id → 楼层（Picker 的 pickId 是 `ruler:<f>`）。 */
  static floorOfPickId(id) {
    const m = /^ruler:(\d+)$/.exec(id ?? '');
    return m ? Number(m[1]) : null;
  }

  /** 该层身份的冒泡描述（KIND_SEMANTICS 单一事实源；hint 可空 = 不加第三行）。 */
  _descOf(f) {
    const sem = KIND_SEMANTICS[this._kindOf(f)];
    return sem
      ? { text: sem.label, hint: sem.hint, tint: `#${(sem.color & 0xffffff).toString(16).padStart(6, '0')}` }
      : { text: '未知楼层', hint: null, tint: '#8f9bb0' };
  }

  /** 冒泡框烘焙：深底扁平框 + 右侧小尾巴 + 两行（层号 / 身份）+ 可选第三行提示。整框一张纹理。 */
  _bakeBubble(f) {
    const key = `${f}:${f === this._floor ? 1 : 0}`;
    if (key === this._bubbleKey) return;
    this._bubbleKey = key;
    const S = 3, pad = 9, gap = 4, tailW = 7, tailH = 11;
    const l1 = `第 ${f} 层`;
    const { text: l2, hint: l3, tint } = this._descOf(f);
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const f1 = `${14}px ${UI_FONT}`, f2 = `${11.5}px ${UI_FONT_BODY}`, f3 = `${10.5}px ${UI_FONT_BODY}`;
    g.font = f1; const w1 = g.measureText(l1).width;
    g.font = f2; const w2 = g.measureText(l2).width;
    g.font = f3; const w3 = l3 ? g.measureText(l3).width : 0;
    const W = Math.ceil(Math.max(w1, w2, w3)) + pad * 2 + tailW;
    const H = Math.ceil(pad * 2 + 14 + gap + 11.5 + (l3 ? gap + 10.5 : 0));
    c.width = W * S; c.height = H * S;
    g.scale(S, S);
    const bw = W - tailW;
    g.beginPath();
    g.roundRect(0.5, 0.5, bw - 1, H - 1, 3);
    g.moveTo(bw - 1, H / 2 - tailH / 2);
    g.lineTo(W - 0.5, H / 2);
    g.lineTo(bw - 1, H / 2 + tailH / 2);
    g.closePath();
    g.fillStyle = 'rgba(9,13,20,0.85)';
    g.fill();
    g.strokeStyle = 'rgba(168,198,255,0.4)';
    g.lineWidth = 1;
    g.stroke();
    g.textBaseline = 'alphabetic';
    g.font = f1;
    g.fillStyle = '#f2f2f2';
    g.fillText(l1, pad, pad + 14 * 0.82);
    g.font = f2;
    g.fillStyle = tint;
    g.fillText(l2, pad, pad + 14 + gap + 11.5 * 0.82);
    if (l3) {
      g.font = f3;
      g.fillStyle = 'rgba(168,198,255,0.75)';
      g.fillText(l3, pad, pad + 14 + gap + 11.5 + gap + 10.5 * 0.82);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    replaceGpuResource(this._bubbleMat, 'map', tex);
    this._bubbleMat.needsUpdate = true;
    this._bubbleSize = { w: W / UI_PX_PER_WU, h: H / UI_PX_PER_WU, tail: tailW / UI_PX_PER_WU };
  }

  _showBubble(f) {
    this._bakeBubble(f);
    this._bubble.visible = true;
    this._placeBubble();
    gsap.to(this._bubbleFx, { k: 1, duration: 0.3, ease: 'back.out(1.8)', overwrite: 'auto' });
  }

  _hideBubble() {
    gsap.to(this._bubbleFx, {
      k: 0, duration: 0.14, ease: 'power1.in', overwrite: 'auto',
      onComplete: () => { if (this._bubbleFx.k === 0) this._bubble.visible = false; },
    });
  }

  /** 冒泡框位置：尾巴尖贴上 hover 刻度的**当前**（动画中的）线尖。 */
  _placeBubble() {
    const t = this._ticks.find(tk => tk.floor === this._hoverFloor);
    if (!t) return;
    this._bubble.position.set(-t.len - this._bubbleSize.tail - 0.45, this._yOf(this._hoverFloor), 1.2);
  }

  update(dt) {
    // 锚点平滑（塔左缘投影随相机/视差微动）
    if (this._anchorT) {
      this.position.x += (this._anchorT.x - this.position.x) * Math.min(1, dt * 10);
      this.position.y += (this._anchorT.y - this.position.y) * Math.min(1, dt * 10);
    }
    // 滚动游标平滑
    this._scroll += (this._scrollT - this._scroll) * Math.min(1, dt * 8);
    // 亮浪：head 骑 scroll 游标（爬升 tween 逐帧直写）——途经层随相机点亮，落定那拍
    // 目标层触发抵达闪光（head 若按固定速度自跑会与相机脱节：单层爬升开场即闪完）
    var currFloorSoft = this._floor;
    if (this._sweep) {
      const s = this._sweep;
      const dir = Math.sign(s.to - s.from) || 1;
      const lo = Math.min(s.from, s.to), hi = Math.max(s.from, s.to);
      s.head = Math.max(lo, Math.min(hi, this._scroll));
      // currFloorSoft：随相机推进的浮点楼层数，负责柔和的攀升动画
      currFloorSoft = s.head;
      const arrived = dir > 0 ? s.head >= s.to - 0.02 : s.head <= s.to + 0.02;
      // 落定帧目标层视同已过（arrived 的 epsilon 比「head 爬到 to」早两帧，不补吃不到脉冲）
      const headEff = arrived ? s.to : s.head;
      for (const t of this._ticks) {
        const passed = dir > 0
          ? (t.floor > s.from && t.floor <= Math.min(headEff, s.to))
          : (t.floor < s.from && t.floor >= Math.max(headEff, s.to));
        if (passed && t.brightT < 1) t.brightT = Math.max(t.brightT, 1);
      }
      if (arrived) this._sweep = null;
    }
    // 指针临近放大：只在刻度列横向邻域内生效，纵向按距离平滑衰减
    const p = this._pointer;
    const near = !!p
      && p.x - this.position.x > PROX.xIn && p.x - this.position.x < PROX.xOut
      && Math.abs(p.y - this.position.y) < WIN_H + 3;
    // 总览包络：同一横向竖带、纵向放宽到全章伸展范围——带内即弱显示本章全部刻度
    const ovT = (p && p.x - this.position.x > PROX.xIn && p.x - this.position.x < PROX.xOut
      && Math.abs(p.y - this.position.y) < OVERVIEW.yIn) ? 1 : 0;
    this._overview += (ovT - this._overview) * Math.min(1, dt * OVERVIEW.speed);
    for (const t of this._ticks) {
      const ty = this._yOf(t.floor);
      let zoomT = 0;
      if (near) {
        const k = Math.max(0, 1 - Math.abs(p.y - this.position.y - ty) / PROX.radius);
        zoomT = k * k * (3 - 2 * k);
      }
      t.zoom += (zoomT - t.zoom) * Math.min(1, dt * PROX.speed);
      const curT0 = Math.min(Math.abs(currFloorSoft - t.floor), 1.0);
      const curT = curT0 * curT0 * (3 - 2 * curT0);
      const hov = t.floor === this._hoverFloor;
      const grown = t.baseLen * (1 + PROX.len * t.zoom + (hov ? 0.45 : 0));
      const curLenTMin = lerp(LEN_CURRENT, t.baseLen, curT);
      const lenT = Math.max(curLenTMin, grown);
      t.len += (lenT - t.len) * Math.min(1, dt * 10);
      if (Math.abs(t.len - t.mesh.scale.x) > 0.005) {
        t.mesh.scale.x = t.len;
        t.mesh.position.x = -t.len / 2;
      }
      // 位置随滚动游标（每帧——滚动是连续量）
      const y = ty + TICK_PLANE_H * (1 / 12);
      if (Math.abs(y - t.mesh.position.y) > 0.001) t.mesh.position.y = y;
      if (Math.abs(ty - t.hit.position.y) > 0.001) t.hit.position.y = ty;
      // 明度合成：窗口边缘渐隐是基础包络；总览包络把全章刻度抬到弱显示下限；
      // 指针临近局部抬起；当前层保底可读（浏览态仍认得自己在哪）；hover 单根最强
      const edge = 1 - _smooth(WIN_H - EDGE_FADE, WIN_H, Math.abs(ty));
      let v = Math.max(edge, t.zoom * edge, this._overview * OVERVIEW.v);
      v = Math.max(v, lerp(0.6, 0, curT));  // 当前层的明度包络（越接近当前层下限越亮）
      if (hov) v = Math.max(v, 0.95);
      const curMinOpacity = lerp(OPACITY.current, OPACITY.idle, curT);
      const opT = Math.min(1, v) * Math.max(curMinOpacity, hov ? OPACITY.hover : OPACITY.idle);
      if (Math.abs(opT - t.op) > 0.002) {
        t.op += (opT - t.op) * Math.min(1, dt * 12);
        t.mesh.material.opacity = t.op;
      }
      t.mesh.visible = t.op > 0.003;
      // 亮度脉冲（亮浪途经）
      if (t.brightT > 0) {
        t.bright += (1 - t.bright) * Math.min(1, dt * 18);
        t.brightT = Math.max(0, t.brightT - dt * 1.4);
      } else if (t.bright > 0) {
        t.bright = Math.max(0, t.bright - dt * 2.2);
      }
      const cur = curT < 0.5;
      if (cur) {
        // 当前层：HDR 白（略过 bloom 阈值起辉）；亮浪途经再按 bright 加亮
        const c = t.mesh.material.color;
        c.setRGB(COL_CURRENT_HDR[0], COL_CURRENT_HDR[1], COL_CURRENT_HDR[2]);
        if (t.bright > 0.003) c.multiplyScalar(1 + t.bright * 0.9);
      } else if (t.bright > 0.003) {
        const base = new THREE.Color(this._colOf(t.floor));
        const white = new THREE.Color(0xffffff);
        t.mesh.material.color.copy(base).lerp(white, t.bright * 0.85);
      } else {
        t.mesh.material.color.set(this._colOf(t.floor));
      }
      // 楼层身份符号逐帧跟随：线尖位置 + 明度 + 色（HDR/亮浪与线体同源）；
      // 总览下符号给独立下限——符号是总览的信息主体，线体可以比它弱
      if (t.glyph) {
        t.glyph.position.x = -t.len - 0.35 - t.glyph.scale.x / 2;
        t.glyph.position.y = t.mesh.position.y + TICK_PLANE_H / 12; // 对齐线体（纹理上部）
        t.glyph.material.opacity = Math.max(t.op, this._overview * OVERVIEW.glyph);
        t.glyph.material.color.copy(t.mesh.material.color);
        t.glyph.visible = t.mesh.visible;
      }
    }
    // 章号小标：骑本章顶刻度上方，随滚动对位；亮度走「基础弱显 + 总览抬升」
    if (this._chapterMark) {
      const [, hi] = this._chapterRange();
      this._chapterMark.position.set(-2.4, this._yOf(hi + 0.9), 0);
      this._chapterMark.material.opacity = 0.3 + this._overview * 0.45;
      this._chapterMark.visible = this._chapterMark.material.opacity > 0.01;
    }
    // 冒泡框：pop 包络 → 缩放/透明度；跟随 hover 刻度线尖
    if (this._bubble.visible) {
      const k = this._bubbleFx.k;
      const s = 0.85 + 0.15 * k;
      this._bubble.scale.set(this._bubbleSize.w * s, this._bubbleSize.h * s, 1);
      this._bubbleMat.opacity = k;
      this._placeBubble();
    }
  }

  dispose() {
    for (const id of this._pickIds) this._picker?.removePickable(id);
    this._pickIds = [];
    gsap.killTweensOf(this._bubbleFx);
    for (const t of this._ticks) {
      this.remove(t.mesh, t.hit);
      releaseGpuResource(t.mesh.material);
      releaseGpuResource(t.hit.material);
      if (t.glyph) { this.remove(t.glyph); releaseGpuResource(t.glyph.material); }
    }
    this._ticks = [];
    if (this._chapterMark) {
      this.remove(this._chapterMark);
      releaseGpuResource(this._chapterMark.material.map);
      releaseGpuResource(this._chapterMark.material);
      this._chapterMark = null;
    }
    // 命中区和带图标的刻度共用一份几何。前者先画时，原生回收可能遗漏后者的 UV。
    releaseGpuResource(this._geo);
    releaseGpuResource(this._bubbleGeo);
    releaseGpuResource(this._bubbleMat.map);
    releaseGpuResource(this._bubbleMat);
  }
}
