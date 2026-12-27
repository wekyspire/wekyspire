// bloom 三段链（bright → 半分辨率 H blur → V blur）共享件，TSL 版：
// 体积月光 composer 与 uiScene composer 各持一条，参数各自、实现一份。
// 阈值约定：管路是 HDR 的（HalfFloat 线性），但内容不是
// HDR 创作的——漫反射受光面 ~1~2，阈值必须卡在其上（缺省 1.45），只有乘算推到
// 真 HDR 的自发光体才进 bloom。
// TSL 化：pass 输入 = TextureNode（每帧换 .value 绑新 RT 纹理），标量 = uniform 节点——
// setBloom/render 都只改 `.value`。
import * as THREE from 'three';
import { uniform, texture } from 'three/tsl';
import {
  tslBright, tslBlur,
  makeFullScreenPass, disposeFullScreenPass,
} from './passes.js';
import { releaseGpuResource } from '../gpuResources.js';
import { hasVisibleBloomWriter, renderBloomOffsetPass } from '../fx/bloomOffset.js';
import { createBloomTargetPool } from './bloomTargets.js';

/** 世界与 UI 的参数、材质各自独立。画廊未注入设备池时自行持有。 */
export function createBloomChain({
  prefix, input, pool = createBloomTargetPool(), depthMaterials, scenePass, contexts,
  threshold = 1.45, knee = 0.35, radius = 1.4,
}) {
  const offsetOptions = {
    prefix, depthMaterials, sceneDepth: scenePass?.depthTarget, depthMask: scenePass?.depthMask,
  };
  const params = { threshold, knee, radius };
  let targets = null;
  let offsetLease = null;
  const blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); // 无偏移通道时的兜底
  blackTex.needsUpdate = true;

  // 输入纹理节点（每帧换 .value 重绑——RT ping-pong 的 TSL 惯例）
  const tColor = texture(blackTex);
  const tOffset = texture(blackTex);
  const uOffsetScale = uniform(1);
  const uThreshold = uniform(params.threshold);
  const uKnee = uniform(params.knee);
  const tSrc = texture(blackTex);
  const uDir = uniform(new THREE.Vector2(1, 0));

  const brightScene = makeFullScreenPass(tslBright(tColor, tOffset, uOffsetScale, uThreshold, uKnee));
  const blurScene = makeFullScreenPass(tslBlur(tSrc, uDir));
  const texel = new THREE.Vector2(0.5, 0.5); // 半分辨率 texel（resize 里更新）

  function resize() {
    const { width: w, height: h } = input;
    if (offsetLease && (offsetLease.width !== w || offsetLease.height !== h)) {
      offsetLease.release();
      offsetLease = null;
    }
    const bw = Math.max(1, Math.round(w / 2));
    const bh = Math.max(1, Math.round(h / 2));
    if (targets?.width !== bw || targets.height !== bh) {
      targets?.release();
      targets = pool.acquire(bw, bh);
    }
    texel.set(params.radius / bw, params.radius / bh);
  }

  function render(frame, scene, camera, composite) {
    if (!targets) resize();
    if (!hasVisibleBloomWriter(scene)) {
      blur(frame, null, composite);
      return;
    }
    offsetLease ??= pool.acquireOffset(input.width, input.height);
    offsetLease.use(offset => {
      const draw = () => renderBloomOffsetPass(frame, offset, scene, camera, offsetOptions);
      if (contexts) frame.inRoom(contexts, draw);
      else draw();
      blur(frame, offset, composite);
      frame.discard(offset);
    });
  }

  /** 结果只在本次同步合成期间有效，下一条链会覆盖同尺寸的临时图。 */
  function blur(frame, offset, composite) {
    targets.use((rtA, rtB) => {
      tColor.value = input.texture;
      tOffset.value = offset?.texture ?? blackTex;
      frame.fullscreen(prefix + '.bright', rtA, brightScene, { reads: offset ? [input, offset] : [input] });
      tSrc.value = rtA.texture;
      uDir.value.set(texel.x, 0);
      frame.fullscreen(prefix + '.blurX', rtB, blurScene, { reads: [rtA] });
      tSrc.value = rtB.texture;
      uDir.value.set(0, texel.y);
      frame.fullscreen(prefix + '.blurY', rtA, blurScene, { reads: [rtB] });
      composite(rtA);
      frame.discard(rtA);
      frame.discard(rtB);
    });
  }

  /** 实时改参（调试页 A/B 用；不动 shader 编译，只改 uniform）。 */
  function setBloom({ threshold: t, knee: k, radius: r, offsetScale: o } = {}) {
    if (Number.isFinite(t)) { params.threshold = t; uThreshold.value = t; }
    if (Number.isFinite(k)) { params.knee = k; uKnee.value = k; }
    if (Number.isFinite(o)) { params.offsetScale = o; uOffsetScale.value = o; }
    if (Number.isFinite(r)) {
      params.radius = r;
      if (targets) texel.set(r / targets.width, r / targets.height);
    }
  }

  function dispose() {
    targets?.release();
    offsetLease?.release();
    offsetLease = null;
    targets = null;
    releaseGpuResource(blackTex);
    disposeFullScreenPass(brightScene);
    disposeFullScreenPass(blurScene);
  }

  return { render, resize, dispose, setBloom, params };
}
