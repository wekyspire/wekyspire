// 卡牌变换演出（多模式骨架）：
// 变换 = 旧脸 → 新脸的过渡。**双脸难题**的解法：预烘焙新脸纹理 + 叠层 shader
// 双纹理按 wipe 前锋分区同屏渲染，落幕一刻才 `applyBakedFace` 换脸——
// 叠层全程盖在牌面上（z=3，压过 veil/edge 一切特效层），底层脸不动，零切换跳变。
// 模式注册表 CARD_TRANSFORM_MODES：新模式 = 加一个函数 + 调用点传 mode。
//   edgeReveal：斜刃入纸，薄薄一层霜沿裂口褪去（刀系）。
//   charReveal（默认）：从上到下 ① 旧脸焦化变黑 → ② 焦化锋后拖燃烧尾迹
//     （HDR 火线吃 uiScene bloom）→ ③ 烧过区在白光中显出新脸。双前锋结构：
//     焦化锋在前（快），显形锋滞后 0.22——火线即显形锋的刃口。
//   pulse：瞬时换脸 + 金色迸发 + 放缩（调用方自行补放缩/粒子）。
// 生命周期纪律：演出挂在 view._transformCancel 上——视图销毁/二次变换时先掐死在途
//  tween（含预烘焙新纹理销毁），不泄漏不悬空；落幕正常换脸后纹理所有权移交牌面。
// 范式与 fx/unitBodyFx.js 同源——uniform = TSL uniform() 节点（tween onUpdate 推 `.value`）；
// 着色链 = TSL Fn 组合（本式纯算式无控制流，不必进 If）；双纹理采样 texture(map, uv())；
// 材质 = MeshBasicNodeMaterial，colorNode 全量接管输出（vec4 的 a 通道即片元透明度）。
import { GpuResourceScope } from '../gpuResources.js';
import * as THREE from 'three';
import gsap from 'gsap';
import {
  Fn, uniform, texture, uv,
  vec2, vec3, vec4, mix, abs, max, exp, floor, fract, sin, dot, smoothstep, oneMinus,
} from 'three/tsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';

const vhash = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
const vnoise = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2.0).add(3.0));
  return mix(
    mix(vhash(i), vhash(i.add(vec2(1.0, 0.0))), u.x),
    mix(vhash(i.add(vec2(0.0, 1.0))), vhash(i.add(vec2(1.0, 1.0))), u.x),
    u.y);
});
const fbm = Fn(([p]) =>
  vnoise(p).mul(0.6).add(vnoise(p.mul(2.17).add(vec2(5.3, 8.1))).mul(0.4)));

