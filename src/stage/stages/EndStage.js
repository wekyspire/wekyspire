// EndStage：终局结算舞台（Three 层，与塔楼/战斗/房间并列的第四舞台）。
// 由 runController 在 gameStage='end' 时经幕间黑幕切入——
// 结算数据（击杀/金币/卡组/遗物）在 core 落成 run.stats 与 run 字段，Shell 装配成
// **视图对象**（纯数据）注入，本舞台不反查 core 注册表。
//
// 节拍：构造时全部件就位但透明 → startTally() 逐条亮出（标题 → 副题 → 讨伐清单
// 逐条 → 卡组/金币 → 遗物图标 → 再来一局），GSAP 补间，退场 dispose 统一杀。
// 文本走 TextBlockObject（bakeAutoLine 缺省烘焙）、按钮走 ButtonObject（bakeButtonFace
// 三态），与面板同一份 UI 语言。
import * as THREE from 'three';
import gsap from 'gsap';
import { TextBlockObject } from '../objects/TextBlockObject.js';
import { ButtonObject } from '../objects/ButtonObject.js';
import { Picker } from '../picker/Picker.js';
import { sharedRelicArtCache } from '../art/relicArt.js';
import { createArtTexture } from '../art/propArt.js';
import { GpuResourceScope, releaseGpuResource } from '../gpuResources.js';
import { buildEndVista } from '../scenes/endVista.js';

const KILLS_SHOW_MAX = 8;   // 讨伐清单至多逐条列 8 种，余者并入「另 K 种」
const RELICS_PER_ROW = 12;

export class EndStage {
  /**
   * @param {object} options
   *   view: { result:'victory'|'defeat', floor, totalFloors, kills:[{name,count}],
   *          deckCount, goldEarned, relics:[{id,name}], title, subtitle }
   *   onAction(action)：按钮语义出口（'restart'）
   */
  constructor({ view, onAction, onWeather }) {
    this._onWeather = onWeather;
    this.name = 'end';
    this.scene = new THREE.Scene();      // 天景留在世界层，结算内容在 UI 正交层
    this.uiScene = new THREE.Scene();
    this._view = view;
    this._onAction = onAction;
    this._picker = null;
    this._downHit = null;
    this._unsubTick = null;
    this._beats = [];        // 逐条结算的登场节拍 [{targets:[{mat,pos?}], delay}]
    this._tallied = false;
    this._relicArt = new GpuResourceScope('end:relics');
    this._relicIcons = [];   // 待惰性贴图的遗物图标 [{mesh, name}]
    this._disposables = [];
    this._content = new THREE.Group(); // 结算内容组：建完后按实际高度整体居中
    this.uiScene.add(this._content);

    this.scene.background = new THREE.Color(0x080f1e);
    this._buildContent();
    this._centerContent();
  }

  // ---- 内容搭建 ----

  /** 内容组整体居中：按实际高度把块中心对齐到取景心偏上（y=-4），顶不破 +38。 */
  _centerContent() {
    let top = -Infinity;
    let bottom = Infinity;
    for (const m of this._content.children) {
      const halfH = ((m.geometry?.parameters?.height ?? 1) * m.scale.y) / 2;
      top = Math.max(top, m.position.y + halfH);
      bottom = Math.min(bottom, m.position.y - halfH);
    }
    if (!Number.isFinite(top)) return;
    this._content.position.y = Math.min(-4 - (top + bottom) / 2, 38 - top);
  }

  _addText(text, { x = 0, y = 0, fontPx = 16, tint = '#d4dbe8' } = {}) {
    const t = new TextBlockObject({ fontPx, tint });
    t.setText(text);
    t.placeCenterTop(x, y);
    t.position.z = 0;
    this._content.add(t);
    this._disposables.push(t);
    return t;
  }

