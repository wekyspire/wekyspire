// uiScene 后处理 composer（TSL 版）：
// 卡牌/按钮/面板/特写渲进「RT + bloom 链」——
//   uiScene → HalfFloat RT（透明底）→ bloom 三段（阈值同世界链 1.45）
//   → 终段 bloom 加算直出**线性 HDR**，premultiplied 合成进帧缓冲。
// 世界和 UI 在线性帧缓冲上叠加。Three 输出时做 tone map + sRGB，
// 不可在此临时改 renderer.toneMapping（见 passes.js 头注）。
// 成立前提 = passes.js 头注释的两条铁律（premultiplied 终段 + additiveLight 约定）。
// 进 bloom 的例子：CardFxLayer 咏唱流光的 HDR 输出（峰值 ~1.9）。
import * as THREE from 'three';
import { uniform, texture } from 'three/tsl';
import {
  tslFinalUi,
  makeFullScreenPass, disposeFullScreenPass,
} from './passes.js';
import { uSceneGrade } from '../fx/sceneMood.js';
import { createBloomChain } from './bloomChain.js';
import { createRenderTargets } from '../pipeline/targets.js';
import { releaseGpuResource } from '../gpuResources.js';

/**
 * 建 uiScene composer。
 * @returns { render(frame, scene, camera), resize(cssW, cssH, dpr), dispose(),
 *            setBloom({threshold,knee,strength,radius}), bloomParams }
 */
export function createUiComposer(bloomTargets) {
  // bloom 参数与世界链同基准（threshold 1.45：只有 HDR 溢出发光件进 bloom）；
  // strength 略高（0.5 vs 0.42）：UI 光晕是纯加算叠在世界画面上，量级天然偏小
  const bloomParams = { threshold: 1.45, knee: 0.35, strength: 0.5, radius: 1.4 };
  const targets = createRenderTargets('ui');
  const rt = targets.add('color', { depth: 'test' });
  const bloom = createBloomChain({ prefix: 'ui', input: rt, pool: bloomTargets, ...bloomParams });

  // 终段纹理/标量节点（.value 每帧重绑）
  const blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blackTex.needsUpdate = true;
  const tColor = texture(blackTex);
  const tBloom = texture(blackTex);
  const uBloom = uniform(bloomParams.strength);
  const finalScene = makeFullScreenPass(tslFinalUi(tColor, tBloom, uBloom, uSceneGrade));
  {
    // 铁律①：终段 premultiplied 合成（rgb 已是预乘色，不再乘 alpha）
    const mat = finalScene.children[0].material;
    mat.blending = THREE.CustomBlending;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrc = THREE.OneFactor;
    mat.blendDst = THREE.OneMinusSrcAlphaFactor;
    mat.blendSrcAlpha = THREE.OneFactor;
    mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    mat.transparent = true;
  }

  function resize(w, h, dpr = 1) {
    targets.resize(w * dpr, h * dpr);
    bloom.resize();
  }

  function render(frame, scene, camera) {
    frame.draw('ui.color', rt, scene, camera, { load: 'transparent' });
    bloom.render(frame, scene, camera, result => {
      tColor.value = rt.texture;
      tBloom.value = result.texture;
      // 预乘色叠加进世界帧缓冲，保留背景。tone 与 sRGB 留给 Three 输出。
      frame.fullscreen('ui.composite', null, finalScene, { reads: [rt, result], load: 'load' });
    });
  }

  /** 实时改 bloom（调试/调参用；只 uniform）。 */
  function setBloom({ threshold, knee, strength, radius } = {}) {
    if (Number.isFinite(threshold)) bloomParams.threshold = threshold;
    if (Number.isFinite(knee)) bloomParams.knee = knee;
    if (Number.isFinite(radius)) bloomParams.radius = radius;
    bloom.setBloom({ threshold, knee, radius });
    if (Number.isFinite(strength)) { bloomParams.strength = strength; uBloom.value = strength; }
  }

  function dispose() {
    targets.dispose();
    releaseGpuResource(blackTex);
    bloom.dispose();
    disposeFullScreenPass(finalScene);
  }

  return {
    render, resize, dispose, setBloom, bloomParams, describe: targets.describe,
    // 调参口（与 volumetricMoon 同惯例）
    _nodes: { tColor, tBloom, uBloom },
    // 调试探针口：色彩空间链排查用（读回 uiRT 线性像素）
    _rt: rt,
    _finalScene: finalScene,
  };
}
