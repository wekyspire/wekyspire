import * as THREE from 'three';
import { GpuResourceScope } from '../gpuResources.js';

// 目标的活期跟随作用域。离场后即禁止再用，即便后端还在等在途帧结束。
const owners = new WeakMap();

export function checkTarget(rt) {
  const owner = owners.get(rt);
  if (!owner) throw new Error('未登记的渲染目标');
  if (owner.gpu.closed) throw new Error('渲染目标已离场 ' + owner.name);
  return owner.name;
}

/**
 * 同一条链按同一基准尺寸缩放。颜色统一用单采样线性 RGBA16F。
 * 辉光只读取 R，但粒子混合还需源 Alpha，不可改成单通道。
 * depth 为 none、test（只做深度测试）、sampled（还要在后续 pass 采样）。
 * 深度附件严禁跨目标复用，Three 缓存的 pass 描述符可能仍指向旧纹理。
 */
export function createRenderTargets(label, parent) {
  const gpu = parent ? parent.child(label) : new GpuResourceScope(label);
  const entries = [];

  function add(id, { depth = 'none', scale = 1, min = 1, channels = null } = {}) {
    if (gpu.closed) throw new Error('渲染目标组已关闭 ' + label);
    if (!['none', 'test', 'sampled'].includes(depth)) throw new Error('未知深度模式 ' + depth);
    const name = label + '.' + id;
    const rt = gpu.own(new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      depthBuffer: depth !== 'none',
      depthTexture: depth === 'sampled' ? gpu.own(new THREE.DepthTexture(2, 2)) : null,
      count: channels?.length ?? 1,
    }), name);
    // MRT 的名字要和 TSL 输出槽严格一致。
    rt.textures.forEach((tex, i) => { tex.name = channels?.[i] ?? name; });
    const entry = { rt, name, gpu, scale, min, depth };
    owners.set(rt, entry);
    entries.push(entry);
    return rt;
  }

  function resize(width, height) {
    if (gpu.closed) throw new Error('渲染目标组已关闭 ' + label);
    let changed = false;
    for (const { rt, scale, min } of entries) {
      const ratio = typeof scale === 'function' ? scale() : scale;
      const w = Math.max(min, Math.round(width * ratio));
      const h = Math.max(min, Math.round(height * ratio));
      if (rt.width === w && rt.height === h) continue;
      rt.setSize(w, h);
      changed = true;
    }
    return changed;
  }

  // 探针只取快照，不能持有 RT 或借机改写尺寸。
  function describe() {
    return entries.map(({ name, rt, depth }) => ({
      name, width: rt.width, height: rt.height, depth, colors: rt.textures.length,
      depthWidth: rt.depthTexture?.image.width, depthHeight: rt.depthTexture?.image.height,
    }));
  }

  return { add, resize, describe, dispose: () => gpu.dispose() };
}
