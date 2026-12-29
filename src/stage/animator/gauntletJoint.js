// 骑士各档立绘共用护臂轮廓。沿肩甲下缘、腰带外侧分离右护臂的顶点，
// 三角形、纹理与材质仍属同一张立牌。护臂从肩甲后面翻上来，袖口保持刚性。
import { BufferAttribute, MathUtils } from 'three';

// 拳风、火球与从牌面引出的笔触都落在同一处甲片。
export const GAUNTLET = [0.836, 0.303];

export function gauntletJoint(geometry) {
  const { widthSegments: cols, heightSegments: rows, height } = geometry.parameters;
  const stride = cols + 1;
  const top = Math.round(rows * 0.5), left = Math.round(cols * 0.667), bottom = Math.round(rows * 0.79);
  const pivot = stride * top + Math.round(cols * 0.795);
  const first = geometry.attributes.position.count;
  const sources = new Map();
  const index = geometry.index.array;
  for (let row = top; row < bottom; row++) for (let col = left; col < cols; col++) {
    const start = (row * cols + col) * 6;
    for (let j = start; j < start + 6; j++) {
      const source = index[j];
      if (!sources.has(source)) sources.set(source, first + sources.size);
      index[j] = sources.get(source);
    }
  }
  for (const [key, attr] of Object.entries(geometry.attributes)) {
    const data = new Float32Array((first + sources.size) * attr.itemSize);
    data.set(attr.array);
    for (const [source, dest] of sources) {
      const from = source * attr.itemSize;
      data.set(attr.array.subarray(from, from + attr.itemSize), dest * attr.itemSize);
    }
    geometry.setAttribute(key, new BufferAttribute(data, attr.itemSize));
  }
  const pos = geometry.attributes.position;
  const rest = pos.array.slice(first * 3);
  const ox = pos.getX(pivot), oy = pos.getY(pivot);
  return function rotate(angle, extension) {
    if (!angle) return;
    const mix = MathUtils.smoothstep(angle, 0, 0.54);
    const c = Math.cos(angle), s = Math.sin(angle);
    const x = pos.getX(pivot), y = pos.getY(pivot), z = pos.getZ(pivot);
    const scale = 0.93 + extension;
    for (let i = first; i < pos.count; i++) {
      const j = (i - first) * 3;
      const dx = rest[j] - ox, dy = (rest[j + 1] - oy) * scale;
      const seam = MathUtils.smoothstep(dy / height, -0.154, 0) * height;
      pos.setXYZ(i,
        MathUtils.lerp(pos.getX(i), x + c * dx - s * dy - seam * 0.021, mix),
        MathUtils.lerp(pos.getY(i), y + s * dx + c * dy + seam * 0.015, mix),
        MathUtils.lerp(pos.getZ(i), z - 0.018 * height - dy * 0.26, mix));
    }
  };
}
