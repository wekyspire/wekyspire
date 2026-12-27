// GPU 资源生命周期：显式引用计数 + 归零入延迟销毁队列。
//
// 在资源销毁前必须先撤下未来绘制和计算的引用。WebGPU 会等待已提交的工作完成，
// 但之后再提交指向已销毁资源的命令会引发校验错误。纹理换挂、拆台可能发生在帧内。
//
// 口径（C++ shared_ptr + 延迟回收的显式版）：
//   · 每个资源在 registry 里有一条弱引用记录（WeakMap，不阻止 GC）。
//   · own = 创建者持有 1 个引用；retain/release 增减；release 到 0 → 入队。
//   · 入队后固定延迟 DEFER_FRAMES 帧才真正 dispose（渲染循环每帧 flush 一次）。
//     这是给换场和撤销留的窗口，不保证 GPU 工作已经完成。
//   · pin = 进程级共享资源（kit 材质族、模块级贴图缓存、全局图标），永不销毁。
//   · release 一个从未登记的资源 → 按「唯一引用」处理（入队），兼容存量调用点。
//   · 重复 release 是幂等的：已 disposed / 已入队的不再重复入队。
//
// 纪律：src/stage 下凡是要销毁 Texture / Material / BufferGeometry / RenderTarget /
// BufferAttribute 的地方，一律走本模块；跨对象共享的资源必须在创建处 pin。

import { pruneRetiredBindings, releaseRemainingAttributes } from './threeR185.js';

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

const warned = new WeakSet();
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
 * （症状是 vertex buffer slot 未绑定）。拆台/离场仍走 release 的三帧队列。
 */
export function disposeGpuResourceNow(res) {
  if (!res || typeof res.dispose !== 'function') return;
  const e = entryOf(res);
  if (e.pinned || e.disposed) return;
  // 只退出自己的引用。仍有其他持有者时，由最后一个人决定释放时机。
  if (e.refs > 1) { e.refs--; return; }
  cancelPending(e);
  e.refs = 0;
  e.disposed = true;
  uncountEntry(e);
  res.dispose();
}

/** 旧件由这个槽位独占时使用。先换挂，再发出销毁通知，构建新件失败也能保留旧件。 */
export function replaceGpuResource(owner, key, next) {
  const previous = owner[key];
  if (previous === next) return;
  owner[key] = next;
  disposeGpuResourceNow(previous);
}

function isRetained(attr) {
  const e = registry.get(attr);
  return e && (e.pinned || e.refs > 0 || e.pending);
}

// 从队首顺序处理，异常也只移除已经取出的条目。回收几千件房间资源时只搬一次数组。
function drainQueue(renderer, until) {
  if (!queue.length || queue[0].due > until) return;
  const retired = [];
  let checkBindings = false;
  let taken = 0;
  try {
    while (taken < queue.length && queue[taken].due <= until) {
      const item = queue[taken++];
      if (item.cancelled) continue;
      const { res } = item;
      const e = registry.get(res);
      if (!e || e.disposed || e.pinned) continue;
      e.pending = null;
      if (e.refs > 0) continue;
      e.disposed = true;
      uncountEntry(e);
      res.dispose();
      if (res.isBufferGeometry || res.isBufferAttribute) retired.push(res);
      if (res.isMaterial || res.isComputeNode || res.isBufferGeometry) checkBindings = true;
    }
  } finally {
    queue.splice(0, taken);
    releaseRemainingAttributes(renderer, retired, isRetained);
    if (checkBindings) pruneRetiredBindings(renderer);
  }
}

/** 渲染循环每帧调用一次，推进帧号并销毁到期资源。 */
export function flushGpuResources(renderer) {
  drainQueue(renderer, ++frameNo);
}

