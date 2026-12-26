// 结算舞台保留抵达楼层的天空。岸边收剑能看见末班船，登顶能看见观测台。
// 垂直画幅归一为 1，和 towerSky 共用相机。结算内容仍在独立正交层。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { abs, smoothstep, uv, vec4 } from 'three/tsl';
import { GpuResourceScope } from '../gpuResources.js';
import { createTowerTextures } from '../art/towerArt.js';
import { chapterOf } from '../../core/run/towerLayout.js';
import { towerCameraPose, chapterSkyColors } from './towerWilderness.js';
import { buildTowerSky } from './towerSky.js';
import { foldedLetter, glowMap } from './towerFacade.js';

export function buildEndVista(view) {
  const floor = view.floor ?? 1, chapter = chapterOf(floor);
  const won = view.result === 'victory', clouds = won && view.stoppedAtClouds;
  const weather = {
    floor, snow: +(chapter === 0), storm: +(chapter === 1), mist: +(chapter === 2), stars: +(chapter === 3),
    flash: 0, gust: 0, meteor: 0, boltColor: new THREE.Color(0xc4dfff),
  };
  const colors = chapterSkyColors(chapter);
  const sky = buildTowerSky(towerCameraPose(), weather, { paintedBank: chapter === 0 });
  const gpu = new GpuResourceScope('endVista'), art = createTowerTextures(gpu);
  const plane = gpu.create(() => new THREE.PlaneGeometry(1, 1));
  const foreground = new THREE.Group();
  foreground.position.z = -16;
  sky.group.add(foreground);
  const props = new THREE.Group();
  foreground.add(props);

  function image(parent, map, x, y, w, h, order, tint = 0xffffff, opacity = 1) {
    const mat = gpu.create(() => new THREE.MeshBasicMaterial({
      map, transparent: true, depthWrite: false, fog: false, color: tint, opacity,
    }));
    const mesh = new THREE.Mesh(plane, mat);
    mesh.position.set(x, y, 0);
    mesh.scale.set(w, h, 1);
    mesh.renderOrder = order;
    parent.add(mesh);
    return mesh;
  }

  // 暗色只压在字下面，画面两侧保留笔触。
  const shade = gpu.create(() => new MeshBasicNodeMaterial({ transparent: true, fog: false, depthWrite: false }));
  const dx = abs(uv().x.sub(0.5)).mul(3.2);
  const side = smoothstep(0.078, 0.63, dx);
  const bottom = smoothstep(0.25, 0.63, uv().y);
  shade.colorNode = vec4(0.003, 0.007, 0.018, side.mul(won ? -0.67 : -0.44)
    .mul(bottom.mul(0.3).add(0.7)).add(0.93));
  const veil = new THREE.Mesh(plane, shade);
  veil.renderOrder = 10;
  veil.scale.set(3.2, 1.4, 1);
  foreground.add(veil);

  let time = 0, flame = null, letter = null;
  if (clouds) {
    image(props, art.get('挂件_渡船'), 0, 0, 0.31, 0.119, 11, 0xb4c6d0, 0.93);
    image(props, art.get('挂件_暖灯'), -0.079, 0.04, 0.018, 0.028, 12);
    flame = image(props, glowMap(gpu), -0.079, 0.038, 0.093, 0.093, 13, 0xffa34b);
    if (view.carriesLetter) {
      letter = foldedLetter(gpu);
      foreground.add(letter);
    }
  } else if (chapter === 3 && won) {
    // 望远镜朝下，屋顶上唯一的一点亮光随呼吸变暗再亮起。
    image(props, art.get('太虚_星盘'), 0, -0.23, 0.422, 0.423, 8, 0x7790aa);
    image(props, art.get('太虚_塔冠'), 0, 0.042, 0.4, 0.148, 9, 0xadc8e4);
    flame = image(props, glowMap(gpu), 0.008, 0.062, 0.151, 0.151, 11,
      view.weatherEntry === 'sample' ? 0x6dd4ff : 0xffcc86);
  }

  function update(dt, camera) {
    time += dt;
    sky.setAnchorY(0, camera);
    sky.update(dt, colors);
    foreground.scale.setScalar(32 * Math.tan(camera.fov * Math.PI / 360));
    const margin = Math.min(0.65, camera.aspect * 0.335);
    if (clouds) {
      props.position.set(margin + 0.047 * Math.sin(time * 0.21), -0.16 + 0.007 * Math.cos(time * 1.32), 0);
      props.rotation.z = Math.sin(time * 1.63 + 0.31) * 0.04;
      if (letter) {
        // 信只寄一次，从云中掠过船艏，朝来时的方向飞去。
        const t = THREE.MathUtils.clamp((time - 0.95) / 4.85, 0, 1);
        letter.visible = t > 0 && t < 1;
        letter.position.set(margin + 0.24 - t * 0.62, 0.34 - 0.61 * t + 0.043 * Math.sin(t * 9), 0.016);
        letter.rotation.set(-0.52 - 0.32 * Math.sin(t * 9), 0.14, 0.68 - 0.37 * Math.cos(t * 9), 'ZXY');
        letter.material.opacity = Math.min(1, t * 6, (1 - t) * 4);
        letter.scale.setScalar(0.043 * (1 - t * 0.66));
      }
    } else props.position.set(margin, -0.25, 0);
    if (flame) flame.material.opacity = 0.68 + 0.17 * Math.sin(time * 2.3);
  }

  return {
    group: sky.group, update, weather,
    dispose() { sky.dispose(); art.dispose(); gpu.dispose(); },
  };
}
