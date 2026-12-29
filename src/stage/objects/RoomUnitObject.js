// 房间角色。动作、脚下接触点与战场共用。房间指令只控制走位、表情和朝向，无战斗 UI。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { oneMinus, smoothstep, uniform, uv } from 'three/tsl';
import { GpuResourceScope } from '../gpuResources.js';
import { PoseMixer } from '../animator/PoseMixer.js';
import { createStandeeSkin } from '../animator/standeeSkin.js';
import { ROOM_POSES } from '../animator/roomPoses.js';
import { contactShadow } from '../fx/contactShadow.js';

export class RoomUnitObject extends THREE.Group {
  constructor({ name, unitArt = null, art = {}, standeeHeight = 10, onStep = null } = {}) {
    super();
    this.name = 'room-unit:' + name;
    this.unitName = name;
    this._unitArt = unitArt;
    this._art = art;
    this._fox = name === 'remi';
    this._onStep = onStep;
    this._standeeHeight = standeeHeight;
    this._pose = 'idle';
    this._facing = 1;
    this._artDir = 1;
    this._time = this._fox ? 1.74 : 0;
    this.motion = new PoseMixer();
    this._gpu = new GpuResourceScope(this.name);
    this._billboard = new THREE.Group();
    this._shadow = this._gpu.create(() => contactShadow(0.82));
    this._body = this._gpu.create(() => new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ vertexColors: true, alphaTest: 0.37, fog: false }),
    ));
    this._body.position.y = standeeHeight / 2;
    // 用当前蒙皮做火盆投影。复用同一张画与顶点缓冲，只有近火时提交，影梢随距离散开。
    this._shade = uniform(0);
    const shadowMat = this._gpu.own(new MeshBasicNodeMaterial({
      color: 0x090816, side: THREE.DoubleSide, transparent: true, depthWrite: false, fog: false,
    }));
    shadowMat.forceSinglePass = true;
    shadowMat.opacityNode = oneMinus(smoothstep(0.03, 0.91, uv().y)).mul(this._shade);
    this._cast = new THREE.Mesh(this._body.geometry, shadowMat);
    this._cast.visible = false;
    this._cast.matrixAutoUpdate = false;
    this._cast.raycast = () => {};
    this.add(this._cast);
    this._body.visible = false;
    this._billboard.add(this._body);
    this.add(this._billboard, this._shadow);
    this.refreshArt();
  }

  // 有新图到达只替换真正换画的演员。姿势没有专属画时，仍由同一套身体关节完成。
  refreshArt() {
    const want = this._art[this._pose] ?? this._art.idle;
    const file = a => typeof a === 'string' ? a : a?.file;
    let art = want, img = this._unitArt?.getFile(file(want));
    if (!img && want !== this._art.idle) {
      art = this._art.idle;
      img = this._unitArt?.getFile(file(art));
    }
    if (!img || img === this._img) return;
    this._img = img;
    this._artDir = art?.facing ?? 1;
    const tex = new THREE.Texture(img);
    tex.needsUpdate = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    const h = this._standeeHeight;
    this._skin = createStandeeSkin(h * img.naturalWidth / img.naturalHeight, h, this._fox ? 'companion' : 'knight',
      this._fox && this._artDir < 0 ? 'remi_front' : this.unitName);
    const geo = this._skin.geometry;
    const rgb = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3);
    geo.setAttribute('color', rgb.setUsage(THREE.DynamicDrawUsage));
    this._gpu.replace(this._body.material, 'map', tex, 'art');
    this._body.material.needsUpdate = true;
    this._gpu.replace(this._body, 'geometry', geo, 'bodyGeo');
    this._cast.geometry = geo;
    this._cast.material.map = tex;
    this._cast.material.needsUpdate = true;
    this._body.visible = true;
    this._lit = null;
    this._light(null);
  }

  get pose() { return this._pose; }
  get moving() { return !!this._move; }

  setPose(name, { hold = false, onCue = null, blendMs = 155 } = {}) {
    this._pose = this._art[name] || ROOM_POSES[name] ? name : 'idle';
    this.refreshArt();
    return this.motion.play(ROOM_POSES[this._pose] ?? ROOM_POSES.idle, { hold, onCue, blendMs });
  }

  face(dir) { this._facing = dir >= 0 ? 1 : -1; }

  // 被替换的行程照常唤醒等待者，但无权在新行程末尾补放旧动作。
  stop() {
    this._move?.resolve(false);
    this._move = null;
  }

  moveTo(x, z, { hopHeight, duration, face } = {}) {
    this.stop();
    const from = this.position;
    const dx = x - from.x, dz = z - from.z;
    const dist = Math.hypot(dx, dz);
    this.face(face ?? (Math.abs(dx) > 0.05 ? dx : this._facing));
    if (dist < 0.01) return Promise.resolve(true);
    const count = Math.ceil(dist / (this._fox ? 4.5 : 3.7));
    const seconds = Math.max(0.001, duration ?? count * (this._fox ? 0.32 : 0.24));
    // 跟随切镜时宁可加大步幅，也不要在半秒内换六七次脚。
    const steps = Math.max(1, Math.min(count, Math.floor(seconds / (this._fox ? 0.16 : 0.145))));
    return new Promise(resolve => {
      this._move = {
        fromX: from.x, fromZ: from.z, dx, dz, steps, height: hopHeight ?? (this._fox ? 0.88 : 0.12),
        duration: seconds,
        t: 0, resolve,
      };
    });
  }

  // 火光只沿迎火的一侧打上来。用骨网本来的顶点，人物走动、转面、余火衰退都能响应。
  _light(key) {
    if (!this._skin) return;
    const dx = (key?.x ?? 0) - this.position.x, dz = (key?.z ?? 0) - this.position.z;
    const distance = Math.hypot(dx, dz);
    const power = Math.round((key?.power ?? 0) * THREE.MathUtils.smoothstep(26 - distance, 0, 18) * 40);
    const side = Math.sign(dx) * this._facing * this._artDir;
    const lit = power * 3 + side + 1;
    if (this._lit === lit) return;
    this._lit = lit;
    this._intensity = power / 40;
    const { uv, color } = this._body.geometry.attributes;
    for (let j = 0; j < uv.count; j++) {
      const u = uv.getX(j), v = uv.getY(j);
      const edge = 0.5 + side * (u - 0.5);
      const warmth = this._intensity * (0.12 + 1.66 * edge ** 2.6) * (1 - 0.52 * (v - 0.61) ** 2);
      const sky = 0.54 + 0.46 * v;
      color.setXYZ(j, sky * 0.63 + warmth * 1.38, sky * 0.73 + warmth * 0.51, sky * 0.92 + warmth * 0.095);
    }
    color.needsUpdate = true;
  }

  _project(key) {
    const m = this._cast;
    m.visible = !!key?.power && !!this._skin && this._intensity > 0;
    if (!m.visible) return;
    const dx = this.position.x - key.x, dz = this.position.z - key.z;
    const c = Math.cos(this.rotation.y), s = Math.sin(this.rotation.y);
    this._shade.value = 0.48 * this._intensity;
    this._billboard.updateMatrix();
    this._body.updateMatrix();
    m.matrix.set(
      1, (c * dx - s * dz) * 0.17, 0, 0,
      0, 0.001, 0, 0.125,
      0, (s * dx + c * dz) * 0.17, 1, 0,
      0, 0, 0, 1,
    ).multiply(this._billboard.matrix).multiply(this._body.matrix);
    m.matrixWorldNeedsUpdate = true;
  }

  tick(dt, camera, key) {
    this._time += dt;
    this.motion.update(dt);
    const p = this.motion.read(), h = this._standeeHeight;
    const breath = Math.sin(this._time * (this._fox ? 2.5 : 1.93));
    const m = this._move;
    let lift = 0;
    if (m) {
      const prev = Math.floor(m.t * m.steps);
      m.t = Math.min(1, m.t + dt / m.duration);
      const t = m.t * m.steps;
      const step = Math.sin(t * Math.PI);
      lift = Math.abs(step) * m.height;
      p.stride = step;
      p.twist += step * 0.11;
      p.bend += this._artDir * Math.abs(step) * 0.045;
      p.crouch += Math.sin(t * Math.PI * 2) * (this._fox ? 0.042 : 0.016);
      this.position.x = m.fromX + m.dx * m.t;
      this.position.z = m.fromZ + m.dz * m.t;
      if (m.t === 1) { this._move = null; m.resolve(true); }
      if (Math.floor(t) > prev) this._onStep?.(Math.floor(t), this.position);
    }
    if (this._fox) p.flare += 0.22 * Math.sin(this._time * 2.86) + 0.095 * breath;
    p.nod += 0.024 * breath;
    const b = this._billboard;
    b.position.set(p.step * h * this._facing, p.lift * h + lift, 0);
    b.rotation.set(p.pitch, p.yaw, -p.roll * this._facing, 'YXZ');
    b.scale.set(this._facing * this._artDir * (1 + p.width), 1 + p.stretch + (this._fox ? 0.019 : 0.009) * breath, 1);
    this._skin?.apply(p);
    this._light(key);
    const size = h * Math.max(0.6, 1 - b.position.y / h);
    this._shadow.position.x = b.position.x;
    this._shadow.scale.set(size * 0.52, size * 0.24, 1);
    if (camera) this.rotation.y = Math.atan2(camera.position.x - this.position.x, camera.position.z - this.position.z);
    this._project(key);
  }

  dispose() {
    this.stop();
    this.motion.clear();
    this.removeFromParent();
    this._gpu.dispose();
  }
}
