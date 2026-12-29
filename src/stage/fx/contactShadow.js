import { Mesh, PlaneGeometry } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { length, oneMinus, smoothstep, uv } from 'three/tsl';

// 软接触影。场景、角色共用，不另开阴影图。原点在脚下，scale.xy 对应地面两个半径。
export function contactShadow(alpha = 0.72) {
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, color: 0x030714, fog: false });
  mat.opacityNode = oneMinus(smoothstep(0.02, 0.5, length(uv().sub(0.5)))).mul(alpha);
  const shadow = new Mesh(new PlaneGeometry(2, 2), mat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.18;
  shadow.raycast = () => {};
  return shadow;
}
