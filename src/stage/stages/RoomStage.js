// RoomStage：**场景式休息房**（如赌厅 casino / 老虎机房）。
//
// 与塔楼层（MapStage）/战斗层（BattleStage）并列的第三个舞台：由 runController 在
// `gameStage === 'room'` 且该房间有休息房配方时，经 **cutscene 幕间黑幕** 切进来
// （`restRecipeFor(roomType)` 给配方；无配方的房间继续用塔楼层 + 占位面板）。
//
// 全景里点机器或头顶名牌，镜头推近后在屏幕下沿操作。右下角随镜头切换返回和继续。
// 只在全景离房，具体结算和切幕由宿主响应 leaveRoom 意图。
//
// 数据边界：本舞台**不读 run 状态**——面板走 `setPanel(snap)`
// 下行快照、点击走 `setPanelIntentHandler` 上行意图、状态栏走 `setStatus`。机器 rig 的输入
// 只有"后端已定的结果"（拉杆落面/档位），rig 自己完成动画，播完回执 playSlotSpin 的完成回调。
//
// **机器逻辑按机器放在 `stage/machines/`**（老虎机/售货机/银行机/合并房陈设各一个模块）：
// 本舞台只做通用舞台机制（相机聚焦机械/浮标/面板停靠/拾取主干/状态栏/逐帧骨架），
// 不认识任何具体机器——**加新机器只改 machines/**（加一个模块文件 + 在 machines/index.js 登记一行）。

import * as THREE from 'three';
import { getScene } from '../scenes/index.js';
import { FLOOR_Y } from '../scenes/rooms/walls.js';
import { disposeObject3DResources } from '../gpuResources.js';
import { PanelObject, PANEL_ABOVE_Z } from '../objects/PanelObject.js';
import { ContinueButtonObject } from '../objects/ContinueButtonObject.js';
import { MachineMarkerObject } from '../objects/MachineMarkerObject.js';
import { ButtonObject } from '../objects/ButtonObject.js';
import { PlayerStatusObject, PLAYER_STATUS_POS } from '../objects/PlayerStatusObject.js';
import { DeckChipObject, isDeckChipHit } from '../objects/DeckChipObject.js';
import { TopResourceBarObject } from '../objects/TopResourceBarObject.js';
import { BubbleLayer } from '../objects/BubbleLayer.js';
import { createStagePickerKit } from '../stagePickerKit.js';
import { installPanelHost } from '../panelHost.js';
import { MACHINE_FACTORIES } from '../machines/index.js';
import { PANEL_BUILDERS } from '../panels/index.js';
import { Picker } from '../picker/Picker.js';
import { renderRichTextBlock } from '../richtext/texture.js';
import { makeCardFaceBaker } from '../richtext/cardFaceDefaults.js';
import { sharedCardArtCache } from '../art/cardArtCache.js';
import { bakeAutoLine } from '../objects/textBakers.js';
import { sharedUnitArtCache } from '../art/unitArt.js';
import { createCampPerformance } from '../scenes/interactive/campPerformance.js';
import { createRoomUnits } from './roomUnits.js';
import { WORLD_HEIGHT, UI_CAMERA_LOOK_AT_Y } from '../StageManager.js';
import { Cast } from '../fx/cast.js';
import { createNotifyHub } from '../fx/notify.js';
import { runScript } from '../fx/script.js';

const HALF_UI_W = ((WORLD_HEIGHT * 16) / 9) / 2;

// 聚焦机位处方（**点物件先推近，推到位再显示它的操纵 UI**）：
// fracH = 物件占可视高比例；bottom = 物件底边离屏底的比例（其余下沿留给停靠面板）；
// pad = 横向装得下时的余量。距离与视轴下移都由这几个比例**反解**（不手调 margin）。
// 默认一套适用所有尺寸（距离自适应），个别物件要贴脸/退远时由**机器模块的 focusOf** 覆盖。
const FOCUS_DEFAULT = { fracH: 0.50, bottom: 0.46, pad: 0.92 };

const ZOOM_SECONDS = 0.4;   // 推近/拉远的补间时长（秒）
// 「继续前进」按钮：右下角——避开下沿停靠面板（面板宽 62 wu、居中），故放最右侧
const CONTINUE_POS = { x: HALF_UI_W - 16, y: UI_CAMERA_LOOK_AT_Y - 30 };

