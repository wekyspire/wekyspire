// UnitObject（STAGE_DESIGN §3）：场景内的一个单位（玩家/敌人/队友）——2.5D 立牌。
// 结构：Group（位置/缩放由 BattleStage 按战线轴槽位设置，animator 补间作用于整组）
//   ├─ rig:      unit 层级统领组（faceCamera 逐帧 yaw 转向相机，立面保持垂直地面）
//   │   ├─ billboard: 倾倒组（rotation.x = 以脚为轴的死亡倾倒/假死留尸/召唤起立）
//   │   │   ├─ standee: 立牌子组（呼吸/受击等仿射只作用在这里）
//   │   │   │   └─ body: PlaneGeometry，**底部锚定**（position.y = h/2），纹理=抠图 PNG，
//   │   │   │            无图回退 side 配色色块
//   │   │   └─ （L1-L3 特效分组 / 裂半快照面：贴体件，随尸体倾倒）
//   │   ├─ hpBar:   底槽 + 填充条（左锚定）+ 数字文本（"20/60"）
//   │   │   ├─ guardMark: 本回合可破防的生命刻度，破防后裂开，随血量末端移动
//   │   │   ├─ shieldGroup: 护盾层（shield>0 时可见）——蓝色保护框包裹血条
//   │   │   │  + 左侧盾徽数值 chip（数值变更时放缩跳动，牌库脉冲同语言）
//   │   │   └─ fxRows: 血条上方左对齐效果行（矢量图标 + 特征色名称 + 层数，
//   │   │      buff 层数绿 / debuff 层数红；行网格带 userData.token
//   │   │      （{ type:'effect', payload:{ effectId, name } }，与卡面热区同构），
//   │   │      Picker 二级查询返回 token 命中 → tooltip 协议与卡面热区同构）
//   │   ├─ intention: 意图图标条（头顶预告——假死尸的「?」不随尸体倒平）
//   │   └─ ring:    目标标注金环（水平贴地，随 rig yaw 对准——假透视椭圆纪律）
// 极简状态机（idle 呼吸 / hurt 抖动红闪 / dead 倒地）由 update(dt) + BattleStage 节拍驱动；
// 行动姿态（攻击/防御/增强/削弱）走 _pose 通道，每帧与呼吸合成（见 setPose/update）。
// 文本签名不变不重烘。
// 状态绘制（hpBar 全家 + 护盾层）一律 depthTest:false + 显式 renderOrder(60+)：
// 场景可遮蔽立牌（合理）但不可遮蔽状态；卡牌 UI 是独立 pass 天然在其上。

import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { contactShadow } from '../fx/contactShadow.js';
import { PoseMixer } from '../animator/PoseMixer.js';
import { bodyType, createStandeeSkin } from '../animator/standeeSkin.js';
import { UnitFxLayer } from '../fx/unitFxLayer.js';
import { makeShieldDome, shieldDomeLevel } from '../fx/shieldDome.js';
import { BLOOM_LAYER } from '../fx/bloomOffset.js';
import { GpuResourceScope, pinGpuResource } from '../gpuResources.js';
import { UI_FONT } from '../richtext/uiFont.js';
import { attackNumbers, isAttackKind } from '../../core/intentKinds.js';
import { getNamedTerm } from '../../core/skills/namedTerms.js';

const SIDE_COLORS = Object.freeze({
  player: 0x4a6fa5,
  enemy: 0xa54a4a,
  ally: 0x4aa56e,
});
const HP_FILL_COLORS = Object.freeze({
  player: 0x4ade80,
  ally: 0x4ade80,
  enemy: 0xe85a5a,
});

const HP_BAR_HEIGHT = 1.5;
const GUARD_TINT = getNamedTerm('守势').color;
const BREAK_TINT = getNamedTerm('破防').color;
const SHIELD_FRAME_PAD = 0.45;  // 保护框相对血条的外扩
const SHIELD_FRAME_COLOR = 0x5aa8ff;
const SHIELD_POP_DUR = 0.28;    // 数值变更放缩跳动时长（牌库脉冲同语言）
// 血量条补间：受伤/治疗不做瞬变——先快后慢（cubic-out），
// 时长随变动幅度走（大伤/大疗看得见过程，小变动快闪即达）
const HP_ANIM_MIN_MS = 240;
const HP_ANIM_SPAN_MS = 660;
// 效果行（血条上方）：行距、背板横向外扩、背板颜色
const FX_ROW_GAP = 0.4;
const FX_ROW_PAD = 0.55;
const FX_ROW_BG = 0x0a0c14;
const FX_ICON_PX = 24;    // 效果图标烘焙逻辑边长（px；ppw=10 → 2.4wu，行高 2.8wu 内）
const FX_ICON_GAP = 0.35; // 图标与名称文本的间距（wu）
// 状态绘制（HP 条/护盾框/盾徽/数字）的 renderOrder 基值：场景(0)之上、粒子(70/71)之下；
// 卡牌等 UI 是独立 uiScene pass（清深度后渲染），天然在其上方
const STATUS_RENDER_ORDER = 60;
// 立牌固有偏航角（faceCamera 应用，符号按单位哈希正负交替）
const BOARD_YAW_BIAS = THREE.MathUtils.degToRad(14);
// 状态件"浮在场景上方"：关深度测试（不被柱子/地板/立牌遮挡），不写深度
// （不污染体积光 RT 深度），renderOrder 显式排层（depthTest 关闭后只能靠 painter 序）
function statusify(mesh, order) {
  mesh.renderOrder = STATUS_RENDER_ORDER + order;
  // WebGPU 分开提交不透明和透明物体，只有同一队列内 renderOrder 才能保证红条盖在底板上。
  mesh.material.transparent = true;
  mesh.material.depthTest = false;
  mesh.material.depthWrite = false;
  return mesh;
}

export class UnitObject extends THREE.Group {
  /**
   * @param {object} options
   *   uniqueID, side: 'player'|'enemy'|'ally'
   *   standeeHeight: 立牌世界高度（scale=1 时，含体型系数，缺省 22）
   *   bakeLabel: (text) => { texture, width, height }   文本烘焙（缺省 1x1 占位）
   *   pixelsPerWorld: 烘焙像素 → 世界单位换算（默认 10，与牌面同约定）
   *   textureAnisotropy: 意图图标条烘焙的各向异性过滤强度（BattleStage 注入；缺省 0）
   */
  constructor(options) {
    super();
    const { uniqueID, side, standeeHeight = 22, bakeLabel = null, pixelsPerWorld = 10,
      textureAnisotropy = 0 } = options;
    this.uniqueID = uniqueID;
    this._defId = options.defId;
    this._hpWidth = options.defId === 'pangolinKing' ? 23 : 12;
    this.side = side;
    this._bakeLabel = bakeLabel || defaultBakeLabel;
    this._ppw = pixelsPerWorld;
    this._anisotropy = textureAnisotropy;
    this._standeeHeight = standeeHeight;
    this._groundRadius = standeeHeight * 0.32; // 金环横向半径（setArt 后随牌面加宽）
    this._hasArt = false;
    this._artVariant = null; // 形态变体（Boss 转阶段换立绘；取图与重挂由舞台做）
    this._shield = undefined; // undefined=尚未 setUnit（首帧不播跳动）
    this._hpShown = null;     // null=尚未 setUnit（首帧血条直接落位，不播补间）
    this._hpAnim = null;
    // 立牌固有偏航：±BOARD_YAW_BIAS，符号按 uniqueID 哈希奇偶（同屏相邻单位左右错开）
    let _h = 0;
    for (let i = 0; i < uniqueID.length; i++) _h = (_h * 31 + uniqueID.charCodeAt(i)) | 0;
    this._boardYawBias = BOARD_YAW_BIAS * ((_h & 1) ? 1 : -1);

    // 命名部件表（多部件敌人）：key → Object3D（环绕火球/浮游炮等挂接件）。
    // 剧本经 partOrRoot(key) 寻址——部件不存在回落根节点（内容演进不炸旧剧本）
    this.parts = new Map();
    this._tickFns = new Set(); // 附件的逐帧钩子（环绕轨道等），update 统一驱动

    // unit 层级（rig）：统领 billboard（倾倒体）与 status（血条/盾/效果行/意图）。
    // faceCamera 逐帧水平 yaw 转向相机（立牌形/圆柱 billboard，只 yaw——斜视下
    // 立牌不转正会被透视压斜；立面保持垂直地面）。
    // 脚下的假透视水平件（金环/护盾地环等）也挂这里：它们只有 yaw 对准相机后
    // 椭圆长轴才与立牌底边平行；倾倒（死亡倾倒/假死留尸）只作用 billboard，
    // status 与地面件不跟着倒
    this._rig = new THREE.Group();
    this._rig.name = 'rig';
    this._rig.rotation.order = 'YXZ';
    this.add(this._rig);

    // billboard 倾倒组（rotation.x = 以脚为轴的倒下）：立牌本体与贴体 fx 层，
    // 死亡/假死/召唤起立都转它——status 件在 rig 层不随尸体倒平
    this._billboard = new THREE.Group();
    this._billboard.name = 'billboard';
    this._billboard.rotation.order = 'YXZ';
    this._rig.add(this._billboard);

    // 立牌（底部锚定）：仿射动效只作用在 standee 子组
    this._standee = new THREE.Group();
    this._standee.name = 'standee';
    this._standee.rotation.order = 'YXZ';
    this.motion = new PoseMixer();
    this._sockets = new Set();
    this._skin = null;
    this._stoop = this._stoopTarget = 0;
    this._impactT = 0;
    this._billboard.add(this._standee);
    const w0 = standeeHeight * 0.72;
    this._body = new THREE.Mesh(
      new THREE.PlaneGeometry(w0, standeeHeight),
      // 二值 mask（alphaTest discard），不做 semi-transparency：
      // 全透明像素也写深度会污染深度缓冲（体积光 RT 深度被立牌矩形截断、后方物体被误挡）
      new MeshBasicNodeMaterial({ color: SIDE_COLORS[side] ?? 0x888888, alphaTest: 0.5, fog: false }),
    );
    this._body.name = 'body';
    // deferred 路径：立牌对 G-buffer 深度做硬遮挡（forward 余量 pass 不写深度）；
    // 非 deferred 局不接入节点（构建期常量门控，前向零开销）
    options.gbufDepth?.applyHardTest(this._body.material);
    this._body.position.y = standeeHeight / 2;
    // bloom offset 通道（fx/bloomOffset.js）：本体常驻 BLOOM_LAYER——偏移 pass 每帧
    // 重渲一遍（单位寥寥几个 quad，代价可忽略），偏移量由本体补丁按 uBurn 现算现写
    // （不烧时写 0，等于不在）；主渲染相机不走该层，零影响
    this._body.layers.enable(BLOOM_LAYER);
    // 立牌投影：alphaTest 剪影在月光下拉出单位形地面影；
    // three 深度材质支持 map+alphaTest，透明区不会投出矩形假影
    this._body.castShadow = true;
    this._bodyColorBase = this._body.material.color.clone(); // 焚毁改色后的恢复基准（restoreBody）
    this._standee.add(this._body);

    // HP 条：底槽 + 左锚定填充 + 数字文本，叠在脚踝前方（贴脚底会被真 3D 地板
    // 裁掉，故上移叠腿前，z 微抬避免与立牌 z-fight）
    // （rig 层：不随尸体倾倒）
    // 单独收起冲入人群的单位读数，子项本身继续由快照和死亡状态控制。
    this._readouts = new THREE.Group();
    this._rig.add(this._readouts);
    this._hpBar = new THREE.Group();
    this._hpBar.name = 'hpBar';
    this._shortEnemy = side === 'enemy' && standeeHeight <= 16;
    this._statusLift = 0;
    this._hpBar.position.set(0, this._shortEnemy ? 2.7 : 3.4, 0.6);
    this._readouts.add(this._hpBar);
    this._hpBg = statusify(new THREE.Mesh(
      new THREE.PlaneGeometry(this._hpWidth, HP_BAR_HEIGHT),
      new THREE.MeshBasicMaterial({ color: 0x14161e, transparent: true, opacity: 0.85, fog: false }),
    ), 1);
    this._hpBar.add(this._hpBg);
    this._hpFill = statusify(new THREE.Mesh(
      new THREE.PlaneGeometry(this._hpWidth, HP_BAR_HEIGHT - 0.4),
      new THREE.MeshBasicMaterial({ color: HP_FILL_COLORS[side] ?? 0x4ade80, fog: false }),
    ), 2);
    this._hpFill.position.z = 0.05;
    this._hpBar.add(this._hpFill);
    // 文本用真 alpha 混合而非 alphaTest 二值 mask：canvas 烘焙的 AA alpha 渐变被
    // 二值化丢弃会产生阶梯锯齿；状态层本就 depthTest/Write 关闭 + 显式 renderOrder
    // （painter 序确定），混合是安全的。standee 立牌在世界内吃深度，仍用 alphaTest
    this._labelMaterial = new THREE.MeshBasicMaterial({ transparent: true, fog: false });
    this._label = statusify(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._labelMaterial), 3);
    this._label.position.z = 0.05;
    this._hpBar.add(this._label);

