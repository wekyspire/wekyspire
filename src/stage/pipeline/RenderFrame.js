import { Color } from 'three';
import { FULL_SCREEN_CAMERA } from '../post/passes.js';
import { checkTarget } from './targets.js';

// 同步提交，一帧只进一次 run。保留少量步骤名供故障报告使用，不保留上帧场景或纹理。
// 所有读写声明都针对整张目标（包括附件）。屏幕用 null 表示，只可输出或叠画。
export class RenderFrame {
  constructor() {
    this._renderer = null;
    this._written = new Set();
    this._commits = [];
    this._clearColor = new Color();
    this._passes = [];
    this.failedPass = null;
  }

  describe() {
    return { passes: this._passes.slice(), failedPass: this.failedPass };
  }

  run(renderer, submit) {
    if (this._renderer) throw new Error('不能嵌套提交渲染帧');
    this._passes.length = 0;
    this.failedPass = null;
    this._active = 'frame.begin';
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const mip = renderer.getActiveMipmapLevel();
    const mrt = renderer.getMRT();
    const { autoClear, autoClearColor, autoClearDepth, autoClearStencil } = renderer;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this._clearColor);
    this._renderer = renderer;
    try {
      try {
        renderer.setMRT(null);
        this._active = null;
        if (submit(this)?.then) throw new Error('帧提交不能跨越 await');
      } finally {
        renderer.autoClear = autoClear;
        renderer.autoClearColor = autoClearColor;
        renderer.autoClearDepth = autoClearDepth;
        renderer.autoClearStencil = autoClearStencil;
        renderer.setClearColor(this._clearColor, alpha);
        renderer.setMRT(mrt);
        renderer.setRenderTarget(target, face, mip);
      }
      // 任何一道绘制（包括最后的 UI）失败，都保留上次成功帧的时域历史。
      this._active = 'frame.commit';
      for (const commit of this._commits) commit();
    } catch (error) {
      this.failedPass = this._active ?? 'frame';
      throw error;
    } finally {
      this._renderer = null;
      this._active = null;
      this._commits.length = 0;
      this._written.clear();
    }
  }

  onCommit(commit) {
    if (!this._renderer) throw new Error('当前没有正在提交的帧');
    this._commits.push(commit);
  }

  get shadowsEnabled() { return this._renderer.shadowMap.enabled; }

  // 临时图归还后，下一个借用者必须重新写入，不能拿上一条链的结果充当自己的输入。
  discard(target) { this._written.delete(target); }

  // r185 的房间离屏上下文仅在此同步区间借给 Three，屏幕和 UI 仍用设备上下文。
  inRoom(contexts, draw) { return contexts.draw(this._renderer, draw); }

  _begin(name, reads, target) {
    if (!this._renderer || this._active) throw new Error('非法的绘制时机 ' + name);
    this._active = name;
    if (!reads) return;
    for (const input of reads) {
      const label = checkTarget(input);
      if (input === target) throw new Error(name + ' 同时采样并写入 ' + label);
      if (!this._written.has(input)) throw new Error(name + ' 读取前尚未写入 ' + label);
    }
  }

  _end() {
    this._passes.push(this._active);
    this._active = null;
  }

  compute(name, nodes, reads) {
    this._begin(name, reads);
    this._renderer.compute(nodes);
    this._end();
  }

  fullscreen(name, target, scene, options) {
    this.draw(name, target, scene, FULL_SCREEN_CAMERA, options);
  }

  // clear 清底，transparent 清透明黑，load 保留颜色和深度，depth 只清深度。
  // 让 Three 在本次 render 的 loadOp 中完成清除，避免先 clear 又自动清第二次。
  draw(name, target, scene, camera, {
    reads, history, load = 'clear', layerMask, shadows = true, mrt = null,
  } = {}) {
    this._begin(name, reads, target);
    const label = target === null ? 'screen' : checkTarget(target);
    if (history) {
      checkTarget(history);
      if (history === target || this._written.has(history)) throw new Error(name + ' 时域历史已被覆盖');
    }
    const preserve = load === 'load' || load === 'depth';
    if (preserve && !this._written.has(target)) throw new Error(name + ' 叠画前未初始化 ' + label);
    if (!preserve && load !== 'clear' && load !== 'transparent') throw new Error('未知清屏方式 ' + load);

    const r = this._renderer;
    const mask = camera.layers.mask;
    const shadowAuto = r.shadowMap.autoUpdate;
    const background = scene.background;
    const alpha = r.getClearAlpha();
    try {
      r.setRenderTarget(target);
      if (mrt) r.setMRT(mrt);
      if (layerMask !== undefined) camera.layers.mask = layerMask;
      if (!shadows) r.shadowMap.autoUpdate = false;
      // Three 遇到 scene.background 颜色会强制清屏，叠画时必须隔离。
      if (load !== 'clear') scene.background = null;
      if (load === 'transparent') r.setClearColor(0, 0);
      r.autoClear = load !== 'load';
      r.autoClearColor = !preserve;
      r.autoClearDepth = r.autoClearStencil = load !== 'load';
      r.render(scene, camera);
    } finally {
      camera.layers.mask = mask;
      scene.background = background;
      r.shadowMap.autoUpdate = shadowAuto;
      if (load === 'transparent') r.setClearColor(this._clearColor, alpha);
      if (mrt) r.setMRT(null);
    }
    this._written.add(target);
    this._end();
  }
}
