// bloom intensity offset 通道（的 bloom pass 增强，「根治」方案）：
// 问题：HDR 阈值创作约定下，想让某区域起晕只能把颜色乘算推过阈——峰值贴阈会让
// bloom 断断续续、糊成白色斑块；「拉爆 HDR」又会烧掉颜色本身。
// 根治 = 场景渲染之外另渲一张「bloom 强度偏移」RT（R 通道），bright 段在阈值判定前
// 把它加和到亮度上——绘制结果因此能**主动声明「我这里要多强的晕」**，
// 颜色本体保持干净（白炙 = 干净白 + offset 起晕，不靠拉爆）。
// 注意：offset 只放大「已有颜色」的起晕权重（bright 段输出 = 颜色 × 权重）——
// 黑像素加 offset 也晕不出光，想要光就得给点底色。
//
// FX 侧写法：
//   · 内建材质补丁（unitBodyFx）：shade 返回 vec4（rgb=色，a=偏移），补丁尾段覆写；
//   · 想进偏移 pass 的对象：setBloomWriter(obj3D)（挂 BLOOM_LAYER）。
//   · 偏移 pass 里材质按各自语义重写输出（offset 值进 R 通道），主渲染零影响。
//
// 场景颜色绘完后，只有可见写入件才触发偏移绘制。世界链先预填深度并清黑，
// 再保留遮挡绘制 BLOOM_LAYER。UI 只需清黑再绘制该层。
// ⚠ 世界链的 offsetRT 不共享场景深度纹理：渲染通道描述符按 RT 缓存、失效判据不含
// 深度纹理身份，第二个 RT 首用会触发共享深度 needsUpdate → 纹理销毁重建 →
// 第一个 RT 的缓存描述符永久引用已销毁纹理。故世界链用「独立深度 + depth-only
// 预填」（传入本房间的深度材质）。
import * as THREE from 'three';
import { uniform } from 'three/tsl';
import { GpuResourceScope } from '../gpuResources.js';

/** 偏移 pass 专用层。延迟房间层另占第 6 层。 */
export const BLOOM_LAYER = 7;

/** 偏移 pass 开关：全体 FX 材质共享同一 uniform 实例，composer 渲偏移 pass 前后翻转。
 *  TSL UniformNode（.value 读写，FX 材质的 colorNode 直接引用）。 */
export const bloomPassFlag = uniform(0);

/** 把对象挂上/摘出偏移 pass 层（递归子级；FX 件的 group 根一次调用即可）。 */
export function setBloomWriter(obj, on = true) {
  obj.traverse((o) => { if (on) o.layers.enable(BLOOM_LAYER); else o.layers.disable(BLOOM_LAYER); });
}

/** depth-only 预填材质：按「是否镂空 + alphaMap」签名缓存，每件只建一次、建后永不改值。
 *  ⚠ 不用 scene.overrideMaterial 做预填（每帧资源 churn 根源）：
 *  渲染器的 override 模拟会把每个对象的 alphaTest 逐个拷到共享 override 材质上，而
 *  r185 的 alphaTest 是 version++ 的 accessor——共享材质 version/cacheKey 随对象序列
 *  来回翻转（0↔0.5），RenderObjects 版本比对每渲染遍失配 → renderObject/绑定组/UBO
 *  每帧销毁重建（bindingBuffer 反复 destroy，纯每帧行为、无任何定时器参与）。
 *  逐对象替换材质则键全程稳定，首帧建缓存后零 churn；深度语义与 overrideMaterial
 *  预填等价（colorWrite:false + 逐对象 alphaTest/alphaMap 镂空；transparent 双面双趟在纯深度
 *  预填里不改变最终深度，故不复制）。 */
export function createBloomDepthMaterials() {
  // three 在材质上注册指向 RenderObject 的 dispose 监听。跨房间缓存会把旧场景也留下。
  const gpu = new GpuResourceScope('bloomDepth');
  const mats = new Map();
  function get(src) {
    const cutout = src.alphaTest > 0;
    const key = cutout ? `${src.alphaTest}:${src.alphaMap?.uuid ?? '-'}` : 'solid';
    if (!mats.has(key)) {
      const m = gpu.own(new THREE.MeshBasicMaterial({ colorWrite: false }));
      // alphaMap 只借用，仍由原材质的持有者管理。
      if (cutout) { m.alphaTest = src.alphaTest; m.alphaMap = src.alphaMap ?? null; }
      mats.set(key, m);
    }
    return mats.get(key);
  }
  return { get, dispose() { mats.clear(); gpu.dispose(); } };
}

// 没有可见写入件时直接让 bright 采样黑色。不要读取上帧残留的偏移，
// 也无需为一张黑图分配、绑定、清空整屏附件。
export function hasVisibleBloomWriter(scene) {
  const mask = 1 << BLOOM_LAYER;
  let found = false;
  scene.traverseVisible(o => {
    if (found || !o.material || (o.layers.mask & mask) === 0) return;
    if (o.material.visible === false || o.geometry?.drawRange.count === 0 || o.count === 0) return;
    found = true;
  });
  return found;
}

export function renderBloomOffsetPass(frame, target, scene, camera, {
  prefix, depthMaterials, sceneDepth, depthMask = 0,
}) {
  const prevFlag = bloomPassFlag.value;
  const patchedLights = [];

  try {
    if (depthMaterials) {
      // 颜色清为透明黑，只写深度。后续 offset 必须保留这次的遮挡。
      const swaps = [];
      try {
        scene.traverseVisible(o => {
          const src = o.material;
          if (!src) return;
          const depth = Array.isArray(src) ? src.map(depthMaterials.get) : depthMaterials.get(src);
          swaps.push([o, src]);
          o.material = depth;
        });
        // 实验路径把房间墙体移到了 G-buffer 层，预填仍需计入其遮挡。
        frame.draw(prefix + '.depth', target, scene, camera, {
          load: 'transparent', shadows: false, layerMask: camera.layers.mask | depthMask,
        });
      } finally {
        for (const [o, src] of swaps) o.material = src;
      }
    }

    bloomPassFlag.value = 1;
    // 灯临时挂上辉光层，让两次绘制的 lightsNode 缓存键一致，避免管线逐帧重建。
    const bloomMask = 1 << BLOOM_LAYER;
    scene.traverse(o => {
      if (o.isLight && (o.layers.mask & bloomMask) === 0) {
        patchedLights.push(o);
        o.layers.enable(BLOOM_LAYER);
      }
    });
    frame.draw(prefix + '.offset', target, scene, camera, {
      load: depthMaterials ? 'load' : 'transparent', layerMask: bloomMask, shadows: false,
      reads: sceneDepth ? [sceneDepth] : undefined, // 延迟路径的软粒子仍采样场景深度
    });
    return target;
  } finally {
    for (const light of patchedLights) light.layers.disable(BLOOM_LAYER);
    bloomPassFlag.value = prevFlag;
  }
}