export class RoomStage {
  /**
   * @param {object} options
   *   recipe: 休息房配方 id
   *   seed:   场景种子（同层同房稳定重建）
   *   stageManager: 舞台管理器（建 Picker 与体积光 composer）
   *   snap:   房间面板快照（panelSnapshot 的 room 快照；可后补 setPanel）
   *   units:  房间活物开关 { remi }（瑞米在场 = 故事模式且未被击退）
   *   bus: 事件总线（拾取器 tooltip 出口）
   *
   * 与 BattleStage 同律：**自己建 Picker**（App.vue 只给 mapStage 注入输入通道，
   * 战斗/房间舞台各自持有自己的拾取器）。
   */
  constructor({ recipe, seed, floor = null, stageManager, snap = null, units = null, bus = null, sounds = null } = {}) {
    this.name = 'room';
    this.recipe = recipe;
    this.scene = new THREE.Scene();
    this.uiScene = new THREE.Scene();
    this._sm = stageManager;
    this._snap = snap;
    this._onIntent = null;
    this._runSequencer = null;  // run 级动画队列（runController 后置注入：得卡演出指令化）
    this._grantBusy = false;    // 「择卡得卡」演出进行中：吞掉点击（见 _activate/_onPanelAction）
    this._picker = null;
    this._bus = bus;
    this._sounds = sounds;
    this._panel = null;          // 下沿停靠的机器操作面板（惰性建）
    this._panelKind = null;      // 当前面板对应的机器（null = 收起）
    this._stagePanel = null;     // 阶段级模态面板（非 room 快照，如房内进阶面板；见 setPanel）
    this._stagePanelKind = null;
    this._stageSnap = null;
    this._stagePanelUi = null;   // 阶段面板本地交互态（勾选缓冲）
    this._focused = null;        // 聚焦的机器名
    this._onMachineFocus = null; // 机器聚焦监听（Shell 后置注入：篝火推近增音等表现侧反馈）
    this._hoverName = null;      // 当前 hover 的交互物名（聚焦时恒 null，见 handlePointerMove）
    this._downHit = null;
    this._t = 0;
    this._camTween = null;   // { from, to, t, dur, then }：推近/拉远的机位补间
    this._unsubTick = null;

    // fx 门面地基：命名寻址 + notify 分发——房间 cutscene 剧本
    // 经 cast('prop:<名字>') 拿机器/陈设句柄；带 behaviors 的道具经 notify 被动响应
    this._cast = new Cast();
    this._notifyHub = createNotifyHub({ cast: this._cast });
    this.notify = this._notifyHub.notify;
    this._fxScripts = new Set(); // 在途剧本协程（dispose 统一 kill）
    this._fxDisposeHooks = new Set(); // 舞台寿命钩子（剧本常驻效果收尾，dispose 统一回调）

    // ---- 3D 房间（PCG 配方；与战斗房同一 composeRoom 契约）----
    this._sceneDef = getScene(`pcg:${recipe}`, seed, { towerFloor: floor });
    this._room = this._sceneDef.build3D();
    this.scene.add(this._room.group);
    const fogDef = this._room.recipe.fog;
    this.scene.fog = fogDef
      ? new THREE.Fog(fogDef.color, fogDef.near, fogDef.far)
      : new THREE.Fog(0x060a14, 165, 310);
    for (const n of this._room.notifiables) {
      this._cast.register(`prop:${n.name}`, n);
    }
    this.renderView = stageManager?.createRoomView(this.scene, this._room);

    // ---- 机器 rig + 头顶浮标（可点：浮标比机器大得多，远景也点得中）----
    this._rigs = new Map();      // name -> rig
    this._markers = [];          // { name, entry, marker(箭头), hover }

    // ---- 房间活物：骑士常驻立牌（无血条）+ 瑞米在场游荡 ----
    // 单位指令通道（后端驱动）：core 事件 → presenter → runController → roomUnitCommand，
    // 与 cutscene 的 unit 步骤共用（见 stages/roomUnits.js 头注）。
    // 立牌素材缓存：应用级共享单例（到图后补挂，见下方 onLoad 订阅）
    this._unitArt = sharedUnitArtCache;
    this._camp = createCampPerformance({
      room: this._room, scene: this.scene, manager: stageManager, view: this.renderView, sounds,
    });
    this._roomUnits = createRoomUnits({
      room: this._room, seed, sounds, notify: this.notify,
      scene: this.scene,
      unitArt: this._unitArt,
      remi: !!units?.remi,
      sword: !!units?.sword,
    });
    // ---- 机器模块（machines/：每台机器的 rig/取景/面板/拾取/演出/义务门都归它的模块）----
    // RoomStage 只做通用舞台机制；加新机器 = machines/index.js 登记一行。
    // ctx 全部箭头晚绑定（与 runController 拆域同律）：模块构造时舞台可能还没就位（无 picker/无相机）。
    const machineCtx = {
      snap: () => this._snap,
      room: () => this._room,
      sceneDef: () => this._sceneDef,
      picker: () => this._picker,
      bubbles: () => this._bubbles,
      camera: () => this._sm?.camera ?? null,
      sm: () => this._sm,
      markers: () => this._markers,
      rigs: () => this._rigs,
      focused: () => this._focused,
      panelKind: () => this._panelKind,
      recipe: this.recipe,
      intent: (a) => this._onIntent?.(a),
      focusMachine: (n) => this._focusMachine(n),
      focusPoseFor: (n) => this._focusPoseFor(n),
      openPanel: (n) => this._openPanel(n),
      startCamTween: (to, dur, then) => this._startCamTween(to, dur, then),
      entryOf: (name) => this._markers.find(m => m.name === name)?.entry ?? null,
      addPickable: (id, obj, opts) => { if (this._picker) this._picker.addPickable(id, obj, opts); },
      removePickable: (id) => this._picker?.removePickable(id),
      uiAnchorOf: (e, l) => this._uiAnchorOf(e, l),
      midAnchorOf: (e, l) => this._midAnchorOf(e, l),
      addInteractive: (name, entry) => this._addInteractive(name, entry),
    };
    this._machines = MACHINE_FACTORIES.map(f => f(machineCtx));
    this._moduleOfKind = {};     // entry.kind -> 机器模块（rig 创建/取景/面板归口）
    for (const m of this._machines) for (const k of m.kinds ?? []) this._moduleOfKind[k] = m;
    this._buildInteractives();

    // ---- UI：状态栏 + 顶端资源行 + 继续前进按钮 ----
    this._bakeLabel = makeBakeLabel();
    // 卡面烘焙（与战场/塔楼层同源）：**全屏选卡界面也必须拿到它**——漏传的症状是
    // "候选卡一张都看不到、但 hover 预览正常"（预览走 tooltip 的 DOM 卡面，不经过这里）。
    // 面板与选卡界面共用这一份。
    this._bakeFace = makeCardFaceBaker({ cardArt: sharedCardArtCache, unitArt: this._unitArt });
    // 全屏选卡/选遗物界面 + 获得物特写：三舞台共用套件（stagePickerKit.js）——
    // 与塔楼层/战斗层是**同一份实现**。
    // ⚠ 必须在 `_bakeFace` 就位之后建（卡面烘焙是按值传进去的，早建会让候选卡面隐身）；
    // bus 传 getter：套件的界面惰性创建，创建时现取总线（三舞台同一写法）。
    this._pickerKit = createStagePickerKit({
      sound: sounds?.play,
      particleContext: () => ({ manager: this._sm, view: this.renderView }),
      uiScene: this.uiScene,
      getPicker: () => this._picker,
      bakeFace: this._bakeFace,
      bus: () => this._bus,
      onIntent: (a) => this._onIntent?.(a),
      getSequencer: () => this._runSequencer,
      getAnchor: () => this._deckAnchor(),
    });
    const mkBake = this._bakeLabel;
    this._statusBar = new PlayerStatusObject({ unitArt: this._unitArt });
    this._statusBar.position.set(PLAYER_STATUS_POS.x, PLAYER_STATUS_POS.y, PLAYER_STATUS_POS.z);
    this.uiScene.add(this._statusBar);
    // 状态栏自行订阅头像加载，这里只补房间里的立绘。
    this._unsubUnitArt = this._unitArt.addOnLoad(() => this._roomUnits.refreshArt());
    // 卡图晚到重烘（与战场/塔楼层同语言）：房间面板（训练四选一等）与全屏选卡的
    // 候选卡都不在卡组里、没有战斗预热，首拍常是无图占位——不订阅就永远空白。
    // 每图一通知，用脏标记合批成一拍。
    {
      let dirty = false;
      this._unsubCardArt = sharedCardArtCache.addOnLoad(() => {
        if (dirty) return;
        dirty = true;
        setTimeout(() => {
          dirty = false;
          this._panel?.rebakeCards?.();
          this._stagePanel?.rebakeCards?.();
          this._pickerKit?.rebakeCards?.();
        }, 50);
      });
    }
    this._topBar = new TopResourceBarObject({ bakeLabel: mkBake });
    this.uiScene.add(this._topBar);
    this._bubbles = new BubbleLayer();   // 角色/物件的说话·思索泡泡（提示用，如"还没挑卡"）
    this.uiScene.add(this._bubbles);
    this._continue = new ContinueButtonObject();
    this._continue.position.set(CONTINUE_POS.x, CONTINUE_POS.y, PANEL_ABOVE_Z + 2);
    this._continue.setEnabled(true);   // 拾取登记在构造尾的 _registerPickables
    this._back = new ButtonObject({ id: 'room:back', width: 170, height: 64 });
    this._back.setData({ label: '返回' });
    this._back.position.copy(this._continue.position);
    this._back.visible = false;
    this.uiScene.add(this._continue, this._back);
    // 「卡组」chip（build 画廊入口）：顶栏右端槽位（摆位由 TopResourceBarObject 下发）。
    // z 压过一切模态层 → 机器聚焦/停靠面板/全屏选卡/画廊开着时也能按；点击走意图上行
    // （deckViewToggle）。计数经 setStatus（编排器 syncMapStatus 下发）。
    this._deckChip = new DeckChipObject();
    this._topBar.attachDeckChip(this._deckChip);
    this.uiScene.add(this._deckChip);

    if (stageManager) this._picker = new Picker({ stageManager, bus });
    if (snap) this.setPanel(snap);
    this._registerPickables();   // 机器/浮标/继续按钮先登记（面板的按钮随面板建时登记）

    // 黑幕期间的首帧在房间目标上预热整房管线。画牌和转轮纹理解码晚于建房，
    // 分两拍补传，避免异步遍历已拆除的房间。
    this._warmTimers = [];
    if (stageManager?.warmTexture) {
      const warmTextures = () => {
        if (!this._warmTimers || stageManager.renderFailure) return;
        try {
          const seen = new Set();
          this.scene.traverse((o) => {
            const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
            for (const m of mats) {
              const t = m?.map;
              if (t?.image && !seen.has(t)) { seen.add(t); stageManager.warmTexture(t); }
            }
          });
        } catch { /* 场景拆除竞态：跳过即可 */ }
      };
      this._warmTimers.push(setTimeout(warmTextures, 400), setTimeout(warmTextures, 1200));
    }
  }

