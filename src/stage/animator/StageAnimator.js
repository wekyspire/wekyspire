// StageAnimator（§4.5）。
// 注册表 uniqueID → { object3D, state, currentTweens }。两态模型：
//   free（idle）    无租约——常驻驱动权归 HandSprings（朝 zone 静止位收敛）
//   leased（animating | dragging）指令动画/玩家拖拽临时租借；租约结束
//                    （onComplete 或被顶杀）自动回落 free，弹簧从当前姿态零速收养
// zone 是所有权记录：卡「属于哪里」只看 DisplayModel 的 zone；animator 只回答
// 「此刻谁在驾驶它」。手持卡的全部平滑归位由弹簧层承担（归位补间与弹簧职责重叠，
// 不做）。
//
// 完成契约（杀不死）：gsap kill 不放 onComplete，而节拍的 finish / await 链挂在
// onComplete 上——被顶杀的补间若吞掉回调，等待方挂死等保险丝。故 onInterrupt
// 缺省取 onComplete（落地语义：被顶杀的动画就地硬化终态并回执）；需要区分
// 「正常完成/被杀」的调用方显式传 onInterrupt。
//
// tween 工厂可注入（缺省 gsap timeline），node 单测用同步假 tween 验证状态机。
// 完成回调链：BattleStage 在 animate() 的 onComplete 里回发 animation-instruction-finished。

import gsap from 'gsap';

export const ANIMATOR_STATES = Object.freeze({
  IDLE: 'idle',
  ANIMATING: 'animating',
  DRAGGING: 'dragging',
});

const DEFAULT_EASE = 'power2.out';

// 默认 tween：一条 timeline 同步推 position/scale/rotation，返回可 kill 句柄
// delayMs：延迟启动（用于"停留"节拍——保持某姿态一段时间再进下一步）
// onUpdate(progress)：逐帧进度回调——只服务通用键补间（进度代理 {t:0→1}）。
//   gsap 原生 onUpdate 不带实参，这里必须显式回传被补间键的当前值，
//   否则消费方（曲线飞行的 sample(t)）拿到 undefined → NaN 变换 → 飞行全程不可见
// 导出供 BattleStage 的非注册表 FX（overlay 脉冲等不阻塞队列的小动画）复用
const HANDLED_KEYS = new Set(['x', 'y', 'z', 'scale', 'rotation']);
export function gsapTween(object3D, to, { durationMs, ease = DEFAULT_EASE, onComplete, delayMs = 0, onUpdate = null } = {}) {
  const duration = Math.max(0.001, durationMs / 1000);
  const delay = Math.max(0, delayMs / 1000);
  const tl = gsap.timeline({ onComplete });
  if (to.x != null || to.y != null || to.z != null) {
    tl.to(object3D.position, { x: to.x ?? object3D.position.x, y: to.y ?? object3D.position.y, z: to.z ?? object3D.position.z, duration, ease, delay }, 0);
  }
  if (to.scale != null) {
    tl.to(object3D.scale, { x: to.scale, y: to.scale, duration, ease, delay }, 0);
  }
  if (to.rotation != null) {
    tl.to(object3D.rotation, { z: to.rotation, duration, ease, delay }, 0);
  }
  // 通用键（进度代理 {t: 0→1} 等）：直接补间在目标对象上（曲线飞行等自管 onUpdate 的演出）
  const rest = {};
  for (const k of Object.keys(to)) {
    if (!HANDLED_KEYS.has(k)) rest[k] = to[k];
  }
  if (Object.keys(rest).length) {
    const progressKey = Object.keys(rest)[0];
    tl.to(object3D, {
      ...rest,
      duration, ease, delay,
      onUpdate: onUpdate ? () => onUpdate(object3D[progressKey]) : undefined,
    }, 0);
  }
  // 纯延迟（无属性变化）：用于停留
  if (to.x == null && to.y == null && to.z == null && to.scale == null && to.rotation == null && !Object.keys(rest).length) {
    tl.to({}, { duration: 0.001, delay }, 0);
  }
  return tl;
}

export class StageAnimator {
  /**
   * @param {object} options
   *   tween: (object3D, to, opts) => { kill() }   缺省 gsap 实现
   */
  constructor({ tween = gsapTween } = {}) {
    this._tween = tween;
    this._registry = new Map(); // id -> { object3D, state, tweens: [] }
  }

  register(id, object3D) {
    if (id == null || !object3D) throw new Error('StageAnimator.register: id 与 object3D 必填');
    this._killTweens(id);
    this._registry.set(id, { object3D, state: ANIMATOR_STATES.IDLE, tweens: [] });
  }