    // ---- 护盾层（shield>0 可见）----
    // ① 蓝色保护框：微蓝背板 + 四细条边框包裹血条；② 左侧盾徽数值 chip
    this._shieldGroup = new THREE.Group();
    this._shieldGroup.name = 'shieldGroup';
    this._shieldGroup.visible = false;
    this._hpBar.add(this._shieldGroup);
    const fw = this._hpWidth + SHIELD_FRAME_PAD * 2;
    const fh = HP_BAR_HEIGHT + SHIELD_FRAME_PAD * 2;
    const ft = 0.32; // 边框厚度
    this._shieldFrame = [];
    const frameMat = () => new THREE.MeshBasicMaterial({
      color: SHIELD_FRAME_COLOR, transparent: true, opacity: 0.95, depthWrite: false, fog: false,
    });
    const backfill = statusify(new THREE.Mesh(
      new THREE.PlaneGeometry(fw, fh),
      new THREE.MeshBasicMaterial({ color: SHIELD_FRAME_COLOR, transparent: true, opacity: 0.16, depthWrite: false, fog: false }),
    ), 0);
    backfill.position.z = -0.02;
    this._shieldGroup.add(backfill);
    this._shieldFrame.push(backfill);
    const bars = [
      { w: fw, h: ft, x: 0, y: fh / 2 - ft / 2 },   // 上
      { w: fw, h: ft, x: 0, y: -(fh / 2 - ft / 2) }, // 下
      { w: ft, h: fh, x: -(fw / 2 - ft / 2), y: 0 }, // 左
      { w: ft, h: fh, x: fw / 2 - ft / 2, y: 0 },    // 右
    ];
    for (const b of bars) {
      const bar = statusify(new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.h), frameMat()), 2);
      bar.position.set(b.x, b.y, 0.03);
      this._shieldGroup.add(bar);
      this._shieldFrame.push(bar);
    }
    // 盾徽数值 chip（放缩跳动作用于整 chip，与牌库脉冲同语言）
    this._shieldChip = new THREE.Group();
    this._shieldChip.name = 'shieldChip';
    this._shieldChip.position.set(-(this._hpWidth / 2 + 1.7), 0, 0.1);
    this._shieldGroup.add(this._shieldChip);
    this._shieldIconMaterial = new THREE.MeshBasicMaterial({ transparent: true, fog: false });
    this._shieldIconMaterial.map = shieldIconTexture();
    const icon = statusify(new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.4), this._shieldIconMaterial), 3);
    this._shieldChip.add(icon);
    this._shieldLabelMaterial = new THREE.MeshBasicMaterial({ transparent: true, fog: false });
    this._shieldLabel = statusify(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._shieldLabelMaterial), 4);
    this._shieldChip.add(this._shieldLabel);
    this._shieldPopT = 0;

    // 守势直接在血条上标出破防点，不占效果行。完整和裂开两种纹理跨单位共享。
    if (side === 'enemy') {
      this._guardMark = statusify(new THREE.Mesh(
        new THREE.PlaneGeometry(1.6, 2),
        new THREE.MeshBasicMaterial({ transparent: true, fog: false })), 4);
      this._guardMark.name = 'guardMark';
      this._guardMark.position.set(0, 0.12, 0.1);
      this._guardMark.visible = false;
      this._hpBar.add(this._guardMark);
    }

    // 效果行（血条上方左对齐纵列）：投影 effects 签名驱动重建
    this._fxRows = [];
    this._fxSig = null;

    // 意图图标条（敌方专属）：头顶预告下一手——五基础意图（剑/盾/升/降/?）
    // 两两组合横排，仅攻击附 N×M 数字。呼吸浮动由 update 驱动（与 idle 呼吸
    // 同语言，死亡即停）。图标条带 userData.token（type:'intention'，与效果行/
    // 卡面热区同构的通用挂钩）——悬浮走 tooltip:* 协议释义；隐藏态由 Picker 的
    // 命中链可见性守卫兜底（raycast 不查 visible，守卫统一在拾取层）。
    this._intentionMaterial = new THREE.MeshBasicMaterial({ transparent: true, fog: false });
    this._intention = statusify(new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1), this._intentionMaterial), 7);
    this._intention.name = 'intention';
    this._intention.position.set(0, standeeHeight + INTENTION_LIFT + INTENTION_STRIP_H / 2, 0.4);
    this._intention.visible = false;
    this._readouts.add(this._intention);   // rig 层：假死尸体倒平后「?」仍立着
    this._intentionSig = null;
    this._name = '';
    this._intentionT = Math.random() * Math.PI * 2;

    this._breathT = (Math.imul(_h, 0x9e3779b1) >>> 0) / 4294967296 * Math.PI * 2; // 同一角色复现相位
    this._dead = false;
    this._signature = null;
    this._lightTint = new THREE.Color(0xffffff); // 场景灯光染色（sampleStandeeTint 逐帧供给）
    this._flashT = 0;                            // 受击闪红剩余窗口（染色不覆盖闪红）
    // 姿态通道（行动演出：攻击前倾 / 防御蜷缩 / 增强拔起 / 削弱佝偻）——
    // 战斗节拍经 setPose 逐帧写入，update 与呼吸合成后落到 standee（血条/意图条不动）；
    // standee 底部锚定 → 蜷缩压向地面、前倾绕脚转，物理感与死亡倾倒同源
    this._pose = { lean: 0, squash: 1, widen: 1 };
    // VFX 固定四层宿主（L0 本体补丁 + L1–L3 overlay 槽位池；fx/unitFxLayer.js）——
    // 挂 billboard 的分组在这里建好，aura 配方只经它推 level
    this._fxLayer = new UnitFxLayer(this);
    if (options.moonRim) {
      this._fxLayer.body.moonRim = true;
      this._fxLayer.body.palace = !!options.palace && side === 'enemy';
      // 脚下短影跟随重心和离地高度，立牌起跳时影子留在地上。
      const shadow = contactShadow();
      this._rig.add(shadow);
      this._footShadow = shadow;
    }
    // 单位视图的 GPU 资源所有权：构造完成即整体登记（效果行是重建频繁的子 scope）
    this._gpu = new GpuResourceScope(`unit:${uniqueID}`);
    this._gpu.adopt(this);
    this._effectGpu = this._gpu.child('effectRows');
  }

  /** 立牌纹理挂载（异步到图后调用）：替换占位色块，按图片纵横比重排平面。 */
  setArt(img) {
    const aspect = img.naturalWidth / img.naturalHeight;
    const texture = this._gpu.create(() => {
      const t = new THREE.Texture(img);
      t.needsUpdate = true;
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }, 'art');
    this._gpu.replace(this._body.material, 'map', texture);
    this._body.material.color.set(0xffffff);
    this._body.material.needsUpdate = true;
    this._fxLayer?.body?.rebind?.(); // L0 着色链在立绘落地后建
    this._skin = createStandeeSkin(this._standeeHeight * aspect, this._standeeHeight, this.bodyType, this._defId);
    this._gpu.replace(this._body, 'geometry', this._skin.geometry, 'bodyGeo');
    this._groundRadius = this._standeeHeight * aspect * 0.5;
    this._hasArt = true;
  }

  get hasArt() { return this._hasArt; }
  get bodyType() { return bodyType(this.side, this._defId); }

  /** 立绘局部锚点，u 自左向右，v 自脚到头。 */
  bodyAnchor(u, v, out = new THREE.Vector3()) {
    if (this._skin) return this._body.localToWorld(this._skin.point(u, v, out));
    return this._standee.localToWorld(out.set(0, v * this._standeeHeight, 0));
  }

  // 挂件的父级是立绘网格。每帧在骨架变形后更新局部位置，换图时仍沿用原来的 UV 锚点。
  bindSocket(object, u, v, depth = 0.25) {
    const link = { object, u, v, depth };
    this._sockets.add(link);
    this._body.add(object);
    this._placeSocket(link);
    return () => {
      this._sockets.delete(link);
      this._body.remove(object);
    };
  }

  _placeSocket({ object, u, v, depth }) {
    if (this._skin) this._skin.point(u, v, object.position);
    else object.position.set(0, this._standeeHeight * (v - 0.5), 0);
    object.position.z += depth;
  }

  /** 换形态（Boss 转阶段等）：记下变体并把立牌标成待重挂——取图与贴图由舞台做，
   *  美术没解码完就走缓存订阅回调补挂（与首挂同一条路）。返回是否真的换了。 */
  setArtVariant(variant) {
    if (this._artVariant === variant) return false;
    this._artVariant = variant;
    this._hasArt = false;
    return true;
  }

  get artVariant() { return this._artVariant; }

  /** 死亡演出访问口：billboard（倾倒轴）/ body（焚毁载体）。 */
  get billboard() { return this._billboard; }
  /** 复苏节拍的兜底恢复：焚毁演出把材质烧成透明/焦黑（opacity、color 被改）——
   *  复活起立前恢复原貌。底色在构造时记一次（贴图替换不动 color）。 */
  restoreBody() {
    const mat = this._body.material;
    mat.transparent = false;
    mat.opacity = 1;
    if (this._bodyColorBase) mat.color.copy(this._bodyColorBase);
    mat.needsUpdate = true;
    this._body.castShadow = true;
    this.visible = true;
  }

  /** 命名部件寻址：命中部件 Object3D，未命中/未给 key 回落根节点（本对象）。 */
  partOrRoot(key = null) { return (key && this.parts.get(key)) || this; }

  /** 附件逐帧钩子（环绕轨道等）：update(dt) 统一驱动；返回注销函数。 */
  addTick(fn) { this._tickFns.add(fn); return () => this._tickFns.delete(fn); }
  get body() { return this._body; }
  /** 立牌子组（呼吸/受击仿射与「纵向翻面」都作用在这里，不含血条与意图图标）。 */
  get standee() { return this._standee; }

  // 战线槽位留给快照同步。扑击只移动槽位下的骨架，脚影、挂件、口鼻跟着走。
  // 读数在离开槽位时收起，收尾、跳过或被替换时由同一条轨道还原。
  _placeApproach() {
    const track = this.motion.track('approach');
    if (!track?.path) {
      this._readouts.visible = true;
      this._rig.position.set(0, 0, 0);
      return;
    }
    const { x, z } = track.path;
    const t = track.value.travel;
    this._rig.position.set(x * t / this.scale.x, 0, z * t / this.scale.z);
    this._readouts.visible = t < 0.045;
  }

  footPoint(out = new THREE.Vector3()) { return this._rig.getWorldPosition(out); }

  /** 死亡演出前置：隐藏血条/护盾/效果行等状态绘制——尸体不再读数，焚毁只剩立牌。 */
  hideStatus() { this._hpBar.visible = false; }
  showStatus() { this._hpBar.visible = true; } // 复苏节拍恢复读数（与 hideStatus 对称）

  /** 单位投影更新：签名变化才重烘文本/重排血条。 */
  setUnit(projection) {
    this._name = projection.name ?? this._name; // 意图 tooltip 标题用
    const sig = JSON.stringify({
      hp: projection.hp, max: projection.maxHp,
      sh: projection.shield, dead: projection.isDead, ef: projection.effects,
    });
    this._syncIntention(projection.intention, projection.isDead, projection.reviving);
    this._syncGuard(projection);
    // 从显示态读取，残血压低重心，破防时下沉更明显。恢复守势后自行起身。
    const ratio = projection.maxHp > 0 ? Math.max(0, projection.hp / projection.maxHp) : 0;
    this._stoopTarget = projection.guard?.broken ? 1 : projection.maxHp > 0 ? Math.max(0, (0.32 - ratio) * 1.9) : 0;
    if (sig === this._signature) return false;
    this._signature = sig;
    this._dead = projection.isDead;
    if (this._dead) this.clearMotion();

    // 数字文本：HP 比。效果有独立效果行（血条上方 fxRows）
    const text = `${projection.hp}/${projection.maxHp}`;
    const { texture, width, height } = this._gpu.createWith(
      () => this._bakeLabel(text),
      (b) => b.texture,
      'hpLabel',
    );
    this._gpu.replace(this._labelMaterial, 'map', texture);
    this._labelMaterial.needsUpdate = true;
    const w = width / this._ppw;
    const h = height / this._ppw;
    this._gpu.replace(this._label, 'geometry', new THREE.PlaneGeometry(w, h), 'hpLabelGeo');
    this._label.position.y = Math.max(
      -(HP_BAR_HEIGHT / 2 + h / 2 + 0.5),
      h / 2 - 3.1, // 钳住不沉进地板（hpBar 在脚底上方 3.4，标签底至少离地 0.3）
    );

    // 护盾层：>0 可见；数值变更重烘 chip 文本 + 放缩跳动。
    // 破碎碎粒不在此检测——自然消失（回合开始清零）与被打破（伤害吸收）在此无法区分，
    // 碎粒由 BattleStage 的伤害节拍按 shieldAbsorbed 驱动；此处只负责随 sync 显隐
    const prev = this._shield;
    const sh = projection.shield ?? 0;
    this._shield = sh;
    this._shieldGroup.visible = sh > 0 && !projection.isDead;
    if (projection.turnShield) {
      // 盾耗光后仍可在血条上查到规则，下一回合的基础值与本拍剩余值分开显示。
      const token = { type: 'item', payload: {
        title: `护盾  ${sh}`,
        body: `你的回合开始时，旧护盾清零，再获得 ${projection.turnShield} 点护盾。`,
        tint: '#8be1e5',
      } };
      for (const mesh of [this._hpFill, this._hpBg, this._label, ...this._shieldChip.children]) {
        mesh.userData.token = token;
      }
    }
    if (prev !== undefined && sh !== prev && sh > 0) this._shieldPopT = SHIELD_POP_DUR;
    if (sh > 0 && sh !== this._shieldBaked) {
      this._rebakeShieldLabel(sh);
      this._shieldBaked = sh; // 值不变不重烘（hp 变化也会过签名）
    }

    // 护盾罩（L2 笼罩层，fx/shieldDome.js）：盾量在则罩在、厚度驱动边缘凝实度。
    // 生命周期分派——获得/加厚：增量>0 → pulse 扫光；受击未破/被打破：由伤害节拍
    // （units.js）先行触发 hit/shatter（先演后变，此处 sync 只推 level）；
    // 自然消失（回合清零）：此处触发 vanish 蒸发。消亡演出播完由罩件 onGone 自清槽位。
    if (sh > 0 && !projection.isDead) {
      const dome = this._fxLayer.overlay('shieldDome', 2,
        (layer) => makeShieldDome(layer, { onGone: () => layer.clear('shieldDome') }));
      if (dome) {
        dome.setLevel(shieldDomeLevel(sh));
        if (prev !== undefined && sh > prev) dome.pulse();
      }
    } else {
      const dome = this._fxLayer.get('shieldDome');
      if (dome) { if (!dome.dying) dome.vanish(); }
      else this._fxLayer.clear('shieldDome'); // headless 句柄 null：槽位直接清
    }

    // 效果行（血条上方左对齐纵列）：签名驱动整列重建
    this._syncEffectRows(projection.effects ?? []);

    // 填充条：左锚定按比例缩短。血量变动走先快后慢补间（时长随幅度）；死亡/首帧
    // 直接落位。中途再变（多段/连击）从当前显示值续追，感受起点不重置
    if (this._hpShown == null || projection.isDead) {
      this._hpShown = ratio;
      this._hpAnim = null;
      this._applyHpBar(ratio);
    } else {
      const delta = Math.abs(ratio - this._hpShown);
      if (delta > 1e-4) {
        this._hpAnim = {
          from: this._hpShown, to: ratio, t: 0,
          dur: HP_ANIM_MIN_MS + HP_ANIM_SPAN_MS * delta,
        };
      }
    }
    this._hpFill.material.color.set(
      projection.isDead ? 0x444444 : (HP_FILL_COLORS[this.side] ?? 0x4ade80));
    if (!this._hasArt) {
      this._body.material.color.set(
        projection.isDead ? 0x333333 : (SIDE_COLORS[this.side] ?? 0x888888));
    }
    return true;
  }

  _syncGuard({ guard, hp, maxHp, isDead }) {
    const mark = this._guardMark;
    if (!mark) return;
    // 同一回合掉血时，当前生命与剩余门槛等量减少，刻度保持不动。
    // 治疗和回合切换会重定刻度。先致死的目标不画虚假的破防点，仍可查到所需伤害。
    const active = guard && !isDead && hp > 0 && maxHp > 0;
    const remaining = active ? guard.threshold - guard.lost : 0;
    const broken = !!(active && guard.broken);
    mark.visible = !!active && hp > remaining;
    if (mark.visible) {
      const ratio = broken ? (this._hpShown ?? hp / maxHp) : (hp - remaining) / maxHp;
      mark.position.x = this._hpWidth * (ratio - 0.5);
      const map = guardMarkTexture(broken);
      if (mark.material.map !== map) {
        mark.material.map = map;
        mark.material.needsUpdate = true;
      }
    }
    this._guardBroken = broken;
    const sig = active ? `${remaining}/${broken}/${mark.visible}` : null;
    if (this._guardSig === sig) return;
    this._guardSig = sig;
    // 整条血条和生命数字共享一个热区，指针不必精确对准菱形。
    const token = active ? { type: 'item', payload: {
      title: broken ? '已破防' : '守势',
      body: broken ? '防护和荆棘失效，下次行动只能恢复防御。'
        : (mark.visible
          ? `本回合再失去 ${remaining} 点生命就会破防，失去防护并跳过下一次行动。`
          : `还需损失 ${remaining} 点生命才会破防，当前会先被击倒。`),
      tint: broken ? BREAK_TINT : GUARD_TINT,
    } } : null;
    for (const mesh of [mark, this._hpBg, this._hpFill, this._label]) mesh.userData.token = token;
  }

  /** 血条填充条落位：左锚定按比例缩短（补间与直接落位共用同一写点）。 */
  _applyHpBar(ratio) {
    const r = Math.max(ratio, 0.001);
    this._hpFill.scale.x = r;
    this._hpFill.position.x = -this._hpWidth / 2 + (this._hpWidth * r) / 2;
    if (this._guardBroken) this._guardMark.position.x = this._hpWidth * (r - 0.5);
  }

  /**
   * 意图图标条同步：{ kinds: ['attack'|'defend'|'buff'|'debuff'|'summon'|'stun'], hits?, damage? }，
   * kinds 最多两两组合（battle.md 意图分类）。仅攻击附数字文本（hits>1 显
   * 「N×M」，否则只显伤害值），其余种类纯图标；{ kinds:['unknown'] } 显「?」。
   * 签名驱动重烘，死亡/空意图即隐。
   * 可见图标条挂 userData.token（type:'intention'，payload 携带意图投影数据 +
   * 单位名）——Picker 悬浮二级查询走 tooltip 协议释义；隐藏态无需摘 token
   * （Picker 可见性守卫拦截）。
   */
  _syncIntention(intention, isDead, reviving = false) {
    // 假死（将复苏）尸体照常显示意图（未知「?」）——空意图会让玩家误当彻底死亡
    const sig = intention && (!isDead || reviving) ? JSON.stringify(intention) : null;
    if (sig === this._intentionSig) return;
    this._intentionSig = sig;
    if (!sig) {
      this._intention.visible = false;
      return;
    }
    const { texture, width, height } = this._gpu.createWith(
      () => bakeIntentionStrip(intention, this._ppw, this._anisotropy),
      (b) => b.texture,
      'intention',
    );
    this._gpu.replace(this._intentionMaterial, 'map', texture);
    this._intentionMaterial.needsUpdate = true;
    const w = width / this._ppw;
    const h = height / this._ppw;
    this._gpu.replace(this._intention, 'geometry', new THREE.PlaneGeometry(w, h), 'intentionGeo');
    this._intention.visible = true;
    this._intention.userData.token = {
      type: 'intention',
      payload: { intention, unitName: this._name, side: this.side },
    };
  }

  /** 死亡演出前置：意图即隐（尸体不预告）——倒地节拍开头调用。 */
  hideIntention() {
    this._intentionSig = null;
    this._intention.visible = false;
  }

  /** 盾徽数值重烘：文本变才动（setUnit 签名已过滤）；左锚定接在盾徽右侧。 */
  _rebakeShieldLabel(sh) {
    const { texture, width, height } = this._gpu.createWith(
      () => this._bakeLabel(`${sh}`),
      (b) => b.texture,
      'shieldLabel',
    );
    this._gpu.replace(this._shieldLabelMaterial, 'map', texture);
    this._shieldLabelMaterial.needsUpdate = true;
    const w = width / this._ppw;
    const h = height / this._ppw;
    this._gpu.replace(this._shieldLabel, 'geometry', new THREE.PlaneGeometry(w, h), 'shieldLabelGeo');
    // 敌人盾量排到盾徽外侧，避免盖住血条左段的破防点。
    const dir = this.side === 'enemy' ? -1 : 1;
    this._shieldLabel.position.set(dir * (1.1 + 0.35 + w / 2), 0, 0);
  }

  /**
   * 效果行重建（签名驱动）：血条上方左对齐纵列，每行 = 暗背板 + 矢量图标网格 +
   * 烘焙文本（特征色名称 + 层数，buff 层数绿 / debuff 层数红）。
   * 图标不走文本烘焙——emoji 位图彩字经 mip 缩小采样发糊，用程序化矢量绘制
   * （bakeEffectGlyph，与意图条同语言）。
   * 行网格带 userData.token（{ type:'effect', payload:{ effectId, name } }，与卡面
   * hitRegion 同构；effectId 供 tooltip 按 id 反查，name 为未注册效果的兜底显示）
   * ——Picker 二级查询返回 token 命中，tooltip 走既有 tooltip:* 协议。
   */
  _syncEffectRows(effects) {
    const sig = JSON.stringify(effects);
    if (sig === this._fxSig) return;
    this._fxSig = sig;
    this._clearEffectRows();
    // 矮小敌人的状态放在头顶与意图之间，避免一行「融合」就遮住整张脸。
    // 仍挂 hpBar，沿用显隐、拾取和死亡回收。血条不向下挤到回合按钮。
    const bottom = this._shortEnemy
      ? this._standeeHeight + 0.72 - this._hpBar.position.y
      : HP_BAR_HEIGHT / 2 + FX_ROW_GAP;
    let y = bottom;
    for (const e of effects) {
      const label = this._bakeLabel(effectRowMarkup(e));
      const icon = bakeEffectGlyph(e, this._ppw, this._anisotropy);
      const tw = label.width / this._ppw;
      const th = label.height / this._ppw;
      const iw = icon.width / this._ppw;
      const ih = icon.height / this._ppw;
      const bw = FX_ROW_PAD + iw + FX_ICON_GAP + tw + FX_ROW_PAD;
      const bh = Math.max(th, ih) + 0.5;
      const row = this._effectGpu.create(() => {
        const r = new THREE.Group();
        r.name = `fx:${e.effectId}`;
        const pick = { type: 'effect', payload: { effectId: e.effectId, name: e.name } };
        const bg = statusify(new THREE.Mesh(
          new THREE.PlaneGeometry(bw, bh),
          new THREE.MeshBasicMaterial({ color: FX_ROW_BG, transparent: true, opacity: 0.62, depthWrite: false, fog: false }),
        ), 5);
        bg.userData.token = pick;
        const iconMesh = statusify(new THREE.Mesh(
          new THREE.PlaneGeometry(iw, ih),
          new THREE.MeshBasicMaterial({ map: icon.texture, transparent: true, fog: false }),
        ), 6);
        iconMesh.position.set(-bw / 2 + FX_ROW_PAD + iw / 2, 0, 0.02);
        iconMesh.userData.token = pick;
        const textMesh = statusify(new THREE.Mesh(
          new THREE.PlaneGeometry(tw, th),
          new THREE.MeshBasicMaterial({ map: label.texture, transparent: true, fog: false }), // 真 alpha 混合保 AA（同主标签）
        ), 6);
        textMesh.position.set(-bw / 2 + FX_ROW_PAD + iw + FX_ICON_GAP + tw / 2, 0, 0.02);
        textMesh.userData.token = pick;
        r.add(bg, iconMesh, textMesh);
        return r;
      }, `effectRow:${e.effectId}`);
      // 左对齐：背板左缘对齐血条左缘；行自下而上堆叠（第一个效果最贴近血条）
      row.position.set(-this._hpWidth / 2 + bw / 2, y + bh / 2, 0.1);
      this._hpBar.add(row);
      this._fxRows.push(row);
      y += bh + FX_ROW_GAP;
    }
    this._statusLift = this._shortEnemy ? y - bottom : 0;
  }

  _clearEffectRows() {
    this._effectGpu?.clear();
    for (const row of this._fxRows) this._hpBar.remove(row);
    this._fxRows = [];
  }

  /**
   * 立牌形（圆柱）billboard：只转 yaw 让牌面水平朝向相机，立面保持与地面垂直
   * （不给 pitch：球面 billboard 的后仰视觉上像"纸片倒下"）。
   * 相机静止时每帧结果相同，代价可忽略；脚下水平假透视件（金环/地环）挂在
   * 组内随 yaw 对准（仍贴地——组只有 yaw 没有 pitch）。
   * @param {THREE.Vector3|{x,y,z}} camDir 相机方向向量
   */
  faceCamera(camDir) {
    this._rig.rotation.y = Math.atan2(camDir.x, camDir.z);
    // 立牌固有偏航：不完全正对相机——正对视角下绕脚倒伏/
    // 摆动的透视压扁读不出幅度；偏一个固定角后倒伏带横向位移分量，读感立体。
    // 偏航写 billboard（倾倒组）：status/地面件仍在 rig 层保持正对相机
    this._billboard.rotation.y = this._boardYawBias;
  }

  /** 帧驱动：附件钩子（环绕轨道等）+ idle 呼吸 + 意图标签浮动 + 闪红窗口衰减 + 盾徽数值跳动衰减。 */
  update(dt, incoming = 0) {
    // 逐件 try/catch：tick 件全是视觉装饰，一件抛错不许拖死主循环——且必须就地
    // 摘除病灶件（异常逃出 update 会把 rAF 主循环整链打断：画面冻结但 gsap 继续
    // 推 uniform，数据断言全绿、视觉已死，极难察觉）
    for (const fn of this._tickFns) {
      try { fn(dt); } catch (e) {
        this._tickFns.delete(fn);
        console.error('[UnitObject] tick 件抛错，已摘除:', e);
      }
    }
    if (this._flashT > 0) this._flashT -= dt;
    if (this._impactT > 0) {
      this._impactT = Math.max(0, this._impactT - dt);
      this._fxLayer.body.uHit.value = this._impactT / 0.16;
    }
    // 血量补间推进：cubic-out（先快后慢），走完置空；死亡/新变动由 setUnit 重置
    if (this._hpAnim) {
      const a = this._hpAnim;
      a.t += dt * 1000;
      const raw = Math.min(a.t / a.dur, 1);
      const p = 1 - (1 - raw) ** 3;
      this._hpShown = a.from + (a.to - a.from) * p;
      this._applyHpBar(this._hpShown);
      if (raw >= 1) this._hpAnim = null;
    }
    if (this._shieldPopT > 0) {
      this._shieldPopT -= dt;
      const k = Math.max(this._shieldPopT, 0) / SHIELD_POP_DUR; // 1→0 线性衰减
      const s = 1 + 0.45 * k;
      this._shieldChip.scale.set(s, s, 1);
    }
    if (this._intention.visible) {
      // 敌人扑近时，同行者的意图正好挡在它的面前。只淡出意图，保留血量。
      if (this.side === 'ally') this._intentionMaterial.opacity = 1 - 0.96 * THREE.MathUtils.smoothstep(incoming, 0.31, 0.72);
      this._intentionT += dt * 2.0;
      const base = this._standeeHeight + this._statusLift + INTENTION_LIFT + INTENTION_STRIP_H / 2;
      this._intention.position.y = base + 0.35 * Math.sin(this._intentionT);
    }
    if (this._dead) return;
    const kind = this.bodyType;
    this._breathT += dt * (kind === 'flight' ? 3.4 : 2.2);
    this._stoop = THREE.MathUtils.damp(this._stoop, this._stoopTarget, 10, dt);
    if (Math.abs(this._stoop - this._stoopTarget) < 0.001) this._stoop = this._stoopTarget;
    this.motion.update(dt);
    this._placeApproach();
    const p = this.motion.read();
    this.rest?.pose(dt, p);
    const breath = Math.sin(this._breathT);
    const air = kind === 'flight' || kind === 'moth';
    const stiff = kind === 'shell' || kind === 'engine' || kind === 'guard' || this.side === 'player';
    const h = this._standeeHeight;
    // 行动、受力、呼吸最后一次性合成。往前冲与后仰只动立牌，血条、意图和槽位始终稳定。
    const body = this._standee;
    body.position.set(p.step * h, (p.lift + (air ? (1 + breath) * 0.022 : 0)) * h, 0);
    body.rotation.set(p.pitch, p.yaw, this._pose.lean - p.roll, 'YXZ');
    body.scale.set(
      Math.max(0.55, 1 + p.width) * this._pose.widen,
      Math.max(0.45, 1 + p.stretch + (stiff ? 0.009 : 0.021) * breath) * this._pose.squash, 1,
    );
    if (this._defId === 'candleWarden') {
      // 钟体与人物共图，弯腰、颔首和执烛由局部权重完成。
      body.position.set(0, 0, 0);
      body.rotation.set(0, 0, 0);
      body.scale.set(1, 1, 1);
    }
    if (kind === 'moth' && !this.motion.active) {
      const flutter = Math.max(0, Math.cos(this._breathT * 0.84) - 0.59);
      p.flare = flutter * (0.86 + Math.sin(this._breathT * 6.5) * 0.47);
    }
    this._skin?.apply(p, this._stoop);
    this.rest?.update(dt);
    for (const link of this._sockets) this._placeSocket(link);
    if (this._footShadow) {
      const size = Math.max(0.45, 1 - Math.max(0, body.position.y) / (h * 0.65));
      this._footShadow.position.x = body.position.x;
      this._footShadow.scale.set(this._groundRadius * 1.2 * size, h * 0.29 * size, 1);
    }
  }

  /** 先交还所有动作轨，再把倾倒轴留给死亡/复苏剧本。 */
  clearMotion() {
    this.rest?.reset();
    this.motion.clear();
    this._placeApproach();
    this._skin?.reset();
    this._stoop = this._stoopTarget = 0;
    this._standee.position.set(0, 0, 0);
    this._standee.rotation.set(0, 0, 0);
    this._standee.scale.set(1, 1, 1);
    this._impactT = this._fxLayer.body.uHit.value = 0;
    this._fxLayer.body.uSurgeStart.value = -10;
  }

  /** 短促的受光面扫亮，手绘的暗部和颜色仍然保留。dir 是冲量方向。 */
  impactLight(hex, dir) {
    const fx = this._fxLayer.body;
    fx.uHitColor.value.set(hex);
    fx.uHitDir.value = dir;
    this._impactT = 0.16;
    fx.uHit.value = 1;
  }

  /** 场景灯光染色（有立牌图才生效；闪红窗口内只记录不覆盖）。 */
  applyLightTint(color) {
    this._lightTint.copy(color);
    if (this._hasArt && this._flashT <= 0) this._body.material.color.copy(color);
  }

  flash(color = 0xff4444) {
    this._flashT = 0.28;
    this._body.material.color.set(color);
  }

  /** 姿态通道写入（行动演出节拍驱动；缺省字段保持现值）。 */
  setPose(patch) { Object.assign(this._pose, patch); }
  /** 姿态归零：节拍收尾/异常兜底。 */
  resetPose() { this._pose.lean = 0; this._pose.squash = 1; this._pose.widen = 1; }

  restoreColor() {
    this._flashT = 0;
    if (this._hasArt) this._body.material.color.copy(this._lightTint);
    else this._body.material.color.set(SIDE_COLORS[this.side] ?? 0x888888);
  }

  /** 目标标注高亮（拖牌指定目标时）：地面金环（平贴地板但**挂 rig**——
   *  椭圆环是「假透视圆」（长轴压扁比模拟俯视），必须随立牌 yaw 对准相机，
   *  否则长轴固定世界朝向、与 billboard 底边不平行，读感歪斜。
   *  rig 只 yaw 不 pitch，水平环 yaw 后仍贴地；尸体倾倒也不掀环（rig 层不吃倾倒）。 */
  setHighlight(on) {
    if (on === !!this._ring) return;
    if (on) {
      this._ring = this._gpu.create(() => new THREE.Mesh(
        new THREE.CircleGeometry(1, 32),
        new THREE.MeshBasicMaterial({
          color: 0xffd34c, transparent: true, opacity: 0.55,
          blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        }),
      ), 'highlight');
      const rx = this._groundRadius;
      this._ring.rotation.x = -Math.PI / 2;
      this._ring.position.y = 0.25;
      this._ring.scale.set(rx * 1.3, this._standeeHeight * 0.14, 1);
      this._rig.add(this._ring);
    } else {
      this._ring.parent?.remove(this._ring);
      this._gpu.release(this._ring.geometry);
      this._gpu.release(this._ring.material);
      this._ring = null;
    }
  }

  get highlighted() { return !!this._ring; }

  dispose() {
    this.clearMotion();
    this._skin = null;
    this.rest?.dispose();
    this.rest = null;
    this._sockets.clear();
    this._fxLayer.dispose(); // fx 宿主先收：overlay 件摘钩销材质，L0 随本体材质消亡
    // 部件自检：部件把收尾挂在 userData.dispose（orbs 等）——
    // 单位视图消亡（死亡移除/舞台销毁）时统一摘部件、停 tick、释放部件材质
    for (const part of this.parts.values()) { try { part.userData?.dispose?.(); } catch (_) {} }
    this.parts.clear();
    this._tickFns.clear();
    this.setHighlight(false);
    this._clearEffectRows();
    this.removeFromParent();
    this._gpu.dispose();
  }
}

