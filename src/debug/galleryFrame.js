// 画廊保留各自的时间、相机和调参面板，提交顺序、故障还原和离场回收与游戏相同。
import { RenderFrame } from '../stage/pipeline/RenderFrame.js';
import { submitView } from '../stage/pipeline/RenderPipeline.js';
import { flushGpuResources } from '../stage/gpuResources.js';

export function createGalleryFrame(renderer) {
  const frame = new RenderFrame();
  return function draw({ scene, camera, world, lantern, particles, dt, uiScene, uiCamera, ui }) {
    const stage = { scene, uiScene, renderView: { world, lantern, particles } };
    try {
      frame.run(renderer, f => submitView(f, stage, camera, uiCamera, dt, ui));
    } finally {
      flushGpuResources(renderer);
    }
  };
}