  // ================= 对外 API（与 MapStage 同名同义，宿主代码可共用）=================

  /**
   * 通用单位指令（后端驱动/cutscene 共用）：{unit, op:'moveTo'|'pose'|'face'|'wander', ...}。
   * 描述符可序列化（直播回放可直接重放）；返回 Promise（moveTo 等到达）。
   */
  roomUnitCommand(cmd) { return this._roomUnits?.command(cmd) ?? Promise.resolve(); }
  get roomUnitBusy() { return this._roomUnits?.busy ?? false; }

  /** 得卡演出的收编锚点：玩家状态栏（房间里没有牌库图标，卡收向"玩家"即入组）。 */
  _deckAnchor() { return { x: PLAYER_STATUS_POS.x + 10, y: PLAYER_STATUS_POS.y, z: PLAYER_STATUS_POS.z }; }

  /** 房间面板快照下行（notify 每次都推）：存下 + 按需重绘已打开的机器面板。 */
  setPanel(snap) {
    // 非 room 快照 = **阶段级模态面板**（如房内进阶的维度突破面板：
    // beginTraining 达标即切 'ascension'，进阶在房间舞台上播，快照 kind 变 'ascension'）。
    // 以 PANEL_BUILDERS 模态托管（与 MapStage 同一 builder 表）；kind 变化自然拆装。
    if (!snap || snap.kind !== 'room') {
      this._snap = null;
      if (snap) this._setStagePanel(snap);
      else this._removeStagePanel();
      return;
    }
    // ⚠ 房间快照只重绘**已打开的机器面板**：离房时编排器会先推一份新阶段的快照（prep/…），
    // 那一份走上面的模态分支拆掉；这里若照单全收机器面板，已打开的面板会用错快照重绘一次
    // （症状是"点继续后营地 UI 突变了一下"——那一帧正是营地面板拿 prep 快照重绘的结果，
    // 随后才被幕间黑幕盖住）。
    this._removeStagePanel();
    // 只在成功扣款的一拍让机关应答。初次同步、免费拉杆和买不起都不响。
    if (snap.room === 'shop' && this._focused && snap.money < this._snap?.money) {
      const at = this._room.interactives.get(this._focused);
      if (at) this.notify('paid', { at });
    }
    this._snap = snap;
    const fire = this._room?.campfire;
    if (snap.camp?.used && fire && !fire.spent) {
      if (this._focused === 'camp') this._roomUnits.rest(() => this._camp?.rest());
      fire.extinguish(this._focused !== 'camp');
      if (snap.room === 'campTraining') fire.done.then(() => {
        if (this._room?.campfire === fire && this._focused === 'camp') this.backToRoom();
      });
    }
    if (this._panelKind) this._renderPanel();
    for (const m of this._machines) m.sync?.(snap);   // 各机器按快照同步（spin/货架/屏幕/恶魔起止）
  }

  // ---- 阶段级模态面板（非 room 快照：房内进阶面板等；对齐 MapStage.setPanel 的托管口径）----

  _setStagePanel(snap) {
    const entry = PANEL_BUILDERS[snap.kind];
    if (!entry) { this._removeStagePanel(); return; }
    if (!this._stagePanel || this._stagePanelKind !== snap.kind) {
      this._removeStagePanel();
      this._picker?.clearHover();
      this._stagePanelUi = { selected: new Set() }; // 换面板 = 清空面板本地交互态（勾选缓冲）
      this._stagePanel = new PanelObject({
        form: entry.form,
        onIntent: (a, info) => this._onPanelAction(a, info),
        bakeFace: this._bakeFace,
        overrideOpacity: 0
      });
      this._stagePanelKind = snap.kind;
      this.uiScene.add(this._stagePanel);
    }
    this._stageSnap = snap;
    this._stagePanel.setWidgets(snap.kind, entry.build(snap, { selected: this._stagePanelUi.selected }));
    this._stagePanel.attachPicker(this._picker);
  }

  _removeStagePanel() {
    if (!this._stagePanel) return;
    this.uiScene.remove(this._stagePanel);
    this._stagePanel.dispose();
    this._stagePanel = null;
    this._stagePanelKind = null;
    this._stageSnap = null;
    this._stagePanelUi = null;
  }