// 守势刻度在常用机位只有十来个像素。用深色轮廓压住红色填充，破防后以斜裂口区分形状。
const guardMarkMaps = new Map();
function guardMarkTexture(broken) {
  if (guardMarkMaps.has(broken)) return guardMarkMaps.get(broken);
  const c = document.createElement('canvas');
  c.width = 80;
  c.height = 100;
  const ctx = c.getContext('2d');
  ctx.beginPath();
  ctx.moveTo(40, 1);
  ctx.lineTo(79, 50);
  ctx.lineTo(40, 99);
  ctx.lineTo(1, 50);
  ctx.closePath();
  ctx.fillStyle = '#091021';
  ctx.fill();
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(40, 14);
  ctx.lineTo(68, 50);
  ctx.lineTo(40, 86);
  ctx.lineTo(12, 50);
  ctx.closePath();
  ctx.fillStyle = broken ? BREAK_TINT : GUARD_TINT;
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.44)';
  ctx.fillRect(0, 0, 80, 46);
  if (broken) {
    ctx.beginPath();
    ctx.moveTo(0, 72);
    ctx.lineTo(80, 28);
    ctx.lineWidth = 13;
    ctx.strokeStyle = '#091021';
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  guardMarkMaps.set(broken, pinGpuResource(texture, 'unit:guardMark'));
  return texture;
}

