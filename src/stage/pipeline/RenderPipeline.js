import { PCFShadowMap } from 'three';
import { RenderFrame } from './RenderFrame.js';
import { createBloomTargetPool } from '../post/bloomTargets.js';
import { createUiComposer } from '../post/uiComposer.js';
import { createDeferredShading } from '../post/deferredShading.js';
import { releaseSceneList } from '../threeR185.js';
import { createVolumetricMoonlight, moonQualityFromUrl, MOON_QUALITY_PRESETS } from '../scenes/volumetricMoon.js';

// 拾取和布局用 CSS 尺寸。UI 对齐实际背板，世界链额外限制到 CSS 尺寸，
// 避免高 DPI 重复放大体积光。向下取整与 Three 的 CanvasTarget.setSize 一致。
export function renderDimensions(width, height, dpr, maxHeight = Infinity, maxTextureSize = Infinity) {
  const pixelRatio = Math.min(dpr || 1, 2, maxHeight / height, maxTextureSize / Math.max(width, height));
  const drawWidth = Math.max(1, Math.floor(width * pixelRatio));
  const drawHeight = Math.max(1, Math.floor(height * pixelRatio));
  return {
    pixelRatio, drawWidth, drawHeight,
    world: { width: Math.min(width, drawWidth), height: Math.min(height, drawHeight) },
  };
}

// r185 在构建节点时就会跳过未启用的阴影。实战与陈列室都要在首帧前打开。
export function configureMoonShadows(renderer) {
  if (!renderer.shadowMap) return;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
}

// 游戏与画廊共用帧顺序。粒子写完后世界才读，世界合成完 UI 才能复用辉光目标。
// 层牌沿用透视相机，卡牌等 UI 使用正交相机，均不受先前的深度遮挡。
export function submitView(frame, { scene, uiScene, renderView: view }, camera, uiCamera, dt, ui) {
  if (view?.particles) {
    for (const pool of view.particles) pool.update(dt, frame);
  }
  if (view?.world) view.world.render(frame, scene, camera, view.lantern);
  else frame.draw('world.direct', null, scene, camera);
  if (view?.overlay) frame.draw('tower.markers', null, view.overlay, camera, { load: 'depth' });
  if (!uiScene) return;
  if (ui) ui.render(frame, uiScene, uiCamera);
  else frame.draw('ui.direct', null, uiScene, uiCamera, { load: 'depth' });
}

export class RenderPipeline {
  constructor(sizes) {
    this.frame = new RenderFrame();
    this._bloom = createBloomTargetPool();
    this._ui = null;
    this._active = null;
    this._sizes = sizes;
    this._quality = moonQualityFromUrl();
    this.uiPost = true;
  }

  // 房间材质、灯光和时域历史同寿。延迟路径的深度节点需在构建单位/粒子材质前就位。
  createRoomView(scene, room, { deferred = false } = {}) {
    const light = room.moonlight;
    const scenePass = light && deferred
      ? createDeferredShading({ scene, roomGroup: room.group, moonlight: light }) : null;
    const world = light ? createVolumetricMoonlight({
      light, scenePass, march: this._quality, bloomTargets: this._bloom,
    }) : null;
    let disposed = false;
    const view = {
      kind: 'room', world, particles: [],
      depthTest: scenePass?.depthTest,
      setSceneTint: world?.setSceneTint,
      describe: () => [...(world?.describe() ?? []), ...(scenePass?.describe() ?? [])],
      dispose: () => {
        if (disposed) return;
        disposed = true;
        if (this._active?.renderView === view) this._detach();
        view.particles.length = 0;
        try { world?.dispose(); }
        finally { scenePass?.dispose(); } // 还原替换过的材质、图层，再由舞台释放原房间。
      },
    };
    return view;
  }

  // 只保留一次激活所需的输入，避免尺寸更新、帧提交和缓存撤销各自读取不同的舞台。
  activate(renderer, stage, camera, uiCamera) {
    this._detach();
    if (!stage?.uiScene) this._releaseUi();
    if (!stage) return;
    const { scene, uiScene, renderView } = stage;
    this._active = { renderer, scene, uiScene, renderView, camera, uiCamera };
    renderView?.world?.setQuality?.(this._quality);
    this.resize(this._sizes);
  }

  _detach() {
    if (!this._active) return;
    const { renderer, scene, uiScene, renderView, camera, uiCamera } = this._active;
    this._active = null;
    releaseSceneList(renderer, scene, camera);
    releaseSceneList(renderer, renderView?.overlay, camera);
    releaseSceneList(renderer, uiScene, uiCamera);
  }

  resize(sizes) {
    this._sizes = sizes;
    const { world, drawWidth, drawHeight } = sizes;
    this._active?.renderView?.world?.resize(world.width, world.height);
    this._ui?.resize(drawWidth, drawHeight);
  }

  get quality() { return { ...this._quality }; }

  setQuality(tier) {
    if (!Object.hasOwn(MOON_QUALITY_PRESETS, tier)) return;
    this._quality = { ...MOON_QUALITY_PRESETS[tier] };
    this._active?.renderView?.world?.setQuality?.(this._quality);
  }

  setUiPost(on) {
    this.uiPost = !!on;
    if (!this.uiPost) this._releaseUi();
  }

  _releaseUi() {
    this._ui?.dispose();
    this._ui = null;
  }

  draw(dt) {
    const stage = this._active;
    if (!stage) return;
    const { renderer, camera, uiCamera } = stage;
    this.frame.run(renderer, frame => {
      if (stage.uiScene && this.uiPost && !this._ui) {
        this._ui = createUiComposer(this._bloom);
        this._ui.resize(this._sizes.drawWidth, this._sizes.drawHeight);
      }
      submitView(frame, stage, camera, uiCamera, dt, this._ui);
    });
  }

  describe() {
    const view = this._active?.renderView;
    return {
      kind: this._active ? view?.kind ?? 'direct' : 'idle', ui: !!this._ui, bloomPoolBytes: this._bloom.bytes,
      ...this.frame.describe(),
      targets: [
        ...(view?.describe?.() ?? view?.world?.describe() ?? []),
        ...(this._ui?.describe() ?? []), ...this._bloom.describe(),
      ],
    };
  }

  dispose() {
    const view = this._active?.renderView;
    this._detach();
    try { view?.dispose?.(); }
    finally {
      this._releaseUi();
      this._bloom.dispose();
    }
  }
}
