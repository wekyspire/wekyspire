// 近墙在左，远墙在右。画面两个不同的 tile 各放一盏半径小于图块宽度的点光。
// GPU 必须读对该图块的深度、灯表的行和屏幕 Y 方向，才能同时点亮两处。
import * as THREE from 'three';
import { MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { RenderFrame } from '../src/stage/pipeline/RenderFrame.js';
import { createRenderTargets } from '../src/stage/pipeline/targets.js';
import { createDeferredShading } from '../src/stage/post/deferredShading.js';
import { disposeObject3DResources, flushGpuResourcesNow } from '../src/stage/gpuResources.js';

export async function checkDeferredPixels() {
  const renderer = new WebGPURenderer();
  await renderer.init();
  const errors = [], device = renderer.backend.device;
  device.addEventListener('uncapturederror', e => errors.push(e.error.message));
  const width = 96, height = 64;
  const camera = new THREE.PerspectiveCamera(90, width / height, 0.1, 20);
  camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
  camera.updateProjectionMatrix();
  const scene = new THREE.Scene(), roomGroup = new THREE.Group();
  const moonlight = new THREE.DirectionalLight(0xffffff, 0);
  scene.add(roomGroup, moonlight);
  for (const [center, z] of [[-3, -4], [6, -8]]) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(Math.abs(2 * center), -2 * z),
      new MeshStandardNodeMaterial({ color: 0xffffff }));
    plane.position.set(center, 0, z);
    roomGroup.add(plane);
  }
  const red = new THREE.PointLight(0xff0000, 1, 0.65);
  const blue = new THREE.PointLight(0x0000ff, 2, 1.25);
  red.position.set(-3, 1, -3.6);
  blue.position.set(6, -2, -7.3);
  scene.add(red, blue);

  const frame = new RenderFrame(), targets = createRenderTargets('test');
  const color = targets.add('light', { depth: 'test' });
  const shadow = targets.add('shadow', { depth: 'sampled' });
  shadow.depthTexture.compareFunction = THREE.LessEqualCompare;
  const blank = new THREE.Scene();
  const deferred = createDeferredShading({ scene, roomGroup, moonlight });
  targets.resize(width, height);
  deferred.resize(width, height);

  async function draw() {
    frame.run(renderer, f => {
      f.draw('test.shadow', shadow, blank, camera);
      deferred.renderScenePass(f, scene, camera, color);
    });
    return renderer.readRenderTargetPixelsAsync(color, 0, 0, width, height);
  }

  try {
    const back = await draw();
    // 首次未创建阴影，第二次才绑定真实深度附件，比较采样器的类型必须保持兼容。
    renderer.shadowMap.enabled = true;
    moonlight.castShadow = true;
    moonlight.shadow.map = shadow;
    // 反转灯表顺序，不改灯本身。再关掉两灯，检查有没有上一帧的残留。
    scene.remove(red);
    scene.add(red);
    const reversed = await draw();
    red.visible = blue.visible = false;
    const dark = await draw();
    const half = THREE.DataUtils.fromHalfFloat;
    const rgb = (x, y) => {
      const base = (y * width + x) * 4;
      return [0, 1, 2].map(c => half(back[base + c]));
    };
    const near = rgb(24, 24), far = rgb(72, 40);
    let changed = 0, remaining = 0;
    for (let i = 0; i < back.length; i++) {
      if (back[i] !== reversed[i]) changed++;
      if (i % 4 !== 3 && half(dark[i]) !== 0) remaining++;
    }
    await device.queue.onSubmittedWorkDone();
    return { near, far, changed, remaining, errors };
  } finally {
    deferred.dispose();
    moonlight.shadow.map = null;
    targets.dispose();
    disposeObject3DResources(scene);
    flushGpuResourcesNow(renderer);
    renderer.dispose();
  }
}