// 盾徽纹理：全局共享一份（多单位复用），canvas 程序化绘制——圆顶尖底盾形 +
// 浅蓝描边 + 左上高光弧。
// 画布 2× 超采样（绘制坐标按 64×70 基准）：盾徽挂血条左端，屏上仅 ~20px 高，
// 直接 64px 光栅在斜视角下抗不住缩小采样。
let _shieldIconTexture = null;
function shieldIconTexture() {
  if (_shieldIconTexture) return _shieldIconTexture;
  const S = 2;
  const c = document.createElement('canvas');
  c.width = 64 * S;
  c.height = 70 * S;
  const ctx = c.getContext('2d');
  ctx.scale(S, S);
  // 盾形：圆顶 + 两侧弧收 + 尖底
  ctx.beginPath();
  ctx.moveTo(32, 5);
  ctx.quadraticCurveTo(46, 9, 56, 14);
  ctx.quadraticCurveTo(58, 44, 32, 66);
  ctx.quadraticCurveTo(6, 44, 8, 14);
  ctx.quadraticCurveTo(18, 9, 32, 5);
  ctx.closePath();
  ctx.fillStyle = '#3d7bd6';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#d6e8ff';
  ctx.stroke();
  // 左上高光弧（涂鸦感一笔）
  ctx.beginPath();
  ctx.moveTo(18, 16);
  ctx.quadraticCurveTo(26, 11, 36, 11);
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = 'rgba(235,244,255,0.85)';
  ctx.lineCap = 'round';
  ctx.stroke();
  _shieldIconTexture = new THREE.Texture(c);
  _shieldIconTexture.needsUpdate = true;
  _shieldIconTexture.colorSpace = THREE.SRGBColorSpace;
  pinGpuResource(_shieldIconTexture, 'unit:shieldIcon');
  return _shieldIconTexture;
}