/** 立即清空队列（舞台/应用整体拆除、无渲染循环的环境）。 */
export function flushGpuResourcesNow(renderer) {
  drainQueue(renderer, Infinity);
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
 * @param {object} root Object3D（有 traverse 即可；没有 traverse 的当单个对象处理）
 * @param {object} opts { detach = true 从父级摘下, label, scope = 持有树内部分资源的作用域 }
 * @returns {number} 本次 release 的资源数（去重后）
 */
export function disposeObject3DResources(root, { detach = true, label = '', scope = null } = {}) {
  if (!root) return 0;
  const seen = new Set();
  const lights = [];
  let n = 0;
  const release = (res, what) => {
    if (!res || seen.has(res)) return;
    seen.add(res);
    if (res.isTexture && res.userData?.shared) { pinGpuResource(res, `${label}:shared`); return; }
    if (!scope?.release(res)) releaseGpuResource(res, `${label}:${what}`);
    n += 1;
  };
  const releaseMaterial = (mat) => {
    if (!mat || seen.has(mat)) return;
    for (const k of MATERIAL_TEXTURE_KEYS) release(mat[k], k);
    release(mat, 'material');
  };
  const visit = (obj) => {
    // 房间自有的投影灯负责释放其 shadow.map。离场仍走延迟队列。
    if (obj.isLight) {
      lights.push(obj);
      if (obj.castShadow || obj.shadow?.map) release(obj, 'light');
    }
    // Sprite 共用 three 的模块级几何：任何一处 dispose 都会让后续所有 Sprite 丢顶点缓冲
    if (obj.geometry && !obj.isSprite) release(obj.geometry, 'geometry');
    const m = obj.material;
    if (Array.isArray(m)) for (const x of m) releaseMaterial(x);
    else if (m) releaseMaterial(m);
  };
  if (typeof root.traverse === 'function') root.traverse(visit);
  else visit(root);
  // 灯光 uniform 可能比房间活得久。遍历完再拆父子关系，避免跳过兄弟节点。
  for (const light of lights) {
    if (light.target?.parent === light.parent && light.parent) light.target.removeFromParent();
    light.removeFromParent();
  }
  // three 的共享 Sprite 几何可能长期保留首次绘制的 RenderObject.scene。
  // 整台退出时切断旧 scene 的子树，防止由此一路留住拾取器、单位和战斗桥。
  if (root.isScene) root.clear();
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
    if (parent && !this._closed) parent._children.add(this);
  }

  child(label = 'child') {
    return new GpuResourceScope(`${this.label}/${label}`, this);
  }

  /** 工厂创建 + 自动持有。返回工厂产物本身。 */
  create(factory, label = '') {
    const res = factory();
    if (!res) return res;
    if (res.isObject3D || typeof res.traverse === 'function') this.adopt(res, label);
    else this.own(res, label);
    return res;
  }

  /** 工厂返回复合结果（如卡面烘焙 {texture,...}）：pick 挑出要持有的资源。 */
  createWith(factory, pick, label = '') {
    const out = factory();
    if (!out) return out;
    const res = pick(out);
    if (res) this.own(res, label);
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
    if (!res || this._closed) return res;
    if (this._items.has(res)) return res;
    retainGpuResource(res, label || this.label);
    this._items.add(res);
    return res;
  }

  pin(res, label = '') {
    return pinGpuResource(res, label || this.label);
  }

  release(res) {
    if (!this._items.delete(res)) return false;
    releaseGpuResource(res, this.label);
    return true;
  }

  /** 换件：立即释放（旧资源已脱离渲染路径，不能等三帧）。 */
  disposeNow(res) {
    if (!this._items.delete(res)) return;
    disposeGpuResourceNow(res);
  }

  /** 当前作用域持有新件，完成换挂后只释放本域拥有的旧件。 */
  replace(owner, key, next, label = '') {
    const previous = owner[key];
    if (previous === next) return;
    this.own(next, label);
    if (this._closed) return; // 异步结果晚于离场，回收新件，不再换挂。
    owner[key] = next;
    this.disposeNow(previous);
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
  get closed() { return this._closed; }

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