  _buildContent() {
    const v = this._view;
    const beats = this._beats;
    const push = (meshes, step) => {
      for (const m of [].concat(meshes)) {
        m.material.transparent = true;
        m.material.opacity = 0;
      }
      beats.push({ meshes: [].concat(meshes), step });
    };

    // 标题 / 副题
    const victory = v.result === 'victory';
    push(this._addText(v.title ?? (victory ? '登顶成功' : '倒在了塔中'),
      { y: 34, fontPx: 42, tint: victory ? '#f2f2f2' : '#ff8f88' }), 0.55);
    push(this._addText(v.subtitle ?? '', { y: 27.5, fontPx: 16, tint: '#8fa0bd' }), 0.30);

    // 分隔线
    const divider = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 0.14),
      new THREE.MeshBasicMaterial({ color: '#2a3648', transparent: true, fog: false }),
    );
    divider.position.set(0, 22.5, 0);
    this._content.add(divider);
    this._disposables.push(divider);
    push(divider, 0.22);

    // 整局数字先亮，讨伐只列常见的八种，遗物全部摆出，长局分两排。
    const kills = v.kills ?? [], relics = v.relics ?? [];
    const totalKills = kills.reduce((a, k) => a + k.count, 0);
    const stats = [
      ['讨伐', totalKills], ['获得金币', v.goldEarned ?? 0, '#ffd479'],
      ['卡组', v.deckCount ?? 0], ['遗物', relics.length],
    ];
    for (const [i, [label, n, tint = '#e0edfc']] of stats.entries()) {
      const x = (i - 1.5) * 12.8;
      push([
        this._addText(label, { x, y: 19.6, fontPx: 16, tint: '#9bacbf' }),
        this._addText(String(n), { x, y: 16.4, fontPx: 29, tint }),
      ], 0.11);
    }
    let y = 9.6;
    const shown = kills.slice(0, KILLS_SHOW_MAX), cols = shown.length > 4 ? 2 : 1;
    for (let i = 0; i < shown.length; i += cols) {
      const row = shown.slice(i, i + cols);
      push(row.map((k, j) => this._addText(`${k.name}  ×${k.count}`, {
        x: (j - (row.length - 1) / 2) * 21, y, fontPx: 17, tint: '#c2d1df',
      })), 0.145);
      y -= 3.7;
    }
    if (kills.length > KILLS_SHOW_MAX) {
      push(this._addText(`另有 ${kills.length - KILLS_SHOW_MAX} 种`, { y, fontPx: 15, tint: '#96a8c1' }), 0.14);
      y -= 3.7;
    }

    const perRow = relics.length > RELICS_PER_ROW ? Math.ceil(relics.length / 2) : RELICS_PER_ROW;
    const pitch = Math.min(5.8, 68 / perRow);
    y -= 4.2;
    for (let i = 0; i < relics.length; i += perRow) {
      const row = relics.slice(i, i + perRow);
      const icons = [];
      for (const [j, r] of row.entries()) {
        const icon = new THREE.Mesh(
          new THREE.PlaneGeometry(pitch * 0.83, pitch * 0.83),
          new THREE.MeshBasicMaterial({ color: '#232c3e', transparent: true, fog: false }),
        );
        icon.position.set((j - (row.length - 1) / 2) * pitch, y, 0);
        this._content.add(icon);
        this._disposables.push(icon);
        this._relicIcons.push({ mesh: icon, name: r.name });
        icons.push(icon);
      }
      push(icons, 0.22);
      y -= pitch;
    }
    // 再来一局
    const btn = new ButtonObject({ id: 'end:restart', width: 260, height: 62 });
    btn.setData({ label: '再来一局' });
    btn.placeCenter(0, Math.max(y - 4.1, -46));
    btn.position.z = 1;
    this._content.add(btn);
    this._disposables.push(btn);
    this._button = btn;
    push(btn, 0.4);
  }

  /**
   * 逐条结算登场（切幕揭幕后由宿主调用一次；重复调用幂等）。
   * 每条 = 透明度 0→1 + 上浮 1.4wu；讨伐清单节拍更密（陈列感）。
   */
  startTally() {
    if (this._tallied) return;
    this._tallied = true;
    let delay = 0.15;
    for (const beat of this._beats) {
      for (const m of beat.meshes) {
        const targetY = m.position.y;
        m.position.y = targetY - 1.4;
        gsap.to(m.material, { opacity: 1, duration: 0.32, delay, ease: 'power2.out' });
        gsap.to(m.position, { y: targetY, duration: 0.32, delay, ease: 'power2.out' });
      }
      delay += beat.step;
    }
  }

  // ---- 输入（仅此一颗按钮；Picker 契约与 MapStage 同构）----

  attachInput({ stageManager, bus }) {
    this._picker = new Picker({ stageManager, bus });
    if (this._button) this._picker.addPickable('end:restart', this._button, { kind: 'button', space: 'ui' });
  }

  detachInput() {
    this._picker?.removePickable?.('end:restart');
    this._picker = null;
    this._downHit = null;
  }

  handlePointerMove(x, y) {
    if (!this._picker) return;
    this.uiScene.updateMatrixWorld(true);
    const hit = this._picker.hover(x, y);
    this._button?.setHovered(hit?.id === 'end:restart');
  }

  handlePointerDown(x, y) {
    if (!this._picker) return;
    this.uiScene.updateMatrixWorld(true);
    this._downHit = this._picker.pick(x, y);
  }

  handlePointerUp(x, y) {
    if (!this._picker) return;
    this.uiScene.updateMatrixWorld(true);
    const hit = this._picker.pick(x, y);
    const down = this._downHit;
    this._downHit = null;
    if (hit?.id === 'end:restart' && down?.id === 'end:restart') this._onAction?.('restart');
  }

  // ---- 帧推进：遗物立绘惰性贴图（未就绪下一帧再试）----

  onEnter(manager) {
    if (!this._vista && manager?.camera && typeof document !== 'undefined') {
      this._vista = buildEndVista(this._view);
      this.scene.add(this._vista.group);
      this._vista.update(0, manager.camera);
    }
    this._unsubTick = manager?.onTick?.((dt) => {
      this._vista?.update(dt, manager.camera);
      if (this._vista) this._onWeather?.(this._vista.weather);
      for (const it of this._relicIcons) {
        if (it.done) continue;
        const tex = createArtTexture(sharedRelicArtCache.get(it.name), 160);
        if (!tex) continue;
        it.done = true;
        it.mesh.material.map = this._relicArt.own(tex);
        it.mesh.material.color.set('#ffffff');
        it.mesh.material.needsUpdate = true;
      }
    }) ?? null;
  }

  onExit() {
    this._unsubTick?.();
    this._unsubTick = null;
  }

  dispose() {
    this.onExit();
    this.detachInput();
    this._vista?.dispose();
    this._vista = null;
    for (const m of this._disposables) {
      gsap.killTweensOf(m.material);
      gsap.killTweensOf(m.position);
      if (typeof m.dispose === 'function') {
        m.dispose(); // 文字和按钮自行释放资源域
      } else {
        releaseGpuResource(m.geometry);
        // 其余仅有分隔线与图标。
        releaseGpuResource(m.material);
      }
    }
    this._disposables.length = 0;
    this._relicArt.dispose();
    this._relicIcons.length = 0;
    this._beats.length = 0;
  }
}