// ---- 意图图标条烘焙 ----
// 基础意图两两组合：攻（剑 + N×M 数字）/重击（阔剑 + 数字）/处决（斧 + 数字）/
// 固定伤害攻击（石板钉剑 + 数字）/防（盾 + N 数字）/增强（升双箭头，绿）/
// 强大强化（升三箭）/削弱（降双箭头，紫）/强大削弱（降三箭）/召唤（四芒星）/
// 晕眩（螺旋，不行动）/未知（?）。每段 = 图标 + 可选紧跟数字（攻击族与防御带值）。
// 全程序化矢量绘制——emoji 位图字在缩小
// 采样下发糊且跨平台风格不可控；数字与 bakeBoldText 同语言（白粗体深描边）。
const INTENTION_STRIP_H = 6.8;   // 图标条世界高（wu）
const INTENTION_GAP = 0.55;      // 图标/数字间距（wu）
const INTENTION_LIFT = 0.9;      // 图标条底缘离头顶间隙（wu）：中心位 = 头顶 + 间隙 + 半高

// 各意图段的数字文本（attack 族按 hits×damage；defend 按 shield）与数字特征色
function intentionSegText(intention, kind) {
  if (isAttackKind(kind) && intention.damage != null) {
    return attackNumbers(intention);
  }
  if (kind === 'defend' && intention.shield != null) return `${intention.shield}`;
  return null;
}
const INTENTION_NUM_TINT = {
  attack: '#ffe3e3', heavy: '#ffc9c9', execute: '#ffb0b0',
  fixedAttack: '#dcdcdc', defend: '#cfe6ff',
};

