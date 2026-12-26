// GPU 资源生命周期：显式引用计数 + 归零入延迟销毁队列。
//
// 为什么需要这一层：WebGPU 没有 WebGL 的驱动级引用计数兜底。资源在 CPU 侧 destroyed
// 之后，上一帧已经录制/提交的 bind group 仍可能引用它，于是 GPUValidationError 刷屏，
// 极端情况下把设备送进 lost。纹理换挂、舞台拆台都发生在任意帧内，不能假设「现在没人用」。
//
// 口径（C++ shared_ptr + 延迟回收的显式版）：
//   · 每个资源在 registry 里有一条弱引用记录（WeakMap，不阻止 GC）。
//   · own = 创建者持有 1 个引用；retain/release 增减；release 到 0 → 入队。
//   · 入队后固定延迟 DEFER_FRAMES 帧才真正 dispose（渲染循环每帧 flush 一次）。
//     这期间已有 submit 全部出队，GPU 侧不会再看到它。
//   · pin = 进程级共享资源（kit 材质族、模块级贴图缓存、全局图标），永不销毁。
//   · release 一个从未登记的资源 → 按「唯一引用」处理（入队），兼容存量调用点。
//   · 重复 release 是幂等的：已 disposed / 已入队的不再重复入队。
//
// 纪律：src/stage 下凡是要销毁 Texture / Material / BufferGeometry / RenderTarget /
// BufferAttribute 的地方，一律走本模块；跨对象共享的资源必须在创建处 pin。

import * as THREE from 'three';

// 老浏览器没有 Symbol.dispose 时补一个：esbuild 的 `using` 降级助手会读它
// （现代运行时是内建 well-known symbol，这里只在缺失时补）
if (typeof Symbol.dispose !== 'symbol') {
  Object.defineProperty(Symbol, 'dispose', { value: Symbol('Symbol.dispose'), configurable: true });
}
if (typeof Symbol.asyncDispose !== 'symbol') {
  Object.defineProperty(Symbol, 'asyncDispose', { value: Symbol('Symbol.asyncDispose'), configurable: true });
}

const DEFER_FRAMES = 3;

/** @type {WeakMap<object, {refs:number, label:string, pinned:boolean, disposed:boolean, pending:object|null, counted:boolean, countKey:string}>} */
const registry = new WeakMap();
/** @type {{res:object, label:string, due:number, cancelled:boolean}[]} */
const queue = [];
let frameNo = 0;

// ---- 活跃资源统计（调试/泄漏排查）----
// WeakMap 不能枚举，所以在登记/销毁时维护近似计数。只服务诊断，不参与生命周期判断。
let activeTotal = 0;
let pinnedTotal = 0;
const byLabel = new Map();

