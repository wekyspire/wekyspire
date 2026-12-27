// 烧毁/烧黑 modifier（TSL）：
// 「shader 一旦写好可应用在任何 PCG mesh 上」——挂进任意材质
// （主顾 = 房间共享的木材和布料：合批散件与未合批活件一视同仁）。
// 范式与 unitBodyFx.js 同源（细则见该文件头注）。两枚 uniform 节点
// （剧本经 ctx.tweenRaw 直推 `.value` 标量字段）：
//   uChar 0→1  烧黑：albedo 混向炭黑（双频 hash 噪波斑驳，不是匀色漆）
//   uBurn 0→1  烧毁：按 ~0.6u 格块 hash 逐格 discard 侵蚀 + 侵蚀前沿一条窄余烬边；
//              前沿阈值叠加第二层 hash 扰动（侵蚀边界犬牙交错）；余烬边吃 uTime 闪烁
//   uTime      秒计时（常驻剧本线性推）：只服务余烬闪，不进任何阈值判据
// 顶点色由 NodeMaterial 在 colorNode 之后统一乘入——炭黑（近黑常量）会被顶点色
// 轻微染色，视觉上可接受。
// 补丁只写当场的实例，不能改进程级模板。
import {
  Fn, If, Discard, uniform, positionLocal, materialColor, materialEmissive,
  vec2, vec3, vec4, mix, sin, dot, floor, fract, step, smoothstep, oneMinus,
} from 'three/tsl';

const PATCH_KEY = '_charBurn';

/** 会被挂烧毁特效的材质族（剧本按族给错峰参数；加新族这里与剧本的 CHAR 表同步）。 */
export const CHAR_BURN_FAMILIES = ['wood', 'cloth'];

// 0.63u 格：再细就在远处墙上糊成彩色噪点
const cbHash = Fn(([pos]) => {
  const cell = floor(pos.mul(1.6));
  return fract(sin(dot(cell.xy.add(cell.z.mul(7.13)), vec2(12.9898, 78.233))).mul(43758.5453));
});
// 第二层噪声：细频格子，供前沿扰动与炭黑斑驳
const cbHash2 = Fn(([pos]) => {
  const cell = floor(pos.mul(5.7).add(13.7));
  return fract(sin(dot(cell.xy.add(cell.z.mul(3.71)), vec2(39.721, 91.177))).mul(24634.6345));
});

/**
 * 给材质挂烧毁特效（幂等：已挂过直接取原记录）。
 * 记录里**不反引 material**：挂在 userData 上的循环引用会让 Material.clone() 的
 * JSON 深拷贝直接抛错。
 * @returns {{ uChar, uBurn, uTime }}
 */
export function attachCharBurn(material) {
  if (material.userData[PATCH_KEY]) return material.userData[PATCH_KEY];
  const rec = { uChar: uniform(0), uBurn: uniform(0), uTime: uniform(0) };
  material.userData[PATCH_KEY] = rec;

  // ⚠ TSL 纪律：If/Discard 必须在 Fn 栈内——colorNode 合成整体包进 Fn 再调用
  material.colorNode = Fn(() => {
    // 对象空间位置做格块 hash（positionLocal 在片元自动插值——合批散件的 position
    // 已被合批矩阵烘进顶点）
    const pos = positionLocal;
    const h = cbHash(pos);
    const h2 = cbHash2(pos);
    const frontier = rec.uBurn.mul(1.35).sub(h2.mul(0.35)); // 犬牙交错的前沿
    If(h.lessThan(frontier), () => { Discard(); });          // 烧毁：格块逐格侵蚀成灰
    // 烧黑：炭黑底 + 细频噪波斑驳（落灰不均匀，带一丝暖红）
    const charCol = vec3(0.045, 0.028, 0.02).add(h2.sub(0.5).mul(0.035));
    return vec4(
      mix(materialColor.rgb, charCol, rec.uChar.mul(h2.mul(0.25).add(0.75))),
      materialColor.a);
  })();

  // 余烬只沿「活料与灰烬的交界」亮一条窄边，且逐格自己的明暗差一大（0.12 宽 + 2.2 强度时
  // 每个存活格都是一块等亮橙斑，整面旗看着像撒了彩纸）。
  // 纯算式无控制流，不必进 Fn。
  const h = cbHash(positionLocal);
  const h2 = cbHash2(positionLocal);
  const frontier = rec.uBurn.mul(1.35).sub(h2.mul(0.35));
  const rim = oneMinus(smoothstep(0.0, 0.07, h.sub(frontier)));
  const flick = sin(rec.uTime.mul(9.3).add(h.mul(47.0))).mul(sin(rec.uTime.mul(3.1).add(h.mul(11.0)))).mul(0.28).add(0.72);
  material.emissiveNode = materialEmissive.add(
    vec3(1.0, 0.3, 0.05).mul(rim).mul(step(0.001, rec.uBurn)).mul(h2.mul(0.75).add(0.55)).mul(flick));

  material.needsUpdate = true;
  return rec;
}

/** 舞台中断时同时撤下烧黑和侵蚀。 */
export function resetCharBurn(rec) {
  if (!rec) return;
  rec.uChar.value = 0;
  rec.uBurn.value = 0;
}

/** 黑幕内首次绘制前装好变体。首次绘制使用房间真实灯光和目标，转阶段只改 uniform。 */
export function warmCharBurn(materialForFamily, families = CHAR_BURN_FAMILIES) {
  for (const family of families) {
    const material = materialForFamily(family);
    if (material) attachCharBurn(material);
  }
}