function bakeIntentionStrip(intention, ppw, anisotropy = 0) {
  const kinds = (intention?.kinds?.length ? intention.kinds : ['unknown']).slice(0, 2);
  const H = INTENTION_STRIP_H * ppw; // 逻辑像素高
  const gap = INTENTION_GAP * ppw;
  const fontPx = H * 0.6; // 数字字号 = 图标高的 60%
  const segTexts = kinds.map(k => intentionSegText(intention, k));
  // 先量宽再开正式画布（canvas 定宽后改尺寸会重置绘制状态）
  const mctx = document.createElement('canvas').getContext('2d');
  mctx.font = `${fontPx}px ${UI_FONT}`;
  const textWs = segTexts.map(t => (t ? gap + mctx.measureText(t).width : 0));
  const W = kinds.length * H + (kinds.length - 1) * gap + textWs.reduce((a, b) => a + b, 0);

  const S = 4; // 超采样
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(W * S));
  canvas.height = Math.max(1, Math.ceil(H * S));
  const ctx = canvas.getContext('2d');
  ctx.scale(S, S);
  let x = 0;
  kinds.forEach((k, i) => {
    drawIntentionGlyph(ctx, k, x, 0, H);
    x += H + (i < kinds.length - 1 ? gap : 0);
    const t = segTexts[i];
    if (t) {
      ctx.font = `${fontPx}px ${UI_FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, fontPx * 0.18);
      ctx.strokeStyle = 'rgba(5, 7, 12, 0.9)';
      ctx.strokeText(t, x + gap * 0.4, H * 0.55);
      ctx.fillStyle = INTENTION_NUM_TINT[k] ?? '#ffe3e3';
      ctx.fillText(t, x + gap * 0.4, H * 0.55);
      x += textWs[i];
    }
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return { texture, width: W, height: H };
}

// 单个意图图标（(x,y) 左上角，s 边长；线条语言：深描边 + 特征色）
function drawIntentionGlyph(ctx, kind, x, y, s) {
  switch (kind) {
    case 'attack': {
      // 剑：浅钢刃 + 暖护手（尖朝上）
      const cx = x + s / 2;
      const bw = s * 0.14;
      const bladeTop = y + s * 0.04;
      const guardY = y + s * 0.72;
      const grad = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
      grad.addColorStop(0, '#9aa0ac');
      grad.addColorStop(0.5, '#dfe3ea');
      grad.addColorStop(1, '#878d99');
      ctx.beginPath();
      ctx.moveTo(cx, bladeTop);
      ctx.lineTo(cx + bw, bladeTop + s * 0.3);
      ctx.lineTo(cx + bw * 0.7, guardY);
      ctx.lineTo(cx - bw * 0.7, guardY);
      ctx.lineTo(cx - bw, bladeTop + s * 0.3);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, s * 0.035);
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.75)';
      ctx.stroke();
      ctx.fillStyle = '#c9a13b';
      ctx.fillRect(cx - s * 0.17, guardY, s * 0.34, s * 0.1);
      ctx.fillStyle = '#a03434';
      ctx.fillRect(cx - s * 0.055, guardY + s * 0.1, s * 0.11, s * 0.18);
      break;
    }
    case 'heavy': {
      // 重击：阔剑（刃宽近三倍 + 暖红剑格）——比普通剑明显粗重
      const cx = x + s / 2;
      const bw = s * 0.3;
      const bladeTop = y + s * 0.04;
      const guardY = y + s * 0.74;
      const grad = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
      grad.addColorStop(0, '#8a8f9a');
      grad.addColorStop(0.5, '#e6dfe4');
      grad.addColorStop(1, '#7c8290');
      ctx.beginPath();
      ctx.moveTo(cx, bladeTop);
      ctx.lineTo(cx + bw, bladeTop + s * 0.32);
      ctx.lineTo(cx + bw * 0.72, guardY);
      ctx.lineTo(cx - bw * 0.72, guardY);
      ctx.lineTo(cx - bw, bladeTop + s * 0.32);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = Math.max(1.6, s * 0.045);
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.8)';
      ctx.stroke();
      ctx.fillStyle = '#a03434';
      ctx.fillRect(cx - s * 0.26, guardY, s * 0.52, s * 0.13);
      ctx.beginPath();
      ctx.arc(cx, guardY + s * 0.3, s * 0.08, 0, Math.PI * 2);
      ctx.fillStyle = '#d84848';
      ctx.fill();
      break;
    }
    case 'execute': {
      // 处决：单手斧（竖柄 + 一侧弧刃，暖红刃口）——致死量级的攻击读法
      const cx = x + s * 0.42;
      const topY = y + s * 0.05;
      const botY = y + s * 0.95;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(2.4, s * 0.09);
      ctx.strokeStyle = '#6b5640';
      ctx.beginPath();
      ctx.moveTo(cx, topY);
      ctx.lineTo(cx, botY);
      ctx.stroke();
      ctx.lineWidth = Math.max(1.4, s * 0.04);
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.75)';
      ctx.beginPath();
      ctx.moveTo(cx, topY);
      ctx.lineTo(cx, botY);
      ctx.stroke();
      const bx = cx + s * 0.06;
      ctx.beginPath();
      ctx.moveTo(bx, topY);
      ctx.quadraticCurveTo(bx + s * 0.46, topY + s * 0.14, bx + s * 0.4, topY + s * 0.34);
      ctx.quadraticCurveTo(bx + s * 0.22, topY + s * 0.3, bx, topY + s * 0.34);
      ctx.closePath();
      const grad = ctx.createLinearGradient(bx, topY, bx + s * 0.4, topY + s * 0.34);
      grad.addColorStop(0, '#e8e0e0');
      grad.addColorStop(1, '#b45252');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = Math.max(1.6, s * 0.045);
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.8)';
      ctx.stroke();
      break;
    }
    case 'fixedAttack': {
      // 固定伤害攻击：石板底 + 钉住的细剑——「数值焊死」的读法（格挡/虚弱不动它）
      const p = s * 0.06;
      ctx.fillStyle = '#3a3f46';
      ctx.fillRect(x + p, y + p, s - 2 * p, s - 2 * p);
      ctx.lineWidth = Math.max(1.6, s * 0.05);
      ctx.strokeStyle = '#788089';
      ctx.strokeRect(x + p, y + p, s - 2 * p, s - 2 * p);
      const cx = x + s / 2;
      const bw = s * 0.1;
      const bladeTop = y + s * 0.12;
      const guardY = y + s * 0.72;
      ctx.beginPath();
      ctx.moveTo(cx, bladeTop);
      ctx.lineTo(cx + bw, bladeTop + s * 0.26);
      ctx.lineTo(cx + bw * 0.7, guardY);
      ctx.lineTo(cx - bw * 0.7, guardY);
      ctx.lineTo(cx - bw, bladeTop + s * 0.26);
      ctx.closePath();
      ctx.fillStyle = '#c9ced6';
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, s * 0.035);
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.75)';
      ctx.stroke();
      ctx.fillStyle = '#9aa3ad';
      ctx.fillRect(cx - s * 0.13, guardY, s * 0.26, s * 0.09);
      break;
    }
    case 'defend': {
      // 盾（蓝渐变纹章盾，与盾徽同语言）
      const w = s * 0.78;
      const x0 = x + (s - w) / 2;
      const y0 = y + s * 0.06;
      const h = s * 0.88;
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.1, y0 + h * 0.08);
      ctx.quadraticCurveTo(x0 + w / 2, y0 + h * 0.14, x0 + w * 0.9, y0 + h * 0.08);
      ctx.quadraticCurveTo(x0 + w * 0.94, y0 + h * 0.55, x0 + w / 2, y0 + h);
      ctx.quadraticCurveTo(x0 + w * 0.06, y0 + h * 0.55, x0 + w * 0.1, y0 + h * 0.08);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, y0, 0, y0 + h);
      grad.addColorStop(0, '#6fb0e8');
      grad.addColorStop(0.6, '#4a8ed8');
      grad.addColorStop(1, '#2f6cb4');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = Math.max(1.4, s * 0.04);
      ctx.strokeStyle = 'rgba(10, 26, 48, 0.85)';
      ctx.stroke();
      break;
    }
    case 'buff': {
      // 增强：绿色升双箭头（雪佛龙 ×2）
      drawChevron(ctx, x, y, s, 0.16, '#5ecb6e', false);
      drawChevron(ctx, x, y, s, 0.52, '#5ecb6e', false);
      break;
    }
    case 'strongBuff': {
      // 强大强化：绿色升三箭（更密的叠加读作「更强」）
      drawChevron(ctx, x, y, s, 0.1, '#3fbf52', false);
      drawChevron(ctx, x, y, s, 0.38, '#3fbf52', false);
      drawChevron(ctx, x, y, s, 0.66, '#3fbf52', false);
      break;
    }
    case 'debuff': {
      // 削弱：紫色降双箭头
      drawChevron(ctx, x, y, s, 0.84, '#b26ee8', true);
      drawChevron(ctx, x, y, s, 0.48, '#b26ee8', true);
      break;
    }
    case 'strongDebuff': {
      // 强大削弱：紫红降三箭（更密的叠加读作「更强」）
      drawChevron(ctx, x, y, s, 0.9, '#a04ad0', true);
      drawChevron(ctx, x, y, s, 0.62, '#a04ad0', true);
      drawChevron(ctx, x, y, s, 0.34, '#a04ad0', true);
      break;
    }
    case 'summon': {
      // 召唤：青绿四芒星光（中心亮核，援助入场的通用符号）
      const cx = x + s / 2;
      const cy = y + s * 0.52;
      const R = s * 0.42;
      const r = s * 0.13;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 2;
        ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        const a2 = a + Math.PI / 4;
        ctx.lineTo(cx + Math.cos(a2) * r, cy + Math.sin(a2) * r);
      }
      ctx.closePath();
      ctx.fillStyle = '#4cc9c0';
      ctx.fill();
      ctx.lineWidth = Math.max(1.4, s * 0.04);
      ctx.strokeStyle = 'rgba(8, 26, 24, 0.85)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.09, 0, Math.PI * 2);
      ctx.fillStyle = '#eafffb';
      ctx.fill();
      break;
    }
    case 'idle': {
      // 主动停手和被晕分开。两笔短竖，不为条件满足再加一行文字。
      ctx.lineCap = 'round';
      for (const [stroke, width] of [['#101d26', 0.22], ['#98dfca', 0.13]]) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = s * width;
        ctx.beginPath();
        for (const dx of [0.34, 0.66]) {
          ctx.moveTo(x + dx * s, y + s * 0.24);
          ctx.lineTo(x + dx * s, y + s * 0.76);
        }
        ctx.stroke();
      }
      break;
    }
    case 'stun': {
      // 晕眩：灰黄螺旋（渐收的圈线——不动之相；被晕单位/发呆拍共用）
      const cx = x + s / 2;
      const cy = y + s * 0.52;
      const turns = 2.6;
      const steps = 42;
      for (const pass of [
        { w: Math.max(2.2, s * 0.085), color: 'rgba(10, 12, 18, 0.8)' },   // 深描边
        { w: Math.max(1.2, s * 0.05), color: '#d9c46a' },                  // 灰黄主线
      ]) {
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const ang = t * turns * Math.PI * 2 - Math.PI / 2;
          const r = s * (0.42 - 0.34 * t);
          const px = cx + Math.cos(ang) * r;
          const py = cy + Math.sin(ang) * r;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.lineWidth = pass.w;
        ctx.lineCap = 'round';
        ctx.strokeStyle = pass.color;
        ctx.stroke();
      }
      break;
    }
    default: {
      // 未知：白粗体 ?
      ctx.font = `${s * 0.8}px ${UI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, s * 0.09);
      ctx.strokeStyle = 'rgba(5, 7, 12, 0.9)';
      ctx.strokeText('?', x + s / 2, y + s * 0.55);
      ctx.fillStyle = '#e8ecf4';
      ctx.fillText('?', x + s / 2, y + s * 0.55);
    }
  }
}