const warned = new Set();
function warnOnce(key, msg) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[gpuResources] ${msg}`);
}

function entryOf(res) {
  let e = registry.get(res);
  if (!e) {
    e = {
      refs: 0, label: '', pinned: false, disposed: false, pending: null,
      counted: false, countKey: '',
    };
    registry.set(res, e);
  }
  return e;
}

function countEntry(e, label) {
  if (e.counted || e.disposed) return;
  e.counted = true;
  e.countKey = label || e.label || 'untracked';
  activeTotal += 1;
  byLabel.set(e.countKey, (byLabel.get(e.countKey) || 0) + 1);
}

function uncountEntry(e) {
  if (!e.counted) return;
  e.counted = false;
  activeTotal = Math.max(0, activeTotal - 1);
  const n = (byLabel.get(e.countKey) || 0) - 1;
  if (n > 0) byLabel.set(e.countKey, n);
  else byLabel.delete(e.countKey);
}

/** 创建者声明所有权（初始引用 1）。返回资源本身，便于 `this._tex = ownGpuResource(new ...)`。 */
export function ownGpuResource(res, label = '') {
  if (!res || typeof res.dispose !== 'function') return res;
  const e = entryOf(res);
  if (e.disposed) { warnOnce(res, `own 一个已销毁资源（${label || e.label}）`); return res; }
  countEntry(e, label);
  e.refs += 1;
  if (label && !e.label) e.label = label;
  cancelPending(e);
  return res;
}

/** 共享方加引用（缓存分发、跨对象复用）。 */
export function retainGpuResource(res, label = '') {
  if (!res || typeof res.dispose !== 'function') return res;
  const e = entryOf(res);
  if (e.disposed) { warnOnce(res, `retain 一个已销毁资源（${label || e.label}）`); return res; }
  countEntry(e, label);
  e.refs += 1;
  if (label && !e.label) e.label = label;
  cancelPending(e);
  return res;
}

/** 引用归零 → 入延迟销毁队列。 */
export function releaseGpuResource(res, label = '') {
  if (!res || typeof res.dispose !== 'function') return;
  const e = entryOf(res);
  if (e.pinned || e.disposed) return;
  countEntry(e, label);
  if (label && !e.label) e.label = label;
  if (e.refs > 0) {
    e.refs -= 1;
    if (e.refs > 0) return;
  } else if (e.pending) {
    return; // 已在销毁队列里：重复 release 幂等
  }
  schedule(e, res);
}

/** 进程级共享资源：永不销毁（kit 材质族、模块级贴图缓存、全局图标）。 */
export function pinGpuResource(res, label = '') {
  if (!res || typeof res.dispose !== 'function') return res;
  const e = entryOf(res);
  countEntry(e, label);
  if (!e.pinned) pinnedTotal += 1;
  e.pinned = true;
  if (label) e.label = label;
  if (res.isTexture && res.userData) res.userData.shared = true;
  cancelPending(e);
  return res;
}

/**
 * 无条件入延迟销毁队列（不做引用计数）。
 * 用途：换图点「旧图已经没人会再主动 release」的资源，语义等同旧 deferDisposeTexture。
 */
export function scheduleGpuDestroy(res, label = '') {
  if (!res || typeof res.dispose !== 'function') return;
  const e = entryOf(res);
  if (e.pinned || e.disposed) return;
  countEntry(e, label);
  if (label && !e.label) e.label = label;
  if (e.pending) return;
  e.refs = 0;
  schedule(e, res);
}

function schedule(e, res) {
  const item = { res, label: e.label, due: frameNo + DEFER_FRAMES, cancelled: false };
  e.pending = item;
  queue.push(item);
}

function cancelPending(e) {
  if (!e.pending) return;
  e.pending.cancelled = true;
  e.pending = null;
}

/**
 * 立即销毁（换件路径专用）：旧资源已经脱离渲染路径，等三帧反而会撞上新件的管线
 * （实测 vertex buffer slot 未绑定）。拆台/离场仍走 release 的三帧队列。
 */
export function disposeGpuResourceNow(res) {
  if (!res || typeof res.dispose !== 'function') return;
  const e = registry.get(res);
  if (e) {
    if (e.pinned) return;
    if (e.pending) { e.pending.cancelled = true; e.pending = null; }
    e.disposed = true;
    uncountEntry(e);
  }
  const wasFlushing = flushing;
  flushing = true;
  try { res.dispose(); } finally { flushing = wasFlushing; }
}

/**
 * 渲染循环每帧调用一次（StageManager tick 末尾）。推进帧号并销毁到期资源。
 * 用 shift 逐条处理：单条 dispose 抛错时（由外层唯一 catch 记录）队列不会丢，
 * 下一帧继续处理剩余条目。
 */
export function flushGpuResources() {
  frameNo++;
  flushing = true;
  try {
    while (queue.length > 0 && queue[0].due <= frameNo) {
      const item = queue.shift();
      if (item.cancelled) continue;
      const e = registry.get(item.res);
      if (!e || e.disposed || e.pinned) continue;
      if (e.refs > 0) { e.pending = null; continue; } // 期间被 retain 复活
      e.pending = null;
      e.disposed = true;
      uncountEntry(e);
      item.res.dispose();
    }
  } finally {
    flushing = false;
  }
  flushBufferGuard();
}

/** 立即清空队列（舞台/应用整体拆除、无渲染循环的环境）。 */
export function flushGpuResourcesNow() {
  flushing = true;
  try {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item.cancelled) continue;
      const e = registry.get(item.res);
      if (!e || e.disposed || e.pinned) continue;
      e.pending = null;
      e.disposed = true;
      uncountEntry(e);
      item.res.dispose();
    }
  } finally {
    flushing = false;
  }
  flushBufferGuard();
}

// ---- Object3D 子树回收 ----
// 拆台最常用的一条：整棵场景/视图树里出现过的几何、材质、材质贴图全部 release 一次
// （Set 去重，共享资源仍只扣一个引用）。pin 过的资源自动跳过。
const MATERIAL_TEXTURE_KEYS = [
  'map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'envMap',
  'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap', 'specularMap',
  'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap',
  'iridescenceMap', 'iridescenceThicknessMap',
  'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap',
  'anisotropyMap', 'gradientMap',
];

/**
 * 释放一棵 Object3D 子树持有的 GPU 资源。
 * @param {object} root Object3D（有 traverse 即可；headless 假件也兼容）
 * @param {object} opts { detach = true 从父级摘下, label }
 * @returns {number} 本次 release 的资源数（去重后）
 */
export function disposeObject3DResources(root, { detach = true, label = '' } = {}) {
  if (!root) return 0;
  const seen = new Set();
  let n = 0;
  const release = (res, what) => {
    if (!res || seen.has(res)) return;
    seen.add(res);
    if (res.isTexture && res.userData?.shared) { pinGpuResource(res, `${label}:shared`); return; }
    releaseGpuResource(res, `${label}:${what}`);
    n += 1;
  };
  const releaseMaterial = (mat) => {
    if (!mat || seen.has(mat)) return;
    seen.add(mat);
    for (const k of MATERIAL_TEXTURE_KEYS) release(mat[k], k);
    releaseGpuResource(mat, `${label}:material`);
    n += 1;
  };
  const visit = (obj) => {
    // Sprite 共用 three 的模块级几何：任何一处 dispose 都会让后续所有 Sprite 丢顶点缓冲
    if (obj.geometry && !obj.isSprite) release(obj.geometry, 'geometry');
    const m = obj.material;
    if (Array.isArray(m)) for (const x of m) releaseMaterial(x);
    else if (m) releaseMaterial(m);
  };
  if (typeof root.traverse === 'function') root.traverse(visit);
  else visit(root);
  if (detach) root.removeFromParent?.();
  return n;
}

// ---- 作用域（对象自己持有的一组资源）----
// 适合「构造时创建、dispose 时统一归还」的组件。共享资源用 retain，进程级用 pin。
//
// 工厂代理创建：业务代码把构造函数交给 create()，scope 负责登记所有权：
//   const mesh = this._gpu.create(() => new THREE.Mesh(geo, mat));
// create 遇到 Object3D 会自动遍历并持有其几何/材质/材质贴图（同一 scope 内去重）。
// 共享几何的正确用法：父 scope 创建并持有；子 scope 用 create/adopt 引用同一对象
// （引用计数 +1），子 scope 销毁时只减自己那一份，父 scope 仍持有。
export class GpuResourceScope {
  constructor(label = 'scope', parent = null) {
    this.label = label;
    this.parent = parent;
    this._items = new Set();
    this._children = new Set();
    this._closed = !!parent?._closed;
    if (parent) parent._children.add(this);
  }

  child(label = 'child') {
    return new GpuResourceScope(`${this.label}/${label}`, this);
  }

  /** 工厂创建 + 自动持有。返回工厂产物本身。 */
  create(factory, label = '') {
    const res = factory();
    if (!res) return res;
    if (this._closed) {
      warnOnce(this, `scope 已关闭仍在创建资源（${this.label} / ${label}）`);
      ownGpuResource(res, label || this.label);
      releaseGpuResource(res, label || this.label);
      return res;
    }
    if (res.isObject3D || typeof res.traverse === 'function') this.adopt(res, label);
    else this.own(res, label);
    return res;
  }

  /** 工厂返回复合结果（如卡面烘焙 {texture,...}）：pick 挑出要持有的资源。 */
  createWith(factory, pick, label = '') {
    const out = factory();
    if (!out) return out;
    const res = pick(out);
    if (res) {
      if (this._closed) {
        warnOnce(this, `scope 已关闭仍在创建资源（${this.label} / ${label}）`);
        ownGpuResource(res, label || this.label);
        releaseGpuResource(res, label || this.label);
      } else {
        this.own(res, label);
      }
    }
    return out;
  }

  /** 持有一棵已有子树里的 GPU 资源（不持有 Object3D 本身，只管 GPU 资源）。 */
  adopt(root, label = '') {
    if (!root) return root;
    const visit = (obj) => {
      // Sprite 共用 three 的模块级几何：任何一处 release 都会让后续所有 Sprite 丢顶点缓冲
      if (obj.geometry && !obj.isSprite) this.own(obj.geometry, `${label}:geometry`);
      const m = obj.material;
      if (Array.isArray(m)) for (const x of m) this._adoptMaterial(x, label);
      else if (m) this._adoptMaterial(m, label);
    };
    if (typeof root.traverse === 'function') root.traverse(visit);
    else visit(root);
    return root;
  }

  _adoptMaterial(mat, label) {
    if (!mat || this._items.has(mat)) return;
    this.own(mat, `${label}:material`);
    for (const k of MATERIAL_TEXTURE_KEYS) {
      const tex = mat[k];
      if (tex && tex.isTexture) this.own(tex, `${label}:${k}`);
    }
  }

  own(res, label = '') {
    if (!res) return res;
    if (this._items.has(res)) return res;
    if (this._closed) {
      warnOnce(this, `scope 已关闭仍在 own 资源（${this.label} / ${label}）`);
      ownGpuResource(res, label || this.label);
      releaseGpuResource(res, label || this.label);
      return res;
    }
    ownGpuResource(res, label || this.label);
    this._items.add(res);
    return res;
  }

  retain(res, label = '') {
    if (!res) return res;
    if (this._items.has(res)) return res;
    retainGpuResource(res, label || this.label);
    this._items.add(res);
    return res;
  }

  pin(res, label = '') {
    return pinGpuResource(res, label || this.label);
  }

  release(res) {
    if (!this._items.delete(res)) return;
    releaseGpuResource(res, this.label);
  }

  /** 换件：立即释放（旧资源已脱离渲染路径，不能等三帧）。 */
  disposeNow(res) {
    if (!res) return;
    this._items.delete(res);
    disposeGpuResourceNow(res);
  }

  /** 释放当前持有但不关闭 scope（内容重建用：重建前后仍可继续 create）。 */
  clear() {
    for (const res of this._items) releaseGpuResource(res, this.label);
    this._items.clear();
  }

  dispose() {
    if (this._closed) return;
    this._closed = true;
    for (const child of [...this._children]) child.dispose();
    this._children.clear();
    this.clear();
    this.parent?._children.delete(this);
  }

  [Symbol.dispose]() { this.dispose(); }

  get size() { return this._items.size; }

  stats() {
    return {
      label: this.label,
      active: this._items.size,
      children: [...this._children].map(c => c.stats()),
    };
  }
}

/** 调试/验收：当前帧号、队列长度、活跃资源近似计数（按 scope/label 分组）。 */
export function gpuResourceStats() {
  return {
    frameNo,
    active: activeTotal,
    pinned: pinnedTotal,
    queued: queue.length,
    byLabel: Object.fromEntries(byLabel),
  };
}

/** 兼容旧探测口：只报帧号与队列。 */
export function gpuResourceSnapshot() {
  return { frameNo, queued: queue.length };
}

// ---- 存量调用点兜底：把 three 资源类的 dispose() 统一接管 ----
// 项目里还有大量「特效结束就地 dispose」的调用点。它们语义正确，但直接 destroy 仍会
// 撞上在飞 submit。这里在原型层接管一次：dispose 一律转成「入队 + 三帧后销毁」；
// 队列自己落刀时用 flushing 标记走原生实现。pin 过的资源（进程级共享）不入队。
let disposeGuardsInstalled = false;
let flushing = false;

export function installGpuDisposeGuards() {
  if (disposeGuardsInstalled) return;
  disposeGuardsInstalled = true;
  // BufferGeometry 不在此列：three 内部会复用/共享几何（Sprite 的模块级几何是典型），
  // 全局接管会把「某处 dispose」放大成跨帧的共享几何失效（实测 vertex buffer slot
  // 未绑定 + 设备挂起）。几何一律走显式 scheduleGpuDestroy / scope 释放。
  const { Texture, Material, RenderTarget } = THREE;
  for (const [Ctor, label] of [
    [Texture, 'texture'],
    [Material, 'material'],
    [RenderTarget, 'renderTarget'],
  ]) {
    const orig = Ctor?.prototype?.dispose;
    if (typeof orig !== 'function' || orig.__gpuManaged) continue;
    const patched = function gpuManagedDispose() {
      if (flushing) return orig.call(this);
      scheduleGpuDestroy(this, `auto:${label}`);
    };
    patched.__gpuManaged = true;
    Ctor.prototype.dispose = patched;
  }
}

// ---- uniform UBO 延迟销毁垫片（WebGPU bindingBuffer 版）----
// three 的 Bindings 组销毁 uniform UBO（GPUBuffer label 前缀 'bindingBuffer'）后，
// 已录制/复用的 bind group 仍可能长期引用它并每帧 submit → GPUValidationError
// 刷屏。与纹理版同一病理（WebGPU 无引用计数安全网），但销毁方在 three 内部，
// 只能在原生原型层拦截：label 过滤 + 延迟 DESTROY_DELAY_MS 后落刀；若引用方在
// 窗口内放手（重建新组接管），报错即归零。池上限防极端膨胀（KB 级 × 上限，可忽略）。
const DESTROY_DELAY_MS = 1000;
const BUFFER_GUARD_CAP = 256;
let bufferGuardInstalled = false;
/** @type {{ buf: GPUBuffer, orig: () => void, due: number }[]} */
let bufferGuardQueue = [];

/** 安装一次性垫片（渲染器宿主启动时调用；非浏览器/重复调用安全）。 */
export function installBindingBufferGuard() {
  if (bufferGuardInstalled || typeof globalThis.GPUBuffer === 'undefined') return;
  bufferGuardInstalled = true;
  const origDestroy = GPUBuffer.prototype.destroy;
  GPUBuffer.prototype.destroy = function destroyPatched() {
    const label = this.label ?? '';
    if (!label.startsWith('bindingBuffer')) return origDestroy.call(this);
    if (bufferGuardQueue.length >= BUFFER_GUARD_CAP) {
      const drop = bufferGuardQueue.shift();
      drop.orig.call(drop.buf);
    }
    bufferGuardQueue.push({ buf: this, orig: () => origDestroy.call(this), due: performance.now() + DESTROY_DELAY_MS });
  };
}

function flushBufferGuard() {
  if (bufferGuardQueue.length === 0) return;
  const now = performance.now();
  let i = 0;
  while (i < bufferGuardQueue.length && bufferGuardQueue[i].due <= now) i++;
  for (let j = 0; j < i; j++) bufferGuardQueue[j].orig.call(bufferGuardQueue[j].buf);
  if (i > 0) bufferGuardQueue.splice(0, i);
}