  /** 状态栏（与塔楼层同物同位，编排器每次阶段迁移后推）。 */
  setStatus({ ap, apMax, mana, manaMax, money = null, hp = null, maxHp = null, relics = null, remi = null, deckCount = null }) {
    this._statusBar.apCoin.setValue(ap, apMax);
    this._statusBar.manaCrystal.setValue(mana, manaMax);
    if (money !== null) this._topBar.setMoney(money);
    if (hp != null && maxHp != null) this._statusBar.setPlayerHp(hp, maxHp);
    if (relics) this._topBar.setRelics(relics);
    if (remi) this._statusBar.setRemi(remi);
    if (remi?.present) this._roomUnits?.rejoin();
    if (deckCount != null) this._deckChip.setCount(deckCount);
  }

  /** 机器聚焦监听注入（name, entry）：推近/拉远的表观侧反馈（篝火增音）。 */
  setMachineFocusListener(fn) { this._onMachineFocus = fn ?? null; }
  get rigs() { return this._rigs; }

  // ================= 输入 =================

  handlePointerMove(x, y) {
    if (!this._picker) return;
    this.uiScene.updateMatrixWorld(true);
    const hit = this._picker.hover(x, y, h => {
      if (isDeckChipHit(h)) return true;
      if (this._pickerKit.uiBusy) return this._pickerKit.ownsHit(h);
      if (this._stagePanel) return this._stagePanel.ownsHit(h);
      return !this._camTween;
    });
    this._deckChip.setHovered(isDeckChipHit(hit)); // chip 在模态层之上：路由前先同步
    if (this._pickerKit.routeHover(hit, x, y)) return;   // 特写吞掉 hover / 全屏界面接管
    // 阶段级模态面板（房内进阶面板等）在台：hover 全归它，机器/浮标/继续键/停靠面板
    // 一律不亮——模态语义（若不路由给它，阶段面板收不到 hover/click）。
    if (this._stagePanel) {
      this._hoverName = null;
      for (const [, rig] of this._rigs) rig.setHover?.(false);
      for (const m of this._markers) m.hover = false;
      this._continue.setHovered(false);
      this._panel?.onHover?.(null);
      this._stagePanel.onHover?.(hit);
      return;
    }
    // 各机器的吞掉型 hover（安慰奖演出中只认两件货）
    for (const m of this._machines) if (m.handleHover?.(hit)) return;
    // 恶魔 roll 选择阶段：转轮自己的 tooltip token 由 Picker 发（此处不吞 hover）
    const name = this._focused ? null : this._machineOf(hit);
    // zoom-in（已聚焦某台）期间不响应 hover：hover 放大/提亮是**全景下的可交互暗示**
    // （"这东西能点"），推近之后玩家已经在跟它交互了，再跟着鼠标缩放只会让人以为画面在抖。
    // 故聚焦时统一喂 null，机器 rig 与浮标都不进入 hover 态。
    this._hoverName = name;
    for (const [n, rig] of this._rigs) rig.setHover?.(n === name);
    for (const m of this._markers) m.hover = (m.name === name);   // 悬停时点亮箭头
    // 各机器的通知型 hover（售货机商品卡：悬停抬起 + 盘子提亮；下标全局唯一，各 rig 只认自己的）
    for (const m of this._machines) m.hover?.(hit);
    this._continue.setHovered(hit?.id === this._continue.pickId);
    this._back.setHovered(hit?.id === this._back.pickId);
    this._panel?.onHover?.(hit);   // 面板按钮/卡面 hover（缺席 = 无面板）
  }

  handlePointerDown(x, y) {
    if (!this._picker) return;
    this.uiScene.updateMatrixWorld(true);
    this._downHit = this._camTween ? null : this._picker.pick(x, y);
    this._pickerKit.routePointerDown?.(this._downHit, x, y);   // 滚动条拖拽从按下开始
    if (this._downHit?.id === this._continue.pickId) this._continue.setPressed(true);
  }

  handlePointerUp(x, y) {
    if (!this._picker) return;
    this.uiScene.updateMatrixWorld(true);
    this._continue.setPressed(false);
    const hit = this._picker.pick(x, y);
    const down = this._downHit;
    this._downHit = null;
    // 「卡组」chip：最高层常驻入口——先于机器/模态路由（机器聚焦/面板/选卡/画廊开着也能按）
    if (!this._pickerKit.isClick(down, hit) || this._camTween) return;
    if (isDeckChipHit(hit)) { this._onIntent?.({ action: 'deckViewToggle' }); return; }
    // 各机器的 pointerUp 点选（先于面板路由）：安慰奖演出中选一件货
    if (this._pickerKit.routeClick(hit)) return;   // 特写点任意处退出 / 全屏界面接管
    // 阶段级模态面板在台：一切点击归它——未命中的落点被背板吞掉，不落到机器/停靠面板/
    // 相机聚焦（模态期间点空白不得收面板拉远镜头）。
    if (this._stagePanel) {
      this._stagePanel.onClick?.(hit);
      return;
    }
    for (const m of this._machines) if (m.handlePointerUp?.(hit)) return;
    this._activate(hit);
  }

  onEnter(manager) {
    this._sm = manager;
    manager.restoreBaseCamera?.();   // 接手时先回基准机位（上一舞台可能留下变形取景）
    const pose = this._basePose();
    if (pose) {
      manager.camera.position.copy(pose.position);
      manager.camera.quaternion.copy(pose.quaternion);
      manager.camera.updateMatrixWorld();
    }
    this._unsubTick = manager.onTick((dt) => this._tick(dt));
  }

  onExit() {
    this._roomUnits?.cancel();
    this._sounds?.dispose();
    this._unsubTick?.();
    this._unsubTick = null;
    for (const m of this._machines) m.onExit?.();   // 各机器停掉自己的定时器/演出
    this._camTween = null;
    clearTimeout(this._camFuse);
    this._camFuse = null;
    this._sm?.restoreBaseCamera?.();   // 借过机位必须还：否则塔楼层带着推近的取景
    this._sm = null;   // 一次性：dispose 会再走 onExit，已退场的舞台不得再碰共享相机
    this._focused = null;
    this._panelKind = null;
    this._removePanel();
  }

