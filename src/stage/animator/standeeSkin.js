// 手绘立牌的关节权重。甲胄按膝、腰、肩、颈分段，枝叶和胶体则从根部连续弯曲。
// 同一份小网格供主画面、深度、投影和选取使用。只在动作中改写 position，原画与 UV 不变。
import { DynamicDrawUsage, PlaneGeometry, Vector3 } from 'three';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function smooth(lo, hi, x) {
  const k = clamp((x - lo) / (hi - lo), 0, 1);
  return k * k * (3 - 2 * k);
}

export function bodyType(side, id = '') {
  if (side === 'player') return 'knight';
  if (side === 'ally') return 'companion';
  if (/^(slime|pufferToad|blastPod|mossBall|corruptSeed)/.test(id)) return 'gel';
  if (/^(thornWeed|rotten|corruptSource|corruptLord)/.test(id)) return 'root';
  if (/^(buzzbug|staticPuff|wraith)/.test(id)) return 'flight';
  if (/^(rock|stoneCocoon|carrionBeetle|pangolinKing|mefm1|hedgehog)/.test(id)) return 'shell';
  return 'beast';
}

export function createStandeeSkin(w, h, kind, id) {
  const wolf = id === 'kardas', rake = id === 'youngRakshasa';
  const machine = id === 'mefm1';
  const cloak = id === 'pyro', roots = id === 'corruptSource', plates = id === 'pangolinKing';
  const boss = wolf || machine || cloak || roots || plates;
  const knight = kind === 'knight';
  const flexible = kind === 'root' || kind === 'gel';
  const cols = boss ? 30 : knight || rake ? 20 : 10;
  const rows = boss || knight || rake ? 24 : 14;
  const geometry = new PlaneGeometry(w, h, cols, rows);
  const pos = geometry.attributes.position.setUsage(DynamicDrawUsage);
  const rest = pos.array.slice();
  const hip = knight ? 0.36 : flexible ? 0.08 : 0.24;
  const neck = knight ? 0.82 : 0.66;
  const pivotX = wolf ? -0.27 * w / h : 0;
  // 绑定时算一次权重。膝盖屈曲、肩甲前送时让中部背甲和剑身尽量保持刚性。
  const weights = [];
  for (let j = 0; j < pos.count; j++) {
    const u = geometry.attributes.uv.getX(j);
    const v = geometry.attributes.uv.getY(j);
    weights.push({
      x: rest[j * 3] / h, y: v,
      knee: knight ? smooth(0.01, 0.4, v) : smooth(0, machine ? 0.46 : 0.64, v),
      spine: knight ? smooth(0.19, 0.56, v) : smooth(0, 0.88, v),
      head: knight
        ? smooth(0.77, 0.89, v) * (1 - smooth(0.58, 0.73, u))
        : wolf ? (1 - smooth(0.15, 0.34, u)) * smooth(0.39, 0.55, v)
          : machine ? 0 : smooth(0.52, 0.92, v),
      // 取原画上的颚缝、衣褶、趾端和背鳞。膝部机匣保持水平，树根与衣摆只在自由端张开。
      jaw: wolf ? (1 - smooth(0.082, 0.19, u)) * smooth(0.46, 0.61, v)
        * (1 - smooth(0.67, 0.78, v)) : 0,
      hem: cloak || roots ? (u - 0.5) * smooth(0.01, 0.13, v) * (1 - smooth(0.15, 0.55, v)) : 0,
      scale: plates ? smooth(0.41, 0.86, v) * smooth(0.12, 0.4, u) * (1 - smooth(0.66, 0.99, u)) : 0,
      brace: machine ? (u < 0.42 ? -0.45 : 0.45) : 0,
      arm: knight ? smooth(0.58, 0.9, u) * smooth(0.20, 0.38, v) * (1 - smooth(0.53, 0.85, v))
        : rake ? smooth(0.33, 0.57, u) * (1 - smooth(0.69, 0.92, u))
          * smooth(0.09, 0.23, v) * (1 - smooth(0.32, 0.63, v)) : 0,
    });
  }
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += h * 0.45;
  let dirty = false;
  const last = {};
  function reset() {
    if (!dirty) return;
    dirty = false;
    pos.array.set(rest);
    pos.needsUpdate = true;
  }
  function apply(p, stoop = 0) {
    // 交叠时主动发力优先于残血待机。宽体怪物限制端点的杠杆长度，防止折回穿面。
    const restWeight = stoop * (1 - smooth(0, 0.11, Math.abs(p.crouch) + Math.abs(p.bend) + Math.abs(p.twist)));
    const reach = Math.min(1, h * 1.04 / w);
    const crouch = clamp(p.crouch + restWeight * 0.065, -0.055, knight ? 0.129 : 0.14);
    const bend = clamp(p.bend + restWeight * (knight ? 0.105 : -0.09), -0.34, 0.34) * reach;
    const twist = clamp(p.twist, -0.56, 0.56);
    const nod = clamp(p.nod + restWeight * (knight ? 0.15 : -0.09), -0.32, 0.32) * reach;
    const arm = knight ? clamp(p.arm, -0.064, 0.14) : rake ? clamp(p.arm, -0.08, 0.11) : 0;
    const jaw = wolf ? clamp(p.jaw ?? 0, -0.6, 1) : 0;
    const flare = cloak || roots || plates ? clamp(p.flare ?? 0, -1, 1) : 0;
    if (!(crouch || bend || twist || nod || arm || jaw || flare)) return reset();
    if (dirty && last.crouch === crouch && last.bend === bend && last.twist === twist
      && last.nod === nod && last.arm === arm && last.jaw === jaw && last.flare === flare) return;
    last.crouch = crouch; last.bend = bend; last.twist = twist; last.nod = nod; last.arm = arm;
    last.jaw = jaw; last.flare = flare;
    const cb = Math.cos(bend), sb = Math.sin(bend);
    const ct = Math.cos(twist), st = Math.sin(twist);
    const cn = Math.cos(nod), sn = Math.sin(nod);
    for (let j = 0; j < weights.length; j++) {
      const { x, y, knee, spine, head, arm: sleeve, jaw: chin, scale, hem, brace } = weights[j];
      // 先颈部相对旋转，再让整个上身绕髋转。腿部由踩实的脚与下沉的髋共同约束。
      const hx = x + ((cn - 1) * (x - pivotX) + sn * (y - neck)) * head;
      const hy = y + ((cn - 1) * (y - neck) - sn * (x - pivotX)) * head;
      const bx = cb * ct * hx + sb * (hy - hip);
      const by = cb * (hy - hip) - sb * ct * hx + hip;
      const kneeFlex = 4 * knee * (1 - knee) * crouch;
      pos.setXYZ(j,
        h * (x + (bx - x) * spine + (rake ? -0.54 : 1) * arm * sleeve + (knight ? 0.38 : brace) * kneeFlex + hem * flare * 0.18),
        h * (y - 0.5 + (by - y) * spine - crouch * knee + arm * sleeve * (rake ? 0.32 : 0.72) - chin * jaw * 0.043 + scale * flare * 0.08),
        h * (-st * hx * spine - kneeFlex * 0.36 + arm * sleeve * (rake ? 1 : 0.24) + flare * (scale * 0.071 - hem * 0.15)));
    }
    pos.needsUpdate = true;
    dirty = true;
  }

  // 在 UV 落到的实际三角形内做重心插值。细到眼睛、炮口的挂点也能按原画连续定位。
  function point(u, v, out = new Vector3()) {
    const x = clamp(u, 0, 1) * cols, y = (1 - clamp(v, 0, 1)) * rows;
    const i = Math.min(cols - 1, Math.floor(x)), j = Math.min(rows - 1, Math.floor(y));
    const du = x - i, dv = y - j, flip = du + dv > 1;
    const a = j * (cols + 1) + i + (flip ? cols + 2 : 0);
    const step = flip ? -1 : 1, b = a + step, c = a + step * (cols + 1);
    const wb = flip ? 1 - du : du, wc = flip ? 1 - dv : dv;
    const wa = 1 - wb - wc;
    return out.set(
      wa * pos.getX(a) + wb * pos.getX(b) + wc * pos.getX(c),
      wa * pos.getY(a) + wb * pos.getY(b) + wc * pos.getY(c),
      wa * pos.getZ(a) + wb * pos.getZ(b) + wc * pos.getZ(c),
    );
  }
  return { geometry, apply, reset, point };
}