// charReveal：双纹理 wipe。uProg 0→1 从上往下；
// n 噪声扰动前锋线（犬牙交错的烧蚀感）。oldC/newC = 采样好的 vec4（调用点传入）。
const crShade = Fn(([oldC, newC, uProg, uTime]) => {
  const y = oneMinus(uv().y);                                     // 从上往下 0→1
  const n = fbm(uv().mul(vec2(7.0, 10.0)).add(vec2(0.0, uTime.mul(-1.6))));
  const frontChar = uProg.mul(1.35);                              // 焦化锋（快，在前）
  const frontShow = uProg.mul(1.35).sub(0.22);                    // 显形锋（滞后，火线刃口）
  const dChar = frontChar.sub(y).add(n.sub(0.5).mul(0.07));       // >0 = 已过焦化锋
  const dShow = frontShow.sub(y).add(n.sub(0.5).mul(0.05));       // >0 = 已过显形锋
  const isChar = smoothstep(0.0, 0.02, dChar);
  const isNew = smoothstep(0.0, 0.025, dShow);
  // 焦化区：旧图压黑成炭 + 噪声斑驳（未烧透前还残留一点旧图影子）
  const charC = oldC.rgb.mul(n.mul(0.10).add(0.10)).add(vec3(0.012, 0.010, 0.008));
  // 燃烧尾迹：显形锋刃口的 HDR 火线（uiScene bloom 拾取）
  const fireLine = exp(abs(dShow).mul(-80.0));
  const fire = vec3(2.7, 1.05, 0.22).mul(fireLine).mul(n.mul(0.45).add(0.55));
  // 焦化锋前缘暗红预告线（即将烧到）
  const scorch = exp(abs(dChar).mul(-55.0)).mul(oneMinus(isChar));
  // 新脸区：贴锋一段在白光中浮现（白光强度随距离指数衰减）——白光推到 HDR 2.6+
  // （bloom 阈 1.45 以上），white-in 区自然起晕（前沿要吃到辉光）
  const whiteK = exp(max(frontShow.sub(y), 0.0).mul(-6.0));
  const newShown = newC.rgb.add(vec3(2.6, 2.7, 3.0).mul(whiteK).mul(whiteK));
  // 合成：旧脸(带焦化预告线) → 焦化区(+火线) → 新脸(+白光)
  const c = mix(oldC.rgb.add(vec3(0.5, 0.1, 0.02).mul(scorch)), charC.add(fire), isChar).toVar();
  c.assign(mix(c, newShown, isNew));
  // 白热刃口：骑在显形锋线上的一条高 HDR 白（峰值 ~5.6，远超 bloom 阈）——
  // 推进前沿的发光特效不做贴图不做粒子，就输出白热色让 bloom 自然晕开；
  // 噪声调制造犬牙交错的闪烁刃口（与前锋扰动同源）
  const edgeW = exp(abs(dShow).mul(-30.0)).mul(n.mul(0.30).add(0.70));
  c.addAssign(vec3(5.4, 5.6, 6.2).mul(edgeW));
  const a = mix(oldC.a, newC.a, isNew); // 圆角/透明随脸走（焦化段沿用旧脸 alpha）
  return vec4(c, a);
});

/** 默认模式：焦化 → 燃烧尾迹 → 白光新脸。返回演出时长（ms，供节拍链留白）。 */
// 一道游走的刃尖先切出细缝，再向两边剥开。噪声只揉在缝边上，不挪动字和费用。
const edgeShade = Fn(([oldC, newC, p]) => {
  const st = uv();
  const along = st.x.mul(0.48).add(st.y.mul(0.52));
  const across = st.y.sub(st.x.mul(0.65)).sub(0.185);
  const grit = fbm(st.mul(vec2(21, 31))).sub(0.5);
  const cross = abs(across.add(grit.mul(0.023)));
  const tip = p.mul(5.2).sub(0.04);
  const trail = smoothstep(0, 0.07, tip.sub(along));
  const seam = cross.sub(max(0, p.sub(0.16)).mul(1.32));
  const depth = smoothstep(-0.016, 0.019, seam.negate()).mul(smoothstep(0.13, 0.22, p));
  const c = mix(oldC.rgb, newC.rgb, depth).toVar();
  const edge = exp(abs(seam).mul(-48)).mul(trail);
  const frost = exp(abs(seam).mul(-10)).mul(grit.add(0.53)).mul(trail);
  const heat = exp(abs(tip.sub(along)).mul(-27)).mul(exp(cross.mul(-14)));
  c.mulAssign(oneMinus(frost.mul(0.63)));
  c.addAssign(vec3(0.36, 0.61, 0.95).mul(frost).add(vec3(1.39, 1.65, 1.86).mul(edge)));
  c.addAssign(vec3(2.8, 2.25, 1.35).mul(heat));
  return vec4(c, mix(oldC.a, newC.a, depth));
});

// 晋升像在原画上压下一枚烫金印。先由画心向外拓开纸纹，经过边框时沿框走金。
const gildShade = Fn(([oldC, newC, p]) => {
  const st = uv();
  const q = abs(st.sub(vec2(0.5, 0.63))).mul(vec2(1, 1.35));
  const fibre = fbm(st.mul(vec2(41, 89))).sub(0.5);
  const dist = q.length().mul(0.55).add(max(q.x, q.y).mul(0.45)).add(fibre.mul(0.029));
  const d = p.mul(1.29).sub(0.117).sub(dist);
  const coverage = smoothstep(-0.016, 0.016, d);
  const front = exp(abs(d).mul(-59));
  const glow = exp(abs(d).mul(-12));
  const paper = mix(oldC, newC, coverage);
  const edge = abs(st.sub(0.5));
  const frame = exp(abs(max(edge.x, edge.y).sub(0.474)).mul(-174));
  const luma = dot(paper.rgb, vec3(0.30, 0.59, 0.11));
  const foil = glow.mul(fibre.add(0.58)).mul(luma.add(0.12)).mul(1.42);
  const trace = front.mul(1.14).add(foil).add(frame.mul(glow).mul(2.73));
  const color = paper.rgb.mul(oneMinus(glow.mul(0.24))).add(vec3(1.79, 1.07, 0.29).mul(trace));
  return vec4(color, paper.a);
});

