// 铺砖时顺带取顶面，霜粉、水光等贴着实际错缝和高差走。合成一次后交给房间回收。
import * as THREE from 'three';

export function tileSheet() {
  const xyz = [], edge = [], indices = [];
  function tile(x, z, w, d, height) {
    if (height < -2 || x < -88 || x > 64 || z > 34) return;
    const i = xyz.length / 3;
    const l = x - w / 2, r = x + w / 2, a = z - d / 2, b = z + d / 2, y = height + 0.064;
    xyz.push(l, y, a, l, y, b, r, y, b, r, y, a);
    edge.push(0, 0, 0, d, w, d, w, 0);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  function geometry() {
    if (!indices.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(edge, 2));
    geo.setIndex(indices);
    xyz.length = edge.length = indices.length = 0;
    return geo;
  }
  return { tile, geometry };
}