  dispose() {
    this.onExit();
    for (const t of this._warmTimers ?? []) clearTimeout(t);   // 未触发的预热拍随舞台拆除作废
    this._warmTimers = null;
    this._unsubUnitArt?.();
    this._unsubUnitArt = null;
    this._camp?.dispose();
    this._camp = null;
    this._roomUnits?.dispose();
    this._roomUnits = null;
    this._unsubCardArt?.();
    this._unsubCardArt = null;
    this.renderView?.dispose();
    this.renderView = null;
    this._room?.dispose();
    this._room = null;
    this._bubbles.dispose();
    for (const m of this._machines) m.dispose?.();   // 各机器收尾（onExit 已调过，模块自身幂等）
    this._continue.dispose();
    this._back.dispose();
    this._deckChip.dispose();    // 卡组 chip（纹理随父级销毁）
    this._pickerKit.dispose();   // 选卡/选遗物/特写（未创建的实例无事发生）
    this._removePanel();
    this._removeStagePanel();
    for (const m of this._markers) m.marker?.dispose?.();
    this._statusBar.dispose();
    this._topBar.dispose();
    this._markers = [];
    this._rigs.clear();
    for (const h of this._fxScripts) h.kill(); // 在途剧本协程统一取消
    this._fxScripts.clear();
    for (const fn of this._fxDisposeHooks) { try { fn(); } catch (_) {} } // 剧本常驻效果收尾
    this._fxDisposeHooks.clear();
    this._notifyHub.dispose();     // 道具在途行为补间收尾（先于 cast 清空）
    this._cast.clear();
    // 兜底清扫：两棵场景树里残留的几何/材质/贴图统一延迟回收。
    disposeObject3DResources(this.uiScene, { detach: false, label: 'roomUi' });
    disposeObject3DResources(this.scene, { detach: false, label: 'roomSceneAll' });
  }

  // ================= 内部：场景与机器 =================

  // fx 服务门面（cutscene 'fx' step 的统一入口）：房间剧本可拿 cast/camera/notify
  // 与剧本运行器；房间无粒子池与震屏（战斗专属），剧本写法需相应退让
  fxServices() {
    return {
      cast: this._cast,
      // 单位指令（cutscene 'unit' 步骤走这里；与编排器调 RoomStage.roomUnitCommand 是同一条通道）
      unitCommand: (cmd) => this.roomUnitCommand(cmd),
      unitBusy: () => this.roomUnitBusy,
      particles: null,
      shake: null,
      vignette: null,
      camera: this._sm?.cameraDirector ?? null,
      notify: this.notify,
      onStageDispose: (fn) => { this._fxDisposeHooks.add(fn); return () => this._fxDisposeHooks.delete(fn); },
      runScript: (body) => {
        const h = runScript(body, { animator: null });
        this._fxScripts.add(h);
        h.promise.then(() => this._fxScripts.delete(h));
        return h;
      },
    };
  }

  _buildInteractives() {
    const interactives = this._room?.interactives;
    if (!interactives) return;
    for (const [name, entry] of interactives) this._addInteractive(name, entry);
  }

  /** 登记一件交互物：机器类（由机器模块的 createRig 决定）才建 rig；普通陈设只要浮标 + 拾取 + 推近。 */
  _addInteractive(name, entry) {
    // 交互物同时登记进 fx cast（cutscene 剧本可经 prop:<名字> 寻址机器/陈设）。
    // 双身份道具（live 机器 + behaviors 响应件，如营地篝火）：notifiables 已登记在先，
    // 同对象跳过——整只覆盖会把既有 interactions 抹掉（notify 响应静默失效）
    const prev = this._cast.get(`prop:${name}`);
    if (prev?.object !== entry.object) {
      this._cast.register(`prop:${name}`, { name, object: entry.object, interactions: null });
    }
    // rig 的创建归口到机器模块（没有 createRig 的陈设 = 无 rig，只有浮标 + 聚焦）
    const rig = this._moduleOfKind[entry.kind]?.createRig?.(entry) ?? null;
    if (rig) this._rigs.set(name, rig);
    // 无 rig 件的 hover 放大基准（配方的 scale 已烘进 object.scale，这里存一份当基准）
    entry.baseScale = entry.object.scale.x || 1;
    entry._hoverK = 0;
    // 头顶浮标 = **一枚跳动的发光箭头**。
    // ⚠ y 必须落在房间地平（FLOOR_Y）上：道具都摆在 FLOOR_Y 平面，浮标写 y=0 会飘到半空
    // （30 世界单位的悬空，与机器读作两件东西）；箭尖指着机器顶上方一点点，
    // 高度从**包围盒顶**算，各种尺度的机器都不用逐个调参。
    const topY = new THREE.Box3().setFromObject(entry.object).max.y;
    const marker = new MachineMarkerObject({ size: Math.max(1, entry.scale * 0.52) });
    marker.position.set(entry.x, Math.max(FLOOR_Y + 4, topY + 1.3), entry.z);
    this._room.group.add(marker);
    this._markers.push({ name, entry, marker, hover: false });
  }

  playTrainingStrike(ascensionDue) {
    if (this._focused !== 'training') return;
    this._practicing = true;
    this._sounds?.play('air', { rate: 0.77, volume: 0.65, pan: -0.19 });
    return Promise.resolve(this._roomUnits.train(() => {
      this._camp?.strike();
      if (!ascensionDue) this._practicing = false;
    }))
      .finally(() => { this._practicing = false; });
  }

  whenCampfireOut() {
    const fire = this._room?.campfire;
    return fire?.spent ? fire.done : null;
  }

  _available(name) {
    if (name === 'camp') return !this._snap?.camp?.used;
    if (name === 'training') {
      // 领牌后可选段已经结束，尚未选完的升级仍要能从木桩继续。
      const t = this._snap?.training;
      return !t?.optionalDone || !!t.pendingUpgrade;
    }
    return true;
  }

  /** 拾取登记：浮标 + 机器本体（world 空间）+ 商品卡 + UI（继续按钮 / 面板按钮）。 */
  _registerPickables() {
    if (!this._picker) return;
    for (const m of this._markers) {
      this._picker.addPickable(`room:machine:${m.name}`, m.marker, { kind: 'machine' });
      // 机器本体也给一个 id（点机器本身同样聚焦）。售货机用 `parts.pickBody`（机身合批件，
      // **不含玻璃门**）：整机登记的话，玻璃门会先被射线命中，柜内的商品卡永远点不到
      this._picker.addPickable(`room:body:${m.name}`, m.entry.parts?.pickBody ?? m.entry.object, { kind: 'machine' });
    }
    this._picker.addPickable(this._back.pickId, this._back, { kind: 'button', space: 'ui' });
    this._picker.addPickable(this._continue.pickId, this._continue, { kind: 'button', space: 'ui' });
    this._picker.addPickable('deckChip', this._deckChip, { kind: 'deckChip', space: 'ui' });
    this._panel?.attachPicker(this._picker);
    // 各机器登记专属拾取（老虎机的投料口热区 / 售货机的商品卡……）
    for (const m of this._machines) m.registerPickables?.();
  }

  /** hit → 机器名（浮标或本体任一命中）。 */
  _machineOf(hit) {
    if (hit?.kind !== 'machine') return null;
    const name = hit.id.startsWith('room:machine:') ? hit.id.slice('room:machine:'.length)
      : hit.id.startsWith('room:body:') ? hit.id.slice('room:body:'.length) : null;
    return this._available(name) ? name : null;
  }

