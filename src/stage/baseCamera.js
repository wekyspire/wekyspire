// 常规战斗机位。场景规划和实机共享取景公式，候选方案不读取正在震动、变焦的舞台相机。
import * as THREE from 'three';

export const WORLD_HEIGHT = 100;
export const CAMERA_FOV = 24;        // 小视场角（度）：≈正交的稳定比例 + 可感纵深
export const CAMERA_AZIMUTH = -34;   // 度：斜方向——相机在敌人（+x）一侧斜看向场景（右侧视角）
export const CAMERA_ELEVATION = 20;  // 度：俯视角（眼高必须高于场内一切水平面，否则水平面露底=仰视矛盾）
export const CAMERA_LOOK_AT = Object.freeze({ x: 0, y: -15, z: 0 }); // 视轴锚在牌桌上方，底部留给手牌构图
// 世界相机取景缩放（0.79 ≈ 距离 235→185）。房间 PCG 道具体量大（2x+ 放大），
// 不拉近则战场空旷感强；拉近让房间/道具铺满画面。只作用于世界相机距离——worldHeight/
// UI 正交视锥/布局坐标系全部不动（UI 取景、布局、拾取反投影不受影响），代价是 z=0 平面
// 可视高 ≈79（画面外圈内容出画，由房型配方按新机位校核）。
export const CAMERA_ZOOM = 0.79;

export function createBaseCamera(worldHeight = WORLD_HEIGHT, aspect = 1) {
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, aspect, 0.1, 2000);
  const distance = (worldHeight / 2) / Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) * CAMERA_ZOOM;
  const az = THREE.MathUtils.degToRad(CAMERA_AZIMUTH);
  const el = THREE.MathUtils.degToRad(CAMERA_ELEVATION);
  camera.position.set(
    CAMERA_LOOK_AT.x - Math.sin(az) * Math.cos(el) * distance,
    CAMERA_LOOK_AT.y + Math.sin(el) * distance,
    CAMERA_LOOK_AT.z + Math.cos(az) * Math.cos(el) * distance,
  );
  camera.lookAt(CAMERA_LOOK_AT.x, CAMERA_LOOK_AT.y, CAMERA_LOOK_AT.z);
  return camera;
}
