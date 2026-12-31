// 南孚宫的车床件、箔边和悬布。所有颜色取自房间调色板，静件按材质族合批。
import * as THREE from 'three';
import { K, P, shade, mergeStatic } from '../kit/index.js';
import { masonry } from './masonry.js';

export function palaceCraft(root, rng, wicks) {
  const kit = masonry(root, rng);
  const { put, block, beam } = kit;
  function spindle(x, y, z, radius, height, color = P.gold, top = radius, family = 'metal', seg = 9) {
    return put(K.cyl({ r: radius, rTop: top, h: height, seg, color, family }), x, y, z);
  }
  function face(x, y, z, r, depth, color, family = 'metal', seg = 18) {
    const part = spindle(x, y, z, r, depth, color, r, family, seg);
    part.rotation.x = Math.PI / 2;
    return part;
  }
  function diamond(x, y, z, r, color = P.gold, family = 'metal') {
    const part = block(x, y, z, r, r, 0.21, color, family);
    part.rotation.z = Math.PI / 4;
    return part;
  }
  // 两钉之间的垂幔。上缘较紧、下缘重，金线跟着褶皱走，共用同一条曲线。
  function swag(x, y, z, span, drop, color, depth = 1.8) {
    const v = [], t = [], width = 16;
    for (let i = 0; i <= width; i++) {
      const u = i / width;
      const sink = 4 * u * (1 - u);
      const crest = Math.cos(u * Math.PI * 8);
      const px = (u - 0.5) * span;
      const py = -drop * sink;
      const pz = depth * (0.6 * sink + 0.16 * crest);
      v.push(px, py * 0.15 + 1.3, pz * 0.35, px, py - 0.25, pz);
      if (i) {
        const j = i * 2;
        t.push(j - 2, j - 1, j, j, j - 1, j + 1);
        beam([x + v[v.length - 9], y + v[v.length - 8], z + v[v.length - 7]],
          [x + px, y + py - 0.25, z + pz], 0.21, P.gold, 'metal');
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setIndex(t);
    geo.computeVertexNormals();
    return put(K.gradeY(new THREE.Mesh(K.paint(geo, color), K.materialOf('cloth')),
      shade(color, -0.44), shade(color, 0.036)), x, y, z);
  }
  function candle(x, y, z, h = 1.8) {
    spindle(x, y + 0.15, z, 0.61, 0.3, P.copper, 0.68);
    spindle(x, y + h / 2, z, 0.34, h, P.wax, 0.3, 'stone', 6);
    if (wicks) {
      wicks.push({ x, y: y + h, z });
      return;
    }
    const flame = spindle(x, y + h + 0.52, z, 0.24, 0.94, P.bread, 0, 'unlit', 5);
    K.gradeY(flame, P.straw, P.wax);
  }
  // 札捆上压一条封带，顶张略微错开。
  function letters(x, y, z, n, width = 3.2) {
    const h = n * 0.42;
    for (let i = 0; i < n; i++) {
      const paper = block(x + (rng() - 0.5) * 0.5, y + 0.21 + i * 0.42, z,
        width, 0.37, width * 0.69, shade(P.parchment, rng() * 0.24 - 0.16), 'cloth');
      paper.rotation.y = (rng() - 0.5) * 0.22;
    }
    block(x + 0.4, y + h / 2, z, 0.44, h + 0.055, width * 0.69 + 0.3, P.potionRed, 'cloth');
  }
  return { ...kit, spindle, face, diamond, swag, candle, letters };
}

// 每个活动关节独立合批，绕轴运动不需要更新顶点。位置是相对于高台的局部坐标。
export function joint(parent, name, rng, x, y, z, model) {
  const raw = new THREE.Group();
  model(palaceCraft(raw, rng));
  const node = mergeStatic(raw);
  node.name = 'palace:' + name;
  node.position.set(x, y, z);
  node.traverse(o => {
    if (!o.isMesh) return;
    o.receiveShadow = true;
    o.castShadow = o.material.userData.kitFamily !== 'unlit';
  });
  parent.add(node);
  return node;
}
