// G-buffer 深度的透明件遮挡（deferred 路径专用）：forward 余量 pass 不写深度、光照输出
// RT 不挂深度附件，透明件在自家材质里采 G-buffer 深度做比较——
//   硬测试（立牌类）：applyHardTest(material)——被遮挡像素 alphaTest 强制不过（discard），
//                     不碰 colorNode，与 unitBodyFx 等补丁零冲突；
//   软衰减（粒子类）：softFade(range) 节点乘进 colorNode（加法混合下等效淡出，
//                     即 soft particle）。
// 节点只挂在使用本房间 G-buffer 的立牌和粒子上。不能把已编译的普通颜色
// 采样器换挂到 DepthTexture，也不能让塔楼和其他房间借用已回收的深度图。
import { Fn, screenUV, vec2, vec4, float, clamp, oneMinus, select, positionView } from 'three/tsl';

export function createGbufDepth({ tDepth, camProjInv }) {
  // 片元视距减场景面视距。正值表示被 G-buffer 中的几何遮挡。
  const behind = Fn(() => {
    // 这里画的是立绘或粒子，uv() 指向图集。用屏幕坐标读深度，重建 NDC 时再翻转 Y。
    const d = tDepth.sample(screenUV).x;
    const ndc = vec4(vec2(screenUV.x, oneMinus(screenUV.y)).mul(2.0).sub(1.0), d, 1.0);
    const vpos = camProjInv.mul(ndc);
    return positionView.z.negate().sub(vpos.z.div(vpos.w).negate());
  })();

  return {
    softFade: range => oneMinus(clamp(behind.div(float(range)), 0.0, 1.0)),
    applyHardTest(material) {
      const threshold = float(material.alphaTest > 0 ? material.alphaTest : 0.5);
      material.alphaTestNode = select(behind.greaterThan(0.0), float(2.0), threshold);
    },
  };
}
