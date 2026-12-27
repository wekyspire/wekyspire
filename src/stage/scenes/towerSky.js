// 塔外更远的天景。远云用两幅独立笔触，近云由 towerClouds 读场景深度。
// 针对塔机位的视锥，按画面高度给天体定尺寸。相机仍能绕塔微移，层牌不吃这些效果。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { mix, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { GpuResourceScope } from '../gpuResources.js';
import { createTowerTextures } from '../art/towerArt.js';
import { CAMERA_FOV } from '../StageManager.js';

const W = 16 / 9;
const DIST = 580;
const smooth = THREE.MathUtils.smoothstep;
const clamp = THREE.MathUtils.clamp;
const px = x => (x - 0.5) * W;

// 固定星图和闪电分支只烘一次，不读游戏的随机流。
function rng(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function starField(g, w, h) {
  const rand = rng(914);
  for (let i = 0; i < 680; i++) {
    const x = rand() * w, y = rand() * h;
    const k = Math.pow(rand(), 4);
    const r = 0.45 + 0.92 * k;
    g.globalAlpha = 0.32 + 0.62 * k;
    g.fillStyle = i % 7 ? '#bedcff' : '#ffe4c9';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    if (k > 0.93) {
      g.globalAlpha = 0.36;
      g.fillRect(x - 3.1, y - 0.45, 6.2, 0.9);
      g.fillRect(x - 0.48, y - 4.2, 0.96, 8.4);
    }
  }
}

function shootingStar(g, w, h) {
  const streak = g.createLinearGradient(0, 0, w, 0);
  streak.addColorStop(0, 'rgba(110,160,255,0)');
  streak.addColorStop(0.7, 'rgba(150,199,255,0.5)');
  streak.addColorStop(1, '#fffde8');
  g.fillStyle = streak;
  g.beginPath();
  g.moveTo(0, h * 0.5); g.lineTo(w - 18, h * 0.5 - 1.6); g.lineTo(w - 18, h * 0.5 + 1.6); g.fill();
  const glow = g.createRadialGradient(w - 18, h * 0.5, 1.8, w - 18, h * 0.5, 16);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(0.18, '#a9dfff');
  glow.addColorStop(1, 'rgba(135,186,255,0)');
  g.fillStyle = glow;
  g.fillRect(w - 36, 0, 36, h);
}

function forkedBolt(g, w, h) {
  const rand = rng(121);
  // 先确定折点，再用相同骨架描一圈雾晕与一道亮芯。
  function branch(x, y, dx, dy, width, generations) {
    const steps = Math.max(8, Math.round(dy / 6));
    const path = new Path2D();
    path.moveTo(x, y);
    for (let i = 1; i <= steps; i++) {
      x += dx / steps + (rand() - 0.5) * (i % 5 === 0 ? 53 : 17) * width / 2.4;
      y += dy / steps + (rand() - 0.5) * 8;
      path.lineTo(x, y);
      if (generations && i % 15 === 5) {
        branch(x, y, (rand() > 0.5 ? 1 : -1) * (48 + rand() * 98), dy * (0.17 + rand() * 0.12),
          width * 0.46, generations - 1);
      }
    }
    g.lineJoin = 'round'; g.strokeStyle = '#fff';
    for (const [size, opacity] of [[9, 0.055], [3.4, 0.16], [1, 0.95]]) {
      g.lineWidth = width * size;
      g.globalAlpha = opacity;
      g.stroke(path);
    }
  }
  branch(w * 0.39, 0, w * 0.15, h * 0.94, 2.55, 2);
  const fade = g.createLinearGradient(0, 0, 0, h);
  fade.addColorStop(0, 'white'); fade.addColorStop(0.61, 'white'); fade.addColorStop(0.97, 'transparent');
  g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in';
  g.fillStyle = fade; g.fillRect(0, 0, w, h);
}

export function buildTowerSky(pose, weather, { paintedBank = false } = {}) {
  const scope = new GpuResourceScope('towerSky');
  const art = createTowerTextures(scope);
  const group = new THREE.Group();
  group.name = 'towerSky';
  group.position.copy(pose.position);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4()
    .lookAt(pose.position, pose.lookAt, new THREE.Vector3(0, 1, 0)));
  const layers = new THREE.Group();
  layers.position.z = -DIST;
  layers.scale.setScalar(DIST * 2 * Math.tan(CAMERA_FOV * Math.PI / 360));
  group.add(layers);

  const plane = scope.create(() => new THREE.PlaneGeometry(1, 1));
  function layer(material, w, h, order) {
    material.depthWrite = false;
    material.fog = false;
    const mesh = new THREE.Mesh(plane, scope.own(material));
    mesh.renderOrder = order;
    mesh.scale.set(w, h, 1);
    layers.add(mesh);
    return mesh;
  }
  function bake(w, h, draw) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    draw(canvas.getContext('2d'), w, h);
    const map = scope.create(() => new THREE.CanvasTexture(canvas));
    map.colorSpace = THREE.SRGBColorSpace;
    return map;
  }
  function luminous(texture, w, h, order) {
    return layer(new THREE.MeshBasicMaterial({
      map: texture, transparent: true, blending: THREE.AdditiveBlending,
    }), w, h, order);
  }

  const top = uniform(new THREE.Color());
  const bottom = uniform(new THREE.Color());
  const moon = uniform(1);
  const moonPos = uniform(new THREE.Vector2());
  const disk = uniform(0);
  const backdrop = new MeshBasicNodeMaterial();
  // 一轮冷月在高空，薄云从月前渡过。月盘、内晕和散射圈分开，避免白圈硬贴天空。
  const d = uv().sub(0.5).mul(vec2(2.72, 1.20)).sub(moonPos).length();
  const halo = smoothstep(0.0, 0.34, d).oneMinus().pow(2).mul(0.13)
    .add(smoothstep(0, 0.108, d).oneMinus().mul(0.12))
    .add(smoothstep(0.028, 0.041, d).oneMinus().mul(disk));
  backdrop.colorNode = vec4(mix(bottom, top, smoothstep(0.2, 0.95, uv().y))
    .add(vec3(0.88, 0.92, 1).mul(moon.mul(halo))), 1);
  layer(backdrop, 2.72, 1.20, -20);
  const galaxyMap = art.get('远景_星河');
  galaxyMap.wrapS = THREE.MirroredRepeatWrapping;
  galaxyMap.repeat.x = 1.29;
  galaxyMap.offset.x = -0.145;
  const galaxy = layer(new THREE.MeshBasicMaterial({ map: galaxyMap, transparent: true }), 2.72, 1.19, -19);
  galaxy.material.color.setScalar(1.76);
  const stars = luminous(bake(1632, 918, starField), 2.23, 1.25, -18);
  const meteor = luminous(bake(384, 40, shootingStar), 0.41, 0.045, -17);
  const bolt = luminous(bake(536, 666, forkedBolt), 0.93, 1.12, -16);
  const cloudMap = art.get('远景_云带');
  cloudMap.wrapS = THREE.MirroredRepeatWrapping;

  function cloudBand(thin, size, repeats, order) {
    const scroll = uniform(0);
    const tint = uniform(new THREE.Color());
    const m = new MeshBasicNodeMaterial({ transparent: true });
    const sample = texture(cloudMap, vec2(uv().x.mul(repeats).add(scroll), uv().y.mul(0.5).add(thin ? 0.5 : 0)));
    m.colorNode = vec4(sample.rgb.mul(tint), sample.a);
    const band = layer(m, 2.72, size, order);
    return { band, tint, scroll };
  }
  const canopy = cloudBand(false, -0.70, 1.13, -15);
  const silk = cloudBand(true, 0.52, 1.42, -14);
  const distant = cloudBand(false, 0.64, 1.18, -13);
  const close = cloudBand(false, 0.74, 1.63, -12);
  const veil = cloudBand(true, 0.91, 1.26, -7);
  // 薄雾放到塔身与镜头之间。按深度缩小，维持相同视角。
  const nearScale = 23 / DIST;
  veil.band.scale.multiplyScalar(nearScale);
  veil.band.position.z = (DIST - 23) / layers.scale.z;
  // 只有结算舞台使用画出的远丘。爬塔时脚下的雪原是独立的世界几何。
  let snowbank;
  if (paintedBank) {
    const bankMat = new MeshBasicNodeMaterial({ transparent: true });
    const bank = texture(art.get('远景_雪丘'));
    bankMat.colorNode = vec4(bank.rgb, bank.a.mul(smoothstep(0.61, 0.86, uv().y).oneMinus()));
    snowbank = layer(bankMat, 2.17, 0.90, -8);
  }

  let time = 0, flow = 0;
  let nextBolt = 2.65, boltAge = 6, boltIndex = 0;
  let nextMeteor = 2.15, travel = 3, starIndex = 0;
  const violet = new THREE.Color(0xe99fea);
  const silver = new THREE.Color(0xc4dfff);
  const flashTint = new THREE.Color();
  function streaks(dt) {
    if (weather.storm > 0.6) {
      nextBolt -= dt;
      if (nextBolt <= 0) {
        boltAge = 0;
        nextBolt = 8 + 4 * Math.sin(0.92 + boltIndex * 3.87) ** 2;
        weather.boltColor.copy(boltIndex % 3 === 1 ? violet : silver);
        bolt.material.color.copy(weather.boltColor).multiplyScalar(2.45);
        bolt.position.set(px(0.27 + Math.sin(1.22 + boltIndex * 8) * 0.19), 0.11, 0);
        bolt.scale.x = (boltIndex % 2 ? -1 : 1) * (0.83 + 0.12 * Math.sin(boltIndex * 2));
        boltIndex++;
      }
    }
    boltAge += dt;
    weather.flash = weather.storm * smooth(boltAge, 0, 0.10) * (1 - smooth(boltAge, 0.10, 0.91));
    bolt.visible = weather.flash > 0.001;
    bolt.material.opacity = weather.flash;
    weather.gust = Math.max(0, Math.sin(time * 0.84 - 0.53)) ** 4;

    if (weather.stars > 0.65) {
      nextMeteor -= dt;
      if (nextMeteor <= 0) {
        travel = 0;
        nextMeteor = 7.1 + 5.5 * Math.cos(starIndex * 13.49) ** 2;
        starIndex++;
        meteor.rotation.z = Math.PI + 0.31 + Math.sin(starIndex * 13.18) * 0.14;
      }
    }
    travel += dt;
    const t = travel / 1.24;
    meteor.visible = weather.stars > 0.1 && t <= 1;
    weather.meteor = meteor.visible ? smooth(t, 0, 0.22) * (1 - smooth(t, 0.53, 1)) : 0;
    if (meteor.visible) {
      meteor.material.opacity = weather.meteor * weather.stars;
      meteor.position.x = px(0.59 + Math.sin(starIndex * 31.28) * 0.14) - t * 1.16;
      meteor.position.y = 0.47 + Math.cos(starIndex * 4.23) * 0.11
        + t * Math.sin(meteor.rotation.z) * 1.16;
    }
  }

  function bandAt({ band, tint, scroll }, y, x, opacity, color, strength) {
    band.visible = opacity > 0.001;
    if (!band.visible) return;
    band.position.y = y - 0.5;
    band.material.opacity = opacity;
    tint.value.copy(color).multiplyScalar(strength).add(flashTint);
    scroll.value = x;
  }

  return {
    group,
    setAnchorY(y, camera) {
      if (!camera) { group.position.y = y + pose.position.y - pose.lookAt.y; return; }
      // 云画廊的自由相机可转过任意角度，远景跟随视锥，近云仍用世界坐标。
      group.position.copy(camera.position);
      group.quaternion.copy(camera.quaternion);
      const h = DIST * 2 * Math.tan(camera.fov * Math.PI / 360);
      layers.scale.x = h * Math.max(1, camera.aspect / 2.45);
      layers.scale.y = h;
    },
    update(dt, colors) {
      time += dt;
      const { floor, snow, storm, mist, stars: clear } = weather;
      streaks(dt);
      flow += dt * (0.005 + storm * (0.022 + weather.gust * 0.009) + mist * 0.004);
      flashTint.copy(weather.boltColor).multiplyScalar(weather.flash * 0.70);
      top.value.copy(flashTint).multiplyScalar(0.28).add(colors.top);
      bottom.value.copy(flashTint).multiplyScalar(0.08).add(colors.bottom);
      // 在塔脚先认出雪雾中的一团微光。爬出地吹雪之后，才有能被云带遮住的月轮。
      const lift = smooth(floor, 1, 12);
      const low = snow * (1 - lift);
      const gap = 0.5 + 0.5 * Math.sin(time * 0.19 - 1.36 + floor * 0.17);
      moon.value = snow * (0.16 + lift * 0.62) * (0.62 + 0.38 * gap);
      disk.value = (0.025 + lift * 0.38) * gap;
      moonPos.value.set(px(0.239 + floor * 0.002), 0.36 - Math.min(17, floor - 1) * 0.0024);
      galaxy.visible = stars.visible = clear > 0.001;
      galaxy.material.opacity = clear;
      galaxy.position.y = -(floor - 55) * 0.004;
      stars.material.opacity = (0.83 + 0.07 * Math.sin(time * 1.34)) * clear;
      stars.position.y = galaxy.position.y * 0.83;

      // 远云先抵达地平线，穿过云顶后逐渐沉到脚下。两层云的相对速度不相同。
      const sea = 0.25 + storm * 0.16 + mist * 0.22 - clamp((floor - 54) / 13, 0, 1) * 0.16;
      bandAt(canopy, 1.13 - storm * 0.22 - mist * 0.15, 0.20 - flow * 0.6,
        0.84 * (1 - clear) - 0.60 * low, colors.cloud, 0.73 + 0.24 * mist);
      bandAt(silk, 0.84 - Math.min(floor - 1, 17) * 0.004 - storm * 0.21, 0.28 - flow * 1.64,
        0.94 * (1 - clear) - 0.67 * low, colors.cloud, 0.76 + 0.36 * mist);
      bandAt(distant, sea + snow * 0.14, 0.71 - flow * 0.55,
        0.93 - snow * 0.59 - 0.21 * low, colors.cloud, 1.12 + 0.28 * mist);
      bandAt(close, sea - 0.18 - snow * 0.11, 0.18 - flow,
        0.99 - snow * 0.63 - 0.19 * low, colors.cloud, 0.51 + 0.37 * mist);
      // 复用近雾这一层。贴地的雪沫在门前轻轻掠过，升离塔脚即消失。
      const drift = snow * (1 - smooth(floor, 1, 2.5));
      const y = drift ? 0.24 - (floor - 1) * 0.47 + Math.sin(time * 0.27) * 0.026
        : 0.42 + Math.sin(time * 0.17) * 0.17;
      veil.band.renderOrder = drift ? -3 : -7;
      veil.band.scale.y = nearScale * (drift ? 0.24 : 0.91);
      bandAt(veil, y, 0.61 - flow * (drift ? 6.4 : 2.44),
        mist * 0.56 + drift * 0.21, colors.cloud, 1.18);
      veil.band.position.y *= nearScale;
      if (snowbank) {
        snowbank.material.opacity = snow * (0.92 - clamp((floor - 1) * 0.021, 0, 0.44));
        snowbank.position.y = -0.18 - (floor - 1) * 0.012;
      }
    },
    dispose() {
      group.removeFromParent();
      art.dispose();
      scope.dispose();
    },
  };
}