  unregister(id) {
    this._killTweens(id);
    this._registry.delete(id);
  }

  /**
   * 拆台专用：静默清空全部补间（只 kill，不触发 onInterrupt/onComplete）。
   * 舞台拆除后演出链的完成回调仍可能访问已释放的舞台资源，拆台时不允许它们继续跑。
   */
  cancelAll() {
    for (const entry of this._registry.values()) {
      for (const t of entry.tweens) {
        try { t.handle.kill(); } catch (_) {}
      }
      entry.tweens = [];
      entry.state = ANIMATOR_STATES.IDLE;
    }
    this._registry.clear();
  }

  has(id) { return this._registry.has(id); }
  getState(id) { return this._registry.get(id)?.state || null; }
  getObject(id) { return this._registry.get(id)?.object3D || null; }

  enterIdle(id) {
    const entry = this._registry.get(id);
    if (!entry) return;
    this._killTweens(id);
    entry.state = ANIMATOR_STATES.IDLE;
  }

  enterDragging(id) {
    const entry = this._registry.get(id);
    if (!entry) return;
    this._killTweens(id);
    entry.state = ANIMATOR_STATES.DRAGGING;
  }

  /**
   * 指令动画：推到指定变换。进入 animating（租约），完成后自动回落 idle。
   * @returns 完成回调在 opts.onComplete
   * opts.onInterrupt：补间被**他杀**（同 id 新动画/状态切换/unregister）时触发；
   *   缺省取 onComplete（完成契约杀不死——见文件头）
   */
  animate(id, to, opts = {}) {
    const entry = this._registry.get(id);
    if (!entry) {
      // 未注册目标：立即完成而不是静默丢失（否则调用方的 finish 链会断，队列停摆）
      opts.onComplete?.();
      return null;
    }
    this._killTweens(id);
    entry.state = ANIMATOR_STATES.ANIMATING;
    const { onInterrupt = null, ...tweenOpts } = opts;
    const record = { handle: null, onInterrupt: onInterrupt ?? opts.onComplete ?? null, done: false };
    const handle = this._tween(entry.object3D, to, {
      ...tweenOpts,
      onComplete: () => {
        record.done = true;
        const i = entry.tweens.indexOf(record);
        if (i >= 0) entry.tweens.splice(i, 1);
        entry.state = ANIMATOR_STATES.IDLE;
        opts.onComplete?.();
      },
    });
    record.handle = handle;
    if (!record.done) entry.tweens.push(record); // 同步假 tween 已完成的直接弃记录
    return handle;
  }

  /**
   * 自定义演出动画：补间一个进度代理 t∈[0,1]，逐帧回调 onUpdate(t)——
   * 曲线飞行/淡入淡出等自管轨迹的动画由此表达，同时保持租约语义
   * （ANIMATING 期间弹簧让位，完成后自动回落 idle，kill 走注册表）。
   * onUpdate 只在真 gsap 下逐帧触发；同步测试 tween 至少保证 onComplete
   * （调用方在 onComplete 里硬化终态，使无 onUpdate 的路径也能落位）。
   * onInterrupt 缺省取 onComplete（完成契约杀不死——见文件头）。
   */
  animateCustom(id, { durationMs = 300, ease, delayMs = 0, onUpdate = null, onComplete = null, onInterrupt = null } = {}) {
    const entry = this._registry.get(id);
    if (!entry) {
      onComplete?.();
      return null;
    }
    this._killTweens(id);
    entry.state = ANIMATOR_STATES.ANIMATING;
    const proxy = { t: 0 };
    const record = { handle: null, onInterrupt: onInterrupt ?? onComplete, done: false };
    const handle = this._tween(proxy, { t: 1 }, {
      durationMs, ease, delayMs, onUpdate,
      onComplete: () => {
        record.done = true;
        const i = entry.tweens.indexOf(record);
        if (i >= 0) entry.tweens.splice(i, 1);
        entry.state = ANIMATOR_STATES.IDLE;
        onComplete?.();
      },
    });
    record.handle = handle;
    if (!record.done) entry.tweens.push(record);
    return handle;
  }

  // 他杀补间：kill 句柄后回发 onInterrupt——gsap kill 不放 onComplete，
  // fx 剧本协程的 ctx.tween/custom 靠它把挂起的 await 收掉（resolve 提前到位语义）
  _killTweens(id) {
    const entry = this._registry.get(id);
    if (!entry) return;
    for (const t of entry.tweens) {
      try { t.handle.kill(); } catch (_) {}
      try { t.onInterrupt?.(); } catch (_) {}
    }
    entry.tweens = [];
  }
}
