// 两个可动锚点间的传递。轨迹直接取这一帧的端点，带宽随镜头法线转，
// 投递拍和余光共用一份时间。跨帧只送达一次，打断时不补发。
import * as THREE from 'three';
import { inkStrokes, showInk } from './inkGeometry.js';

const N = 14;
const { smoothstep, clamp } = THREE.MathUtils;
function wake(color) {
  const geo = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(6 * (N + 1)), 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  const indices = [];
  for (let j = 0; j < 2 * N; j += 2) indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
  geo.setAttribute('position', pos);
  geo.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({
    transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false,
    color, blending: THREE.AdditiveBlending,
  });
  mat.forceSinglePass = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return mesh;
}

export const onBody = (unit, anchor) => out => unit.bodyAnchor(...anchor, out);

export function relay({ ctx, deps }, {
  from, to, color, travel = 284, arc = 7, size = 1, draw, arrive, paper = false,
}) {
  const root = new THREE.Group();
  root.name = 'ink:relay';
  const trail = wake(color);
  const pos = trail.geometry.attributes.position;
  const pen = inkStrokes();
  if (draw) draw(pen);
  else {
    pen.star(0, 0, 2.14, 0xfff1c7);
    pen.arc(1.35, 0.21, color, -0.34, 5.04, 0.75);
  }
  const lead = pen.mesh({ glow: !paper, order: 7 });
  root.add(lead, trail);
  const start = new THREE.Vector3(), end = start.clone(), point = start.clone();
  const side = start.clone(), normal = start.clone();
  const span = travel + 150;
  let delivered = false;
  return showInk(ctx, deps.scene, root, span, p => {
    from(start);
    to(end);
    const t = p * span / travel;
    const head = Math.min(1, t);
    const fade = 1 - smoothstep(p, travel / span, 1);
    const camera = deps.renderCamera;
    if (camera) normal.subVectors(camera.position, end);
    else normal.set(0, 0, 1);
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const q = clamp(t - (1 - u) * 0.49, 0, 1);
      point.lerpVectors(start, end, q);
      point.y += arc * 4 * q * (1 - q);
      side.subVectors(end, start);
      side.y += arc * 4 * (1 - 2 * q);
      side.cross(normal).setLength(u * (0.68 - 0.36 * u) * size);
      pos.setXYZ(i * 2, point.x - side.x, point.y - side.y, point.z - side.z);
      pos.setXYZ(i * 2 + 1, point.x + side.x, point.y + side.y, point.z + side.z);
    }
    pos.needsUpdate = true;
    trail.material.opacity = fade * (paper ? 0.44 : 0.8);
    lead.position.copy(point);
    if (camera) lead.quaternion.copy(camera.quaternion);
    else lead.quaternion.identity();
    lead.rotateZ(paper ? 0.27 * Math.cos(head * 8) : head * 2.34);
    if (paper) lead.rotateY(Math.sin(head * 4.1) * 0.79);
    lead.scale.setScalar(size * (0.3 + 0.7 * smoothstep(t, 0, 0.18) + (1 - fade) * 0.84));
    lead.material.opacity = fade;
    if (!delivered && t >= 1 && !ctx.killed) {
      delivered = true;
      arrive?.(end);
    }
  });
}