  _activate(hit) {
    if (this._grantBusy) return;   // 得卡演出中：吞掉一切点击（机器/继续键/面板都先让路）
    // 各机器的吞掉型点击（恶魔词条 / 投料口 / 商品卡）：命中即消化
    if (hit.id === this._back.pickId) { this.backToRoom(); return; }
    if (this._navigationLocked() && !hit.id?.startsWith('room:demon:')) return;
    for (const m of this._machines) if (m.handleClick?.(hit)) return;
    if (hit.kind === 'background') {
      this._panel?.onClick?.(hit);
      this.backToRoom();
      return;
    }
    if (hit.id === this._continue.pickId) {
      // 继续只在全景可用，聚焦期间的迟到点击一律忽略。
      if (this._focused || !this._canLeave()) return;
      // 「继续前进」的**义务门**：机器模块先接管自己认得的问句种类（拉回镜头提示 /
      // 播离房安慰奖）；都没接管时若快照还有待答问句（duty，questions.js 单一事实源），
      // 在继续键上给通用拦截——义务门的完整覆盖由 duty 保证，机器只做定向提示。
      for (const m of this._machines) if (m.onContinue?.()) return;
      if (this._snap?.duty) {
        this._bubbles.say('room:duty', {
          x: this._continue.position.x, y: this._continue.position.y + 18,
          text: '还有没处理完的事。', kind: 'thought', duration: 2.2,
        });
        return;
      }
      this._onIntent?.({ action: 'leaveRoom' });   // 主动离开休息室（宿主走幕间黑幕回塔楼）
      return;
    }
    const name = this._machineOf(hit);
    if (name) { this._focusMachine(name); return; }
    this._panel?.onClick?.(hit);   // 面板按钮（拉杆/存款/…）：路由到 _onPanelAction → 上行意图
  }

  /**
   * 房里**还欠着的事**（null = 可以离房）：机器模块自报（`pendingDuty`，认得的问句
   * 种类给定向提示）∪ 快照 `duty`（待答问句种类，问句协议单一事实源——机器没覆盖
   * 的种类也压暗，新增问句自动进门）。硬拦在 core 的 completeRoom（执法）与
   * onContinue 的机器/通用拦截（UX）；篝火休整是可选收益不设门。
   */
  _pendingRoomDuty() {
    return !!this._snap?.duty || this._machines.some(m => m.pendingDuty?.(this._snap));
  }

  _canLeave() {
    return this._snap?.room !== 'campTraining' || this._snap.training?.started;
  }

  _navigationLocked() {
    return this._practicing || this._grantBusy || this._stagePanel || this._pickerKit.uiBusy || this._camTween
      || this._snap?.slot?.spinning || this._machines.some(m => m.locksFocus?.());
  }

  /** 聚焦时「返回」只退到房间。离开整层必须在全景点「继续」。 */
  handleRoomEscape() {
    // 特写、转轮和必选流程占有当前输入。Esc 不可放弃奖励，也不能在操作中途穿透到菜单。
    if (this._pickerKit.deckViewerOpen) { this._pickerKit.closeDeckViewer(); return true; }
    if (this._navigationLocked()) return true;
    return this.backToRoom();
  }

  backToRoom() {
    if (!this._focused || this._navigationLocked()) return false;
    this._focusMachine(null);
    return true;
  }

  /** 世界锚点 → UI 空间（泡泡/文字挂在物件上方）。 */
  _uiAnchorOf(entry, lift = 10) {
    const sm = this._sm;
    if (!sm?.worldToUI) return { x: 0, y: 0 };
    const box = new THREE.Box3().setFromObject(entry.object);
    const c = box.getCenter(new THREE.Vector3());
    return sm.worldToUI(c.x, Math.max(c.y, box.max.y) + lift * (entry.scale ?? 1), c.z);
  }

  /**
   * 物件**中部**的 UI 锚点（怼脸取景时物件顶/底都在画外，提示泡泡要挂在看得见的地方）。
   * lift 是世界单位（不乘 scale——怼脸处方里 scale 已经很大，乘完就飞出去了）。
   */
  _midAnchorOf(entry, lift = 1.5) {
    const sm = this._sm;
    if (!sm?.worldToUI) return { x: 0, y: 0 };
    const box = new THREE.Box3().setFromObject(entry.object);
    const c = box.getCenter(new THREE.Vector3());
    return sm.worldToUI(c.x, c.y + lift, c.z);
  }

  /** 聚焦某个交互物（null = 退回房间全景）。节奏：**先把相机推到物件前，推到位之后再
   * 弹出该机器的操作 UI**；退回时反过来——先收 UI/追光，再把机位拉回全景。
   */
  _focusMachine(name) {
    if (this._focused === name) return;
    // 切镜一开始就撤旧热区。上一个面板不能在镜头运动中继续购买、下注或存取。
    this._downHit = null;
    this._picker?.clearHover();
    this._panelKind = null;
    this._removePanel();
    this._hoverName = null;
    this._back.setHovered(false);
    this._continue.setHovered(false);
    for (const m of this._markers) { m.hover = false; m.marker.visible = false; }
    for (const rig of this._rigs.values()) rig.setHover?.(false);
    for (const m of this._machines) m.hover?.(null);
    this._focused = name;
    this._roomUnits.frame(name);
    for (const [n, rig] of this._rigs) rig.setFocus?.(n === name);
    // 表现侧聚焦反馈上行（Shell 注入；name=null = 拉远）：篝火推近时火声放大等
    const entry = this._markers.find(m => m.name === name)?.entry ?? null;
    // 音效失败时也要兑现取景、打开面板，避免锁在「已聚焦」的半途。
    try { this._onMachineFocus?.(name, entry); }
    catch (e) { console.warn('[RoomStage] 聚焦反馈失败', e); }
    if (!entry) {
      this._room?.lighting.setFocus(null);
      this._startCamTween(this._basePose(), ZOOM_SECONDS, null);
      return;
    }
    const p = new THREE.Vector3(entry.x, this._focusLightY(entry), entry.z);
    // 各机器的焦点补光覆盖（售货机：**只压暗外围、不打正面补光**——柜内商品是 unlit 自发光）
    const light = this._moduleOfKind[entry.kind]?.focusLightOf?.(entry);
    this._room?.lighting.setFocus(p, light?.fill === false ? { fill: false } : { strength: 1 });
    this._startCamTween(this._focusPose(entry, p), ZOOM_SECONDS, () => {
      if (this._focused === name) this._openPanel(name);   // 推到位才开面板
    });
  }

