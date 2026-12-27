// StageAnimator。
// 注册表 uniqueID → { object3D, state, current }。两态模型：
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
// 完成回调链：BattleStage 在 animate() 的 onComplete 里回发 animation-instruction-finished。

import gsap from 'gsap';

export const ANIMATOR_STATES = Object.freeze({
  IDLE: 'idle',
  ANIMATING: 'animating',
  DRAGGING: 'dragging',
});

const DEFAULT_EASE = 'power2.out';

// gsap tween：一条 timeline 同步推 position/scale/rotation，返回可 kill 句柄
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
  constructor() {
    this._registry = new Map();
  }

  register(id, object3D) {
    if (id == null || !object3D) throw new Error('StageAnimator.register: id 与 object3D 必填');
    const old = this._registry.get(id);
    this._registry.set(id, { object3D, state: ANIMATOR_STATES.IDLE, current: null });
    this._replace(old, ANIMATOR_STATES.IDLE);
  }

  unregister(id) {
    const old = this._registry.get(id);
    this._registry.delete(id);
    this._replace(old, ANIMATOR_STATES.IDLE);
  }

  /** 拆台时静默取消。回调链不应再碰已经拆除的对象。 */
  cancelAll() {
    for (const entry of this._registry.values()) {
      const old = entry.current;
      entry.current = null;
      old?.handle.kill();
    }
    this._registry.clear();
  }

  has(id) { return this._registry.has(id); }
  getState(id) { return this._registry.get(id)?.state ?? null; }
  getObject(id) { return this._registry.get(id)?.object3D ?? null; }

  enterIdle(id) { this._replace(this._registry.get(id), ANIMATOR_STATES.IDLE); }
  enterDragging(id) { this._replace(this._registry.get(id), ANIMATOR_STATES.DRAGGING); }

  animate(id, to, opts = {}) {
    return this._drive(id, this.getObject(id), to, opts);
  }

  /** 自管轨迹。onUpdate(t) 接收 0 到 1 的进度，同样按对象取得租约。 */
  animateCustom(id, { durationMs = 300, ...opts } = {}) {
    return this._drive(id, { t: 0 }, { t: 1 }, { durationMs, ...opts });
  }

  _drive(id, target, to, opts) {
    const entry = this._registry.get(id);
    if (!entry) {
      opts.onComplete?.();
      return null;
    }
    const record = { handle: null, onInterrupt: opts.onInterrupt ?? opts.onComplete };
    const release = () => {
      if (entry.current !== record) return false;
      entry.current = null;
      entry.state = ANIMATOR_STATES.IDLE;
      return true;
    };
    record.handle = gsapTween(target, to, {
      ...opts,
      onComplete: () => { if (release()) opts.onComplete?.(); },
    });
    // ctx.kill() 直杀句柄时同步交还租约。协程的拒绝和收尾由剧本负责。
    record.handle.eventCallback('onInterrupt', release);
    this._replace(entry, ANIMATOR_STATES.ANIMATING, record);
    return record.handle;
  }

  _replace(entry, state, next = null) {
    if (!entry) return;
    const old = entry.current;
    // 先切换所有权再回执。回执可同步泵出下一拍，甚至给同一物体开新轨。
    // 若旧记录此刻仍在表里，回调会递归杀自己，或者把刚拿到的新租约抹掉。
    entry.current = next;
    entry.state = state;
    if (!old) return;
    old.handle.kill();
    try { old.onInterrupt?.(); }
    catch (err) { console.error('[StageAnimator] 接管回调异常', err); }
  }
}
