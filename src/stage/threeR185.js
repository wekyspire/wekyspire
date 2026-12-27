// Three r185 的兼容处理（升级 three 时重测 tools/gpuSoak.mjs）。
// 私有 API 集中在这里，不改原型，不直接碰 GPUBuffer。其他版本或后端结构
// 不匹配时交给 three 自己处理。
import { REVISION } from 'three';

function supported(renderer) {
  return REVISION === '185' && renderer?.backend?.isWebGPUBackend;
}

// 图片异步补进已登记的占位纹理后，r185 的 memoryMap 仍记着占位时的字节数。
// 只在诊断采样时按当前尺寸重估。不改登记值，销毁时 three 仍用原值扣账。
export function estimateTextureBytes(renderer) {
  const info = renderer?.info;
  const recorded = info?.memory?.texturesSize;
  if (!supported(renderer) || !Number.isFinite(recorded) || !(info.memoryMap instanceof Map) ||
      typeof info._getTextureMemorySize !== 'function') return recorded;
  let bytes = recorded;
  try {
    for (const [tex, size] of info.memoryMap) {
      if (!tex.isTexture || tex.isRenderTargetTexture || tex.isDepthTexture || tex.isCompressedTexture) continue;
      bytes += info._getTextureMemorySize(tex) - size;
    }
    return Number.isFinite(bytes) && bytes >= 0 ? bytes : recorded;
  } catch {
    // 设备丢失或拆台期间，图像可能已经释放。不能为估算中断故障记录。
    return recorded;
  }
}

// r185 的 Geometries.initGeometry 在销毁监听中捕获首次使用者的 RenderObject。
// Sprite 的几何全局共享，会让首次使用的 scene 一直活着。即使 scene.clear()，
// 以该 scene 和常驻相机为键的 RenderList 仍通过 renderItems 持有整批旧物件。
// 只删除已离场的配对。绝不能销毁共享几何，或清空其他相机仍在用的列表。
export function releaseSceneList(renderer, scene, camera) {
  if (!supported(renderer) || !scene || !camera) return;
  const lists = renderer._renderLists?.lists;
  if (typeof lists?.delete === 'function') lists.delete([scene, camera]);
}

// · Geometries.initGeometry 只删第一个 RenderObject 的属性。阴影先画时通常只有
//   position，主渲染后来上传的 normal、color 等不会经过 Attributes.delete。
// · compute 独占的 StorageBufferAttribute 没有几何，dispose 事件也没有对应监听。
// 只在原生 dispose 之后处理已经退役、仍有后端记录的属性。
export function releaseRemainingAttributes(renderer, retired, retained) {
  if (!retired.length || !supported(renderer)) return;
  const attributes = renderer?._attributes;
  const geometries = renderer?._geometries?._geometryDisposeListeners;
  if (!(geometries instanceof Map) ||
      typeof attributes?.has !== 'function' || typeof attributes.delete !== 'function') return;

  const remaining = new Set();
  function collect(attr) {
    // 交错属性的底层 data 可能被多个视图共享，不能按视图销毁。
    if (attr?.isBufferAttribute && !attr.isInterleavedBufferAttribute &&
        attributes.has(attr) && !retained(attr)) remaining.add(attr);
  }
  for (const res of retired) {
    if (res.isBufferGeometry) {
      for (const attr of Object.values(res.attributes)) collect(attr);
    } else collect(res);
  }
  if (!remaining.size) return;

  // 同一批离场只检查一次仍在用的几何，排除共用的属性。
  for (const geometry of geometries.keys()) {
    remaining.delete(geometry.index);
    for (const attr of Object.values(geometry.attributes)) remaining.delete(attr);
    for (const list of Object.values(geometry.morphAttributes)) {
      for (const attr of list) remaining.delete(attr);
    }
    if (!remaining.size) return;
  }
  for (const attr of remaining) attributes.delete(attr);
}

// Bindings._update 在纹理上登记反向引用，_destroyBindings 在最后一个使用者
// 退出后只从 Bindings 删除，常驻纹理的 Set 仍留着退役的绑定组和旧 uniform。
// 在整批原生 dispose 完成后，只摘掉 three 自己已经注销的组。
export function pruneRetiredBindings(renderer) {
  if (!supported(renderer)) return;
  const tracked = renderer.info?.memoryMap;
  const textures = renderer._textures, bindings = renderer._bindings;
  if (!(tracked instanceof Map) || typeof textures?.has !== 'function' ||
      typeof textures.get !== 'function' || typeof bindings?.has !== 'function') return;
  for (const texture of tracked.keys()) {
    if (!texture.isTexture || !textures.has(texture)) continue;
    const groups = textures.get(texture).bindGroups;
    if (!(groups instanceof Set)) continue;
    for (const group of groups) if (!bindings.has(group)) groups.delete(group);
  }
}

// r185 NodeBuilder 以 RenderContext 为键，强持有该上下文用过的灯光绑定。
// 同格式的 RT 默认共用上下文，换房并不换键。只在同步的世界离屏绘制期间
// 使用房间自己的上下文表，地图、UI、屏幕输出仍共用 renderer 原表。
export function createRoomRenderContexts() {
  let local = null;
  return {
    draw(renderer, draw) {
      const prev = renderer._renderContexts;
      if (!supported(renderer) || typeof prev?.get !== 'function' ||
          typeof prev.dispose !== 'function' || typeof prev.constructor !== 'function' ||
          prev.constructor === Object) return draw();
      local ??= new prev.constructor(renderer);
      renderer._renderContexts = local;
      try { return draw(); }
      finally { renderer._renderContexts = prev; }
    },
    dispose() { local?.dispose(); local = null; },
  };
}