  /** 焦点补光的高度（由机器模块覆盖；售货机压到**下半身**——光心落在货架之下，柜内背板不被照爆）。 */
  _focusLightY(entry) {
    const box = new THREE.Box3().setFromObject(entry.object);
    const h = box.max.y - box.min.y;
    return box.min.y + h * (this._moduleOfKind[entry.kind]?.focusLightOf?.(entry)?.y ?? 0.5);
  }

  /** 房间交互物成排靠后摆放。正对柜台略俯看，保留前景骑士与瑞米的走动空间。 */
  _basePose() {
    if (!this._sm?.camera) return null;
    const x = this.recipe === 'campRest' ? -10 : 0;
    const position = this._camp ? new THREE.Vector3(x + 12, 9.5, 61) : new THREE.Vector3(x + 16, 15, 74);
    const aim = this._camp ? new THREE.Vector3(x, -21, -35) : new THREE.Vector3(x, -21, -27);
    const m = new THREE.Matrix4().lookAt(position, aim, new THREE.Vector3(0, 1, 0));
    return { position, quaternion: new THREE.Quaternion().setFromRotationMatrix(m) };
  }

  /**
   * 聚焦机位：**按整机包围盒**取景（含拉杆/招牌/投放口），沿机身朝向 ry 的正前方落到
   * `中心 + fwd·dist`，视轴再下移 aimLift×可见高 —— 机器整体偏上，下沿留给停靠面板。
   *
   * ⚠ 与 restGallery 的 `focusMachine` 有意不同：那里是"怼脸"（老虎机只框三根转轮 + 拉杆，
   * 为了看转轮细节），而房间层的交互目标遍布整机（投料口/计数器在下半身、招牌在上），
   * 只框窗口会把可点区域切出画外。故统一用整机包围盒 + 按 fov 反解距离。
   */
  _focusPose(entry, center) {
    const cam = this._sm?.camera;
    const cfg = { ...FOCUS_DEFAULT, ...(this._moduleOfKind[entry.kind]?.focusOf?.(entry) ?? {}) };
    const bb = cfg.subject?.(entry) ?? new THREE.Box3().setFromObject(entry.object);
    const size = bb.getSize(new THREE.Vector3());
    const c = bb.getCenter(new THREE.Vector3());
    const vFov = THREE.MathUtils.degToRad(cam?.fov ?? 24);
    const aspect = cam?.aspect || (16 / 9);
    const tan = Math.tan(vFov / 2);
    // ① 竖向：让机器占 fracH 的可视高 → 反解"可见高"，再换算成相机距离
    let visibleH = size.y / cfg.fracH;
    // ② 横向兜底：整机宽度（含余量）也要装得下，装不下就再退远
    visibleH = Math.max(visibleH, size.x / (cfg.pad * aspect));
    const dist = Math.max(visibleH / (2 * tan), 10);
    // ③ 机器中心在屏幕高度上的比例 → 视轴下移量（0 = 居中；正值 = 机器上移）
    const centerFrac = cfg.bottom + (size.y / visibleH) / 2;
    const fwd = new THREE.Vector3(Math.sin(entry.ry ?? 0), 0, Math.cos(entry.ry ?? 0));
    const position = c.clone().addScaledVector(fwd, dist);
    position.y += (cfg.elevation ?? 0) * dist;
    const look = new THREE.Vector3(c.x, c.y - visibleH * (centerFrac - 0.5), c.z);
    const m = new THREE.Matrix4().lookAt(position, look, new THREE.Vector3(0, 1, 0));
    return { position, quaternion: new THREE.Quaternion().setFromRotationMatrix(m) };
  }

  /**
   * 启动机位补间（ease-out cubic）；then 在**到位后**执行一次。
   * 保险丝：补间靠渲染循环推进，而渲染循环在后台标签页/失焦窗口里会被浏览器节流到停摆
   * （rAF 0 帧）——那样"面板等推近到位才开"就会变成永远不开。故同时挂一个定时器兜底：
   * 补间没跑完也把 then 兑现——但**兑现前先把机位贴到终点**：保险丝防的是 UI 假死，
   * 不是把相机撂在半空（不能直接掐死补间：主线程被长任务（纹理首传/管线编译）卡住
   * 超过 dur+400ms 时保险丝会抢在补间前面点火，掐死补间则相机永远停在半途，
   * 且 _focused 已置位、再点同一机器被幂等挡下 = 「按了没反应」）。
   */
  _startCamTween(to, dur = ZOOM_SECONDS, then = null) {
    const cam = this._sm?.camera;
    if (!cam || !to) { then?.(); return; }   // 无相机（headless/单测）：跳过动画，直接兑现后续
    clearTimeout(this._camFuse);
    this._camTween = {
      from: { position: cam.position.clone(), quaternion: cam.quaternion.clone() },
      to, t: 0, dur: Math.max(0.01, dur), then,
    };
    if (then) {
      this._camFuse = setTimeout(() => {
        this._camFuse = null;
        const q = this._camTween;
        if (q) {
          this._camTween = null;
          cam.position.copy(q.to.position);       // 贴到终点再兑现：到达性不因卡顿丢失
          cam.quaternion.copy(q.to.quaternion);
          then();
        }
      }, dur * 1000 + 400);
    }
  }

  // ================= 内部：面板 =================

  /** 打开某台机器的停靠面板（name = 交互物名；没有对应机器面板则收起）。 */
  _openPanel(name) {
    // 面板 builder 归口到机器模块（entry.kind → 模块）：名字不是交互物 / 该机器没有面板 = 收起
    const entry = this._markers.find(m => m.name === name)?.entry;
    const mod = entry ? this._moduleOfKind[entry.kind] : null;
    if (!name || !mod?.panel) { this._panelKind = null; this._removePanel(); return; }
    this._panelKind = name;
    this._renderPanel();
  }

  /**
   * 操纵条文本烘焙：白字 + 黑描边（bakeBoldText 的 stroke 口径），字号由调用方给。
   * 走 auto：含 markup 的行（遗物效果引 /card{} 之类）切富文本，纯文本行与 bakeBoldText 一致。
   */
  _dockBakeText() {
    if (this._dockBake !== undefined) return this._dockBake;
    this._dockBake = (text, { fontPx = 16 } = {}) => bakeAutoLine(text, {
      fontPx, tint: '#ffffff', stroke: 'rgba(0,0,0,0.95)',
    });
    return this._dockBake;
  }

  /**
   * 播一次**粉碎演出**（编排器在吞噬结算后调用）：转发给实现了 playCrush 的机器模块
   * （老虎机：把镜头拉回粉碎口 + rig 咬合迸币）。纯表现，不影响结算。
   */
  playCrush() {
    for (const m of this._machines) { if (m.playCrush?.()) return true; }
    return false;
  }