// 换面只保留一个拥有者。既能由战斗补间播放，也能让房间时间线直接采样。
function prepareReveal(view, cardData, bakeFace, shade, onCancel) {
  view._transformCancel?.();
  view.paper?.reset();
  const bakedNew = bakeFace ? bakeFace(cardData) : view._bakeFace(cardData);
  const scope = new GpuResourceScope('cardReveal');
  // Shift、目标预览和同步都可能在过渡中重烤底牌，叠层必须自己持有旧脸。
  const oldTex = scope.retain(view.faceMesh.material.map);
  scope.own(bakedNew.texture);
  const uProg = uniform(0);
  const uTime = uniform(0);
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  // colorNode 全量接管输出（vec4.a = 片元透明度）；双纹理在调用点采样进 Fn
  mat.colorNode = shade(
    texture(oldTex, uv()), texture(bakedNew.texture, uv()), uProg, uTime);
  const geo = new THREE.PlaneGeometry(view.cardWidth, view.cardHeight);
  const overlay = new THREE.Mesh(geo, mat);
  overlay.name = 'transformOverlay';
  overlay.position.z = 3; // 压过牌面一切特效层（veil 0.35~edge 0.6，见 CardFxLayer 约定）
  scope.adopt(overlay);
  view.add(overlay);

  function close(commit) {
    if (view._transformCancel !== cancel) return;
    view._transformCancel = null;
    view.remove(overlay);
    if (commit) view.applyBakedFace(cardData, bakedNew);
    else onCancel?.();
    scope.dispose();
  }
  const cancel = () => close(false);
  view._transformCancel = cancel;
  return {
    sample(progress, time = 0) {
      uProg.value = progress;
      uTime.value = time;
    },
    commit: () => close(true),
  };
}

export function prepareGild(view, cardData, bakeFace) {
  return prepareReveal(view, cardData, bakeFace, gildShade);
}

function reveal(view, cardData, { bakeFace, onDone }, shade) {
  const duration = 0.82, state = { prog: 0 };
  let tween;
  const layer = prepareReveal(view, cardData, bakeFace, shade, () => tween?.kill());
  tween = gsap.to(state, {
    prog: 1, duration, ease: 'power1.inOut',
    onUpdate: () => layer.sample(state.prog, state.prog * duration),
    onComplete: () => { layer.commit(); onDone?.(); },
  });
  return duration * 1000;
}

/** 瞬时换脸（放缩/金光由调用方自理）。 */
function pulse(view, cardData, { onDone }) {
  view._transformCancel?.();
  view.setCard(cardData);
  onDone?.();
  return 0;
}

/** 变换模式注册表：日后新模式 = 这里加一行 + 调用点传 mode。 */
export const CARD_TRANSFORM_MODES = {
  charReveal: (view, card, opts) => reveal(view, card, opts, crShade),
  edgeReveal: (view, card, opts) => reveal(view, card, opts, edgeShade),
  pulse,
};

/**
 * 播卡牌变换演出。
 * @param {CardObject} view 卡牌视图（叠层挂为它的小孩，跟随位移/缩放/弹簧）
 * @param {object} cardData 新卡数据（落幕一刻经 applyBakedFace 成对替换纹理+hit map）
 * @param {object} opts { mode='charReveal', bakeFace, onDone }
 * @returns 演出时长 ms
 */
export function playCardTransform(view, cardData, { mode = 'charReveal', bakeFace, onDone } = {}) {
  const impl = CARD_TRANSFORM_MODES[mode] ?? CARD_TRANSFORM_MODES.charReveal;
  return impl(view, cardData, { bakeFace, onDone });
}
