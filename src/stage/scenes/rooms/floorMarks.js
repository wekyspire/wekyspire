// 石面上的印记。以顶点透明度画干笔、暗边与湿痕，静态笔迹和本场新增的磕痕共用一块几何。
// 不开贴花相机、灯或离屏纹理。最末几格预留给冲击，满后只覆盖最早的那一格。
import * as THREE from 'three';
import { FLOOR_Y } from './walls.js';
import { createRng, P } from '../kit/index.js';

const TAU = Math.PI * 2;
export const IMPACT_LIMIT = 8;

export function floorBrush(heightAt = null) {
  const xyz = [], rgba = [], color = new THREE.Color();
  const pen = { y: 0, xyz, rgba, line, dab };
  function vertex(x, z, alpha) {
    xyz.push(x, pen.y + 0.082, z);
    rgba.push(color.r, color.g, color.b, alpha);
  }
  // 线首线尾各有自己的宽度，便于裂纹收笔。
  function line(x, z, endX, endZ, w, ink, alpha, tip = w) {
    if (!pen.y && heightAt && (heightAt(x, z) < 0 || heightAt(endX, endZ) < 0
      || heightAt((x + endX) / 2, (z + endZ) / 2) < 0)) return;
    const dx = endX - x, dz = endZ - z;
    const k = 0.5 / (Math.hypot(dx, dz) || 1);
    const nx = -dz * k, nz = dx * k;
    color.set(ink);
    vertex(x + nx * w, z + nz * w, alpha);
    vertex(x - nx * w, z - nz * w, alpha);
    vertex(endX + nx * tip, endZ + nz * tip, alpha);
    vertex(endX + nx * tip, endZ + nz * tip, alpha);
    vertex(x - nx * w, z - nz * w, alpha);
    vertex(endX - nx * tip, endZ - nz * tip, alpha);
  }
  function dab(x, z, rx, rz, ink, alpha, rim = 0, edges = 10) {
    // 只保留有石面承接的那一瓣。台面接触影有自己的支撑高度，不能用下方地形来裁切。
    const clip = !pen.y && heightAt;
    if (clip && heightAt(x, z) < 0) return;
    color.set(ink);
    let ax = x + rx, az = z;
    for (let i = 1; i <= edges; i++) {
      const angle = i / edges * TAU;
      const bx = x + Math.cos(angle) * rx, bz = z + Math.sin(angle) * rz;
      if (!clip || (heightAt(ax, az) >= 0 && heightAt(bx, bz) >= 0)) {
        vertex(x, z, alpha);
        vertex(ax, az, rim);
        vertex(bx, bz, rim);
      }
      ax = bx; az = bz;
    }
  }
  return pen;
}

function floorMesh(geo, name) {
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false,
  });
  mat.forceSinglePass = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.y = FLOOR_Y;
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  return mesh;
}

export function staticFloorMarks(pen, name) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pen.xyz, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(pen.rgba, 4));
  return floorMesh(geo, name);
}

function fracture() {
  const pen = floorBrush(), rng = createRng('要塞·碎石');
  pen.dab(0, 0, 5.2, 3.5, P.night, 0.65);
  for (let i = 0; i < 5; i++) {
    const a = (i + rng()) * TAU / 5;
    const x = Math.cos(a), z = Math.sin(a), r = 4.6 + rng() * 4.3;
    const k = r * 0.46;
    pen.line(x * 0.6, z * 0.6, k * x, k * z, 0.48, P.night, 0.81, 0.21);
    pen.line(k * x, k * z, x * r + z * 1.6, z * r - x * 1.6, 0.26, P.night, 0.88, 0.04);
    pen.line(k * x, k * z + 0.2, x * r + z * 1.6, z * r - x * 1.6, 0.19, P.boneDark, 0.28, 0.02);
    pen.dab(k * x - z, k * z + x, 0.6, 0.48, P.slab, 0.54, 0.3, 4);
  }
  return pen;
}

export function finishFloorMarks(pen, seed, heightAt) {
  const stamp = fracture();
  const first = pen.xyz.length / 3;
  const count = stamp.xyz.length / 3;
  const total = first + count * IMPACT_LIMIT;
  // 本项目的 WebGPU 后端会逐帧上传 DynamicDrawUsage。这里让版本号只在命中时递增。
  const pos = new THREE.BufferAttribute(new Float32Array(total * 3), 3);
  const tint = new THREE.BufferAttribute(new Float32Array(total * 4), 4);
  pos.array.set(pen.xyz);
  tint.array.set(pen.rgba);
  for (let i = 0; i < IMPACT_LIMIT; i++) tint.array.set(stamp.rgba, (first + i * count) * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', pos);
  geo.setAttribute('color', tint);
  geo.setDrawRange(0, first);
  const mesh = floorMesh(geo, 'fortress:floorMarks');
  const rng = createRng(seed + ':impacts');
  let cursor = 0, size = 0;
  function strike(at, force = 1) {
    if (!Number.isFinite(at?.x) || !Number.isFinite(at?.z) || !Number.isFinite(force) || force <= 0) return;
    force = Math.min(2, force);
    const { x, z } = at;
    const angle = rng() * TAU, scale = (0.76 + rng() * 0.42) * force;
    const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
    const base = first + count * cursor;
    const floor = heightAt(x, z);
    for (let i = 0; i < count; i++) {
      const u = stamp.xyz[3 * i], v = stamp.xyz[3 * i + 2];
      const px = x + c * u - s * v, pz = z + c * v + s * u;
      pos.setXYZ(base + i, px, floor + 0.105, pz);
      // 跨下陷边缘的三角形收成一点，不改索引、颜色或上传范围。
      if (heightAt(px, pz) < floor) {
        const start = i - i % 3;
        for (let j = start; j < start + 3; j++) pos.setXYZ(base + j, x, floor + 0.105, z);
        i = start + 2;
      }
    }
    cursor = (cursor + 1) % IMPACT_LIMIT;
    size = Math.min(size + 1, IMPACT_LIMIT);
    geo.setDrawRange(0, first + count * size);
    // 同一帧的多个落点合为一次上传。环绕时最多覆盖 8 格，永不包含静态笔迹。
    const pending = pos.updateRanges[0];
    const start = base * 3, length = count * 3;
    if (pending) {
      const end = Math.max(start + length, pending.start + pending.count);
      pending.start = Math.min(start, pending.start);
      pending.count = end - pending.start;
    } else {
      pos.addUpdateRange(start, length);
    }
    pos.needsUpdate = true;
  }
  return { mesh, strike, get count() { return size; } };
}