  /** 老虎机转轮（编排器直调宿主实现）：转发给实现了 playSlotSpin 的机器模块。 */
  playSlotSpin(spin, onDone) {
    for (const m of this._machines) { if (m.playSlotSpin?.(spin, onDone)) return true; }
    return false;
  }

  /** 取某台交互物的聚焦机位（无则 null）。 */
  _focusPoseFor(name) {
    const entry = this._markers.find(m => m.name === name)?.entry;
    if (!entry) return null;
    const box = new THREE.Box3().setFromObject(entry.object);
    const c = box.getCenter(new THREE.Vector3());
    return this._focusPose(entry, c);
  }

  /** 打开售货机面板（场景式房间点售货机机身；占位房间走房间表头的本地动作）。 */
  openShop() { this._openPanel('shop'); }

  _renderPanel() {
    const snap = this._snap;
    if (!snap || !this._panelKind) return;
    if (!this._panel) {
      this._panel = new PanelObject({
        form: 'dock',
        onIntent: (a, info) => this._onPanelAction(a, info),
        // 卡面烘焙与战场/塔楼层同源（pending 的卡阵、选卡界面都要真卡面，不能没有）
        bakeFace: this._bakeFace,
        // 操纵条文字**统一白字 + 黑边**：烘焙层直接定色，
        // widget 各自的 tint 在 dock 形态下被忽略（见 PanelObject 的 dock 分支）
        bakeText: this._dockBakeText(),
        overrideOpacity: 0
      });
      this.uiScene.add(this._panel);
    }
    // 停靠面板只展示当前机器的操作，返回和空白处点击由房间统一处理。
    const entry = this._markers.find(m => m.name === this._panelKind)?.entry;
    const mod = entry ? this._moduleOfKind[entry.kind] : null;
    const widgets = mod?.panel?.(this._panelKind, snap) ?? null;
    if (!widgets) { this._panelKind = null; this._removePanel(); return; }
    this._panel.setWidgets(this._panelKind, widgets);
    this._panel.attachPicker(this._picker);
  }

  _removePanel() {
    if (!this._panel) return;
    this.uiScene.remove(this._panel);
    this._panel.dispose();
    this._panel = null;
  }

  // ================= 内部：逐帧 =================

  _tick(dt) {
    this._t += dt;
    this._stepCamTween(dt);
    this._deckChip.update(dt);   // 卡组 chip 的 hover scale 包络
    const camPos = this._sm?.camera?.position ?? null;
    this._room?.update(dt, null, camPos, this._sounds?.play);
    for (const rig of this._rigs.values()) rig.update(dt);
    // 名牌只在全景接受指针，安慰奖选择时也要收起。
    for (const m of this._markers) {
      m.marker.visible = !this._focused && !this._navigationLocked() && this._available(m.name);
      m.marker.setHighlight(m.hover);
      m.marker.update(dt);
      // 无 rig 的陈设交互物（篝火/训练桩）的 hover 反馈：整体轻微放大——老虎机/银行机/售货机
      // 由各自 rig 做同类反馈，这里给"没有 rig 的可交互物"补上同一套可交互暗示。
      // zoom-in 时 _hoverName 恒 null，故自然不会缩放（该反馈只属于全景）。
      if (!this._rigs.has(m.name)) {
        const want = this._hoverName === m.name ? 1 : 0;
        const k = (m.entry._hoverK ?? 0) + (want - (m.entry._hoverK ?? 0)) * Math.min(1, dt * 9);
        m.entry._hoverK = k;
        const base = m.entry.baseScale ?? 1;
        m.entry.object.scale.setScalar(base * (1 + 0.035 * k));
      }
    }
    // 各机器的帧驱动（恶魔相位机 / 安慰奖 billboard 面向相机 + 浮动）
    for (const m of this._machines) m.tick?.(dt);
    this._camp?.update(dt, this._sm?.camera);
    this._roomUnits?.tick(dt, this._sm?.camera, this._camp?.key, this._hoverName);
    // 拾取与画面在同一帧开关，避免遮罩之上残留可点的返回键。
    const navigate = !this._navigationLocked();
    this._continue.visible = navigate && !this._focused && this._canLeave();
    this._continue.setDim(this._pendingRoomDuty() ? 0.4 : 1);
    this._back.visible = navigate && !!this._focused;
    if (this._panel) this._panel.visible = !this._practicing && !this._stagePanel && !this._pickerKit.uiBusy && !this._camTween;
    this._continue.update(dt);
    this._pickerKit.update(dt);
    this._panel?.update(dt);       // dock 面板卡阵 fx
    this._stagePanel?.update(dt);  // 阶段模态面板卡阵 fx（hover 高亮收敛）
    for (const key of this._bubbles.keys) {   // 泡泡跟随物件（相机在动，每帧重投影）
      const entry = this._markers.find(m => m.name === key)?.entry;
      if (entry) this._bubbles.moveTo(key, ...Object.values(this._uiAnchorOf(entry, 14)));
    }
    this._bubbles.update(dt);
  }

  /** 机位补间推进（ease-out cubic）：位置线性插值 + 四元数球面插值。 */
  _stepCamTween(dt) {
    const q = this._camTween;
    if (!q) return;
    const cam = this._sm?.camera;
    if (!cam) { this._camTween = null; return; }
    q.t = Math.min(1, q.t + dt / q.dur);
    const k = 1 - Math.pow(1 - q.t, 3);
    cam.position.lerpVectors(q.from.position, q.to.position, k);
    cam.quaternion.copy(q.from.quaternion).slerp(q.to.quaternion, k);
    if (q.t >= 1) {
      const then = q.then;
      this._camTween = null;
      clearTimeout(this._camFuse);
      this._camFuse = null;
      then?.();
    }
  }
}

// 共享面板宿主（pickerKit 转发族 + 面板动作分流骨架）见 panelHost.js；本舞台只留
// setPanel（room 快照 / 阶段模态双轨路由）与 dock 面板三件套（机器 widget 归口是本地分叉）。
installPanelHost(RoomStage, {
  localActions: {
    openShop() { this._focusMachine('shop'); },
    openUpgradePicker(a) { this.openUpgradePicker(a.source); },
    openShopPack() { this.openShopPackPicker(); },
    openShopRelicPack() { this.openShopRelicPackPicker(); },
    openSlotPrize() { this.openSlotPrizePicker(); },
  },
});

// 与 MapStage 同款：塔楼与房间的状态栏/顶端资源行共用同一观感口径。
function makeBakeLabel() {
  return (text) => renderRichTextBlock(text, {
    maxWidth: 220, scale: 3, style: { fontSize: 16, lineHeight: 20 },
  });
}