// 双箭头单元：yAnchor 为箭头顶点行基线比例，down=true 朝下
function drawChevron(ctx, x, y, s, yAnchor, color, down) {
  const cx = x + s / 2;
  const cy = y + s * yAnchor;
  const half = s * 0.3;
  const thick = s * 0.11;
  const dir = down ? 1 : -1;
  ctx.beginPath();
  ctx.moveTo(cx - half, cy - dir * thick);
  ctx.lineTo(cx, cy + dir * (thick * 0.4));
  ctx.lineTo(cx + half, cy - dir * thick);
  ctx.lineTo(cx + half, cy - dir * thick + dir * thick * 1.4);
  ctx.lineTo(cx, cy + dir * (thick * 0.4) + dir * thick * 1.4);
  ctx.lineTo(cx - half, cy - dir * thick + dir * thick * 1.4);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, s * 0.03);
  ctx.strokeStyle = 'rgba(10, 12, 18, 0.7)';
  ctx.stroke();
}

// 效果行 markup：特征色名称 + 层数（buff 绿 / debuff 红）。
// 颜色走 richtext 颜色名语法（/red{...}），效果定义的 color 字段即颜色名。
// 图标不进 markup——emoji 位图彩字在缩小采样下发糊，由 bakeEffectGlyph 画矢量图标
function effectRowMarkup(e) {
  const name = e.color ? `/${e.color}{${e.name}}` : `${e.name}`;
  const stackColor = e.type === 'debuff' ? 'red' : 'green';
  return `${name} /${stackColor}{ ${e.stacks}}`;
}

function defaultBakeLabel() {
  const texture = new THREE.Texture({ width: 1, height: 1 });
  texture.needsUpdate = true;
  return { texture, width: 1, height: 1 };
}

// ---- 效果行矢量图标 ----
// 意图条同语言：全程序化矢量绘制（深描边 + 特征色），emoji 位图彩字在
// billboard 的 mip 缩小采样下发糊且跨平台风格不可控。
// 24px 逻辑 × scale4 超采样烘焙，ppw 换算世界尺寸（2.4wu，行高 2.8wu 内）。
const FX_ICON_SCALE = 4;

function bakeEffectGlyph(effect, ppw, anisotropy = 0) {
  const canvas = document.createElement('canvas');
  canvas.width = FX_ICON_PX * FX_ICON_SCALE;
  canvas.height = FX_ICON_PX * FX_ICON_SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(FX_ICON_SCALE, FX_ICON_SCALE);
  drawEffectGlyph(ctx, effect, 0, 0, FX_ICON_PX);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return { texture, width: FX_ICON_PX, height: FX_ICON_PX };
}

