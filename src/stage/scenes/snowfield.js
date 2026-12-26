// 雪原和塔脚共用锚点。近处的雪脊有陡峭的背风面，远处的长坡逐渐没入夜雾。
// 沿塔楼机位的纵深疏化网格。一次建好，爬升、鼠标偏移都只移动相机。
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, mix, texture, vec4 } from 'three/tsl';

const X_STEPS = 168;
const Z_STEPS = 208;
const smooth = THREE.MathUtils.smoothstep;

// 风从左后方吹来。每行依次为中心、半宽、积雪高度、倾斜和弯曲。
// 距塔门很近的两道矮坎错开，留出门前一块踩实的雪。
const DRIFTS = [
  [-10, 10.6, 8, 0.82, 0.28, -0.06],
  [  4,  9.4, 8, 0.71, -0.33, 0.11],
  [ -7,  4.2, 6, 0.62, -0.48, -0.18],
  [-12, -2.8, 9, 1.28, 0.36, -0.15],
  [  9, -4.7, 9, 1.20, -0.42, -0.34],
  [ -5,  -13, 12, 1.45, -0.28, 0.26],
  [-21,  -21, 14, 2.43, 0.54, -0.13],
  [ 15,  -30, 21, 3.24, 0.32, 0.25],
  [-10,  -39, 24, 3.55, -0.39, -0.34],
];

function snowfall(x, z) {
  const r = Math.hypot(x, z);
  const scale = 1 + r * 0.061;
  const wave = Math.sin(x * 0.61 + z * 0.43) * 0.041 + Math.sin(z * 1.3 - x * 0.33) * 0.019;
  // 长坡在高处仍能看到。叠三种方向，避免俯瞰时出现等距平行条纹。
  const long = Math.sin(0.037 * x - 0.055 * z + 1.1) * Math.cos(z * 0.041 + x * 0.012)
    + 0.48 * Math.sin(0.016 * x + 0.108 * z)
    + 1.2 * Math.cos(0.021 * x + 0.014 * z);
  let h = wave + long * smooth(r, 18, 114) * 2.8;
  h += scale * 0.12 * Math.sin(0.18 * x + 0.29 * z + 0.6 * Math.sin(x * 0.28)) * (1 - smooth(r, 45, 96));
  let lip = 0;
  for (const [cx, cz, width, height, slope, bend] of DRIFTS) {
    const u = (x - cx) / width;
    if (Math.abs(u) >= 1) continue;
    const distance = z - cz - width * u * (slope + bend * u) - wave * 1.9;
    const v = distance / (width * (distance > 0 ? 0.58 : 0.29));
    if (Math.abs(v) >= 1) continue;
    const taper = (1 - u * u) ** 2;
    h += height * taper * (1 - smooth(Math.abs(v), 0, 1));
    lip += taper * (1 - smooth(Math.abs(v + 0.06), 0, 0.28));
  }
  const apron = smooth(Math.hypot(x * 0.78, z), 2.7, 5.2);
  return [h * apron, lip * apron];
}

export function buildSnowfield(scope, brushMap) {
  const geometry = scope.create(() => new THREE.PlaneGeometry(1, 1, X_STEPS, Z_STEPS));
  const { position, uv } = geometry.attributes;
  const lips = new Float32Array(position.count);
  for (let j = 0; j <= Z_STEPS; j++) {
    // PlaneGeometry 的第一行在最远端，三角面朝上。
    const depth = 7 * Math.pow(146, 1 - j / Z_STEPS);
    const z = 30 - depth;
    for (let i = 0; i <= X_STEPS; i++) {
      const k = j * (X_STEPS + 1) + i;
      const x = -5 + (i * 2 / X_STEPS - 1) * (depth * 0.58 + 3);
      const [y, lip] = snowfall(x, z);
      position.setXYZ(k, x, y, z);
      // 用原画的干刷笔触铺坡面，取实色区域。坐标随地形烘好，不随屏幕或鼠标变化。
      const s = Math.log(depth / 15) * 0.54 + x / depth * 0.16;
      const v = Math.abs(s - 2 * Math.round(s / 2));
      uv.setXY(k, 0.52 + x / (depth * 1.43 + 13), 0.04 + 0.69 * v);
      lips[k] = lip;
    }
  }
  geometry.computeVertexNormals();

  // 月光、微弱的灯火和塔影一起烘进顶点。远雾只沿纵深淡去，升高相机不会把整片雪压成平色。
  const night = new THREE.Color(0x303853), sky = new THREE.Color(0x495a77);
  const frost = new THREE.Color(0xb4cce5), mist = new THREE.Color(0x3d4c68);
  const lamp = new THREE.Color(0xec995d);
  const light = new THREE.Vector3(-0.53, 0.44, -0.74).normalize();
  const n = new THREE.Vector3(), tint = new THREE.Color();
  const paint = new THREE.BufferAttribute(new Float32Array(position.count * 4), 4);
  for (let k = 0; k < position.count; k++) {
    const x = position.getX(k), z = position.getZ(k), depth = 30 - z;
    const l = n.fromBufferAttribute(geometry.attributes.normal, k).dot(light);
    const dusk = smooth(depth, 35, 425);
    const shadow = (1 - smooth(Math.abs(x - 0.65 - z * 0.45), 2.1, 4.3)) * (1 - smooth(Math.abs(z), 0, 9));
    tint.copy(night).lerp(sky, smooth(l, 0.01, 0.63))
      .lerp(frost, smooth(l, 0.47, 0.94) * 0.32 + lips[k] * 0.28)
      .multiplyScalar(1 - shadow * 0.62)
      .lerp(lamp, 0.036 * (1 - smooth(Math.hypot(x + 4.2, z - 0.6), 0, 3.7)))
      .lerp(mist, dusk * 0.85);
    paint.setXYZW(k, tint.r, tint.g, tint.b, 1 - smooth(depth, 185, 975));
  }
  geometry.setAttribute('snowTint', paint);
  const material = scope.create(() => new MeshBasicNodeMaterial({
    transparent: true, fog: false, alphaTest: 0.005,
  }));
  const base = attribute('snowTint', 'vec4');
  const brush = texture(brushMap);
  material.colorNode = vec4(mix(base.rgb, brush.rgb, brush.a.mul(0.52)), base.a);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'snowfield';
  mesh.renderOrder = -6;
  return mesh;
}
