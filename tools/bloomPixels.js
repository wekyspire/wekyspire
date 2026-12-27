// 仅在浏览器验收页导入。把世界/前景的偏移图各复制一份，读回真实 GPU 像素。
// 同一面片既覆盖遮挡物又伸到两侧，能区分深度被清掉和颜色没有清干净两类问题。
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { texture } from 'three/tsl';
import { RenderFrame } from '../src/stage/pipeline/RenderFrame.js';
import { createRenderTargets } from '../src/stage/pipeline/targets.js';
import { createBloomTargetPool } from '../src/stage/post/bloomTargets.js';
import { makeFullScreenPass, disposeFullScreenPass, passUV, additiveLight } from '../src/stage/post/passes.js';
import { setBloomWriter, renderBloomOffsetPass, createBloomDepthMaterials } from '../src/stage/fx/bloomOffset.js';
import { disposeObject3DResources, flushGpuResourcesNow } from '../src/stage/gpuResources.js';

function panel(scene, width, z, red, writer = false) {
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(red, 0, 0), fog: false });
  if (writer) {
    additiveLight(mat);
    mat.opacity = 0.5;
    mat.depthWrite = false;
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, 2), mat);
  mesh.position.z = z;
  scene.add(mesh);
  if (writer) setBloomWriter(mesh);
  return mesh;
}

export async function checkBloomPixels() {
  const renderer = new WebGPURenderer({ antialias: true });
  await renderer.init();
  const device = renderer.backend.device;
  const errors = [];
  device.addEventListener('uncapturederror', e => errors.push(e.error.message));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.position.z = 5;
  const world = new THREE.Scene(), ui = new THREE.Scene();
  panel(world, 2, 0, 2.5, true);
  const wall = panel(world, 0.75, 1, 1);
  wall.layers.set(6); // 模拟不在常规相机层的延迟房间墙体。
  panel(ui, 0.5, 0, 0.5, true);

  const frame = new RenderFrame(), depth = createBloomDepthMaterials();
  const pool = createBloomTargetPool(), copies = createRenderTargets('test');
  const a = copies.add('world'), b = copies.add('ui'), c = copies.add('reference');
  const separate = copies.add('separate', { depth: 'test' });
  const width = 128, height = 64;
  copies.resize(width, height);
  const first = pool.acquireOffset(width, height), second = pool.acquireOffset(width, height);
  const source = texture(separate.texture, passUV);
  const pass = makeFullScreenPass(source);
  const draw = (target, name, out, scene) => {
    renderBloomOffsetPass(frame, target, scene, camera, {
      prefix: name, depthMaterials: scene === world ? depth : null, depthMask: wall.layers.mask,
    });
    source.value = target.texture;
    frame.fullscreen(name + '.copy', out, pass, { reads: [target] });
    frame.discard(target);
  };

  try {
    let shared;
    for (let i = 0; i < 3; i++) {
      frame.run(renderer, () => {
        first.use(target => { shared = target; draw(target, 'world', a, world); });
        second.use(target => {
          if (shared !== target) throw new Error('同尺寸目标未复用');
          draw(target, 'ui', b, ui);
        });
        draw(separate, 'reference', c, ui);
      });
    }
    const [back, front, ref] = await Promise.all([a, b, c].map(rt =>
      renderer.readRenderTargetPixelsAsync(rt, 0, 0, width, height)));
    let different = 0, wrong = 0;
    const half = THREE.DataUtils.fromHalfFloat;
    for (let i = 0; i < width * height; i++) {
      const x = i % width, channel = i * 4;
      if (half(back[channel]) !== (x >= 40 && x < 88 ? 0 : 1.25)) wrong++;
      if (half(front[channel]) !== (x >= 48 && x < 80 ? 0.25 : 0)) wrong++;
      for (let k = channel; k < channel + 4; k++) if (front[k] !== ref[k]) different++;
    }
    await device.queue.onSubmittedWorkDone();
    return { pixels: width * height, errors, different, wrong };
  } finally {
    disposeFullScreenPass(pass);
    depth.dispose();
    first.release();
    second.release();
    pool.dispose();
    copies.dispose();
    disposeObject3DResources(world);
    disposeObject3DResources(ui);
    flushGpuResourcesNow(renderer);
    renderer.dispose();
  }
}