// 效果图标分派：按 effectId 取专属字形；未知效果回落「名称首字徽记」
function drawEffectGlyph(ctx, effect, x, y, s) {
  const painter = EFFECT_GLYPH_PAINTERS[effect?.effectId];
  if (painter) {
    painter(ctx, x, y, s);
    return;
  }
  const cx = x + s / 2;
  const cy = y + s / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(16, 20, 32, 0.9)';
  ctx.fill();
  ctx.lineWidth = Math.max(1.4, s * 0.06);
  ctx.strokeStyle = effect?.type === 'debuff' ? '#c86a8a' : '#6aa57a';
  ctx.stroke();
  ctx.font = `${s * 0.44}px ${UI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e8ecf4';
  ctx.fillText((effect?.name ?? '?').slice(0, 1), cx, cy + s * 0.02);
}

const EFFECT_GLYPH_PAINTERS = {
  burn: drawFlameGlyph,
  block: (ctx, x, y, s) => drawIntentionGlyph(ctx, 'defend', x, y, s), // 格挡=盾，与防御意图同语言
  stall: drawHourglassGlyph,
  naqi: drawSpiralGlyph,
  thorns: drawThornRingGlyph,
  charge: drawBoltGlyph,
  weaken: drawDowntrendGlyph,
  regen: drawHeartGlyph,
};

// 燃烧：红橙渐变外焰 + 黄内焰（泪滴焰形）
function drawFlameGlyph(ctx, x, y, s) {
  const cx = x + s / 2;
  const cy = y + s * 0.64;
  flamePath(ctx, cx, cy, s * 0.28, s * 0.06);
  const grad = ctx.createLinearGradient(0, y + s * 0.06, 0, cy + s * 0.28);
  grad.addColorStop(0, '#ffb84a');
  grad.addColorStop(0.55, '#ff6a3d');
  grad.addColorStop(1, '#d8341f');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.4, s * 0.05);
  ctx.strokeStyle = 'rgba(60, 14, 8, 0.8)';
  ctx.stroke();
  flamePath(ctx, cx, cy + s * 0.03, s * 0.15, s * 0.02);
  ctx.fillStyle = '#ffe08a';
  ctx.fill();
}

// 泪滴焰形：底部半圆 + 两侧贝塞尔收至顶尖（lean 为顶尖相对圆心的横偏）
function flamePath(ctx, cx, cy, r, lean) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI);
  ctx.bezierCurveTo(cx - r, cy - r * 1.5, cx + lean - r * 0.9, cy - r * 1.9, cx + lean, cy - r * 2.1);
  ctx.bezierCurveTo(cx + lean + r * 0.9, cy - r * 1.9, cx + r, cy - r * 1.5, cx + r, cy);
  ctx.closePath();
}

// 滞气：沙漏（停滞的时间）——灰蓝玻璃框 + 琥珀沙
function drawHourglassGlyph(ctx, x, y, s) {
  const cx = x + s / 2;
  const top = y + s * 0.16;
  const bot = y + s * 0.84;
  const half = s * 0.26;
  const mid = (top + bot) / 2;
  ctx.beginPath();
  ctx.moveTo(cx - half, top);
  ctx.lineTo(cx + half, top);
  ctx.lineTo(cx + half * 0.12, mid);
  ctx.lineTo(cx + half, bot);
  ctx.lineTo(cx - half, bot);
  ctx.lineTo(cx - half * 0.12, mid);
  ctx.closePath();
  ctx.fillStyle = 'rgba(150, 190, 230, 0.22)';
  ctx.fill();
  ctx.lineWidth = Math.max(1.4, s * 0.05);
  ctx.strokeStyle = '#9aa8c0';
  ctx.stroke();
  ctx.fillStyle = '#e8c86a';
  ctx.beginPath(); // 上沙（将尽）
  ctx.moveTo(cx - half * 0.55, top + (bot - top) * 0.24);
  ctx.lineTo(cx + half * 0.55, top + (bot - top) * 0.24);
  ctx.lineTo(cx, mid - s * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath(); // 下沙堆
  ctx.moveTo(cx - half * 0.8, bot - s * 0.04);
  ctx.lineTo(cx + half * 0.8, bot - s * 0.04);
  ctx.quadraticCurveTo(cx, bot - s * 0.24, cx - half * 0.8, bot - s * 0.04);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#7e8aa4'; // 上下帽
  ctx.fillRect(cx - half - s * 0.05, top - s * 0.09, (half + s * 0.05) * 2, s * 0.07);
  ctx.fillRect(cx - half - s * 0.05, bot + s * 0.02, (half + s * 0.05) * 2, s * 0.07);
}

// 纳气：向心螺旋（气流入罐）+ 中心气点
function drawSpiralGlyph(ctx, x, y, s) {
  const cx = x + s / 2;
  const cy = y + s / 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = -Math.PI / 2 + t * 2.4 * Math.PI * 2;
    const r = s * 0.05 + t * s * 0.33;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineWidth = Math.max(1.6, s * 0.09);
  ctx.strokeStyle = '#6fb0e8';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy - s * 0.05, s * 0.05, 0, Math.PI * 2);
  ctx.fillStyle = '#dfe9f7';
  ctx.fill();
}

// 荆棘：绿环外张尖刺 + 浅芯
function drawThornRingGlyph(ctx, x, y, s) {
  const cx = x + s / 2;
  const cy = y + s / 2;
  const r0 = s * 0.26;
  const spike = s * 0.2;
  ctx.beginPath();
  const N = 8;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 - Math.PI / 2;
    const a1 = a - (Math.PI / N) * 0.5;
    const a2 = a + (Math.PI / N) * 0.5;
    ctx.moveTo(cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0);
    ctx.lineTo(cx + Math.cos(a) * (r0 + spike), cy + Math.sin(a) * (r0 + spike));
    ctx.lineTo(cx + Math.cos(a2) * r0, cy + Math.sin(a2) * r0);
  }
  const grad = ctx.createLinearGradient(x, y, x + s, y + s);
  grad.addColorStop(0, '#5ecb6e');
  grad.addColorStop(1, '#2f7a44');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1, s * 0.03);
  ctx.strokeStyle = 'rgba(10, 26, 16, 0.75)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r0 * 0.55, 0, Math.PI * 2);
  ctx.fillStyle = '#a8e6b4';
  ctx.fill();
  ctx.stroke();
}

// 蓄势：金色闪电
function drawBoltGlyph(ctx, x, y, s) {
  const cx = x + s / 2;
  ctx.beginPath();
  ctx.moveTo(cx + s * 0.1, y + s * 0.04);
  ctx.lineTo(cx - s * 0.26, y + s * 0.55);
  ctx.lineTo(cx - s * 0.02, y + s * 0.55);
  ctx.lineTo(cx - s * 0.12, y + s * 0.96);
  ctx.lineTo(cx + s * 0.28, y + s * 0.42);
  ctx.lineTo(cx + s * 0.04, y + s * 0.42);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, y, 0, y + s);
  grad.addColorStop(0, '#ffe07a');
  grad.addColorStop(1, '#e8a83c');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.4, s * 0.05);
  ctx.strokeStyle = 'rgba(56, 36, 6, 0.8)';
  ctx.stroke();
}

// 虚弱：紫色下行折线 + 箭头（「势衰」）
function drawDowntrendGlyph(ctx, x, y, s) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.14, y + s * 0.26);
  ctx.lineTo(x + s * 0.4, y + s * 0.5);
  ctx.lineTo(x + s * 0.56, y + s * 0.38);
  ctx.lineTo(x + s * 0.8, y + s * 0.64);
  ctx.lineWidth = Math.max(1.6, s * 0.1);
  ctx.strokeStyle = '#b26ee8';
  ctx.stroke();
  // 箭头：沿末段方向（(0.56,0.38)→(0.8,0.64)）
  const px = x + s * 0.8;
  const py = y + s * 0.64;
  const len = Math.hypot(0.24, 0.26);
  const ux = 0.24 / len;
  const uy = 0.26 / len;
  const w = s * 0.16;
  ctx.beginPath();
  ctx.moveTo(px + ux * w, py + uy * w);
  ctx.lineTo(px - uy * w * 0.6, py + ux * w * 0.6);
  ctx.lineTo(px + uy * w * 0.6, py - ux * w * 0.6);
  ctx.closePath();
  ctx.fillStyle = '#b26ee8';
  ctx.fill();
}

// 再生：绿心（愈合）
function drawHeartGlyph(ctx, x, y, s) {
  const cx = x + s / 2;
  ctx.beginPath();
  ctx.moveTo(cx, y + s * 0.84);
  ctx.bezierCurveTo(cx - s * 0.46, y + s * 0.52, cx - s * 0.38, y + s * 0.12, cx, y + s * 0.34);
  ctx.bezierCurveTo(cx + s * 0.38, y + s * 0.12, cx + s * 0.46, y + s * 0.52, cx, y + s * 0.84);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, y + s * 0.1, 0, y + s * 0.85);
  grad.addColorStop(0, '#8ae696');
  grad.addColorStop(1, '#3aa45a');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.4, s * 0.05);
  ctx.strokeStyle = 'rgba(10, 30, 16, 0.8)';
  ctx.stroke();
  ctx.beginPath(); // 高光
  ctx.arc(cx - s * 0.13, y + s * 0.34, s * 0.07, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.fill();
}
