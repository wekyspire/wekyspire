// 手绘立牌的关节权重。甲胄按膝、腰、肩、颈分段，枝叶和胶体则从根部连续弯曲。
// 同一份小网格供主画面、深度、投影和选取使用。只在动作中改写 position，原画与 UV 不变。
import { PlaneGeometry, Vector3 } from 'three';
import { gauntletJoint } from './gauntletJoint.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function smooth(lo, hi, x) {
  const k = clamp((x - lo) / (hi - lo), 0, 1);
  return k * k * (3 - 2 * k);
}

export function bodyType(side, id = '') {
  if (side === 'player') return 'knight';
  if (side === 'ally') return 'companion';
  if (/^(nymph|motherNymph)/.test(id)) return 'moth';
  if (/^(corpAssassin|spy|killer|hunter)/.test(id)) return 'rogue';
  if (/^(knightCommander|courtSquire|wireGuard|ironGuard|palaceGuard|legionnaire|soldier|corpGuard|recruitGunner|sniper)/.test(id)) return 'guard';
  if (/^(channeler|apprentice|lampClerk|bugler|lateBugler|bishopMarchand|candleWarden|oracleYes|oracleNo)/.test(id)) return 'robe';
  if (/^burnBot/.test(id)) return 'engine';
  if (/^(slime|bigSlime|pufferToad|blastPod|mossBall|corruptSeed)/.test(id)) return 'gel';
  if (/^(thornWeed|rotten|corruptSource|corruptLord)/.test(id)) return 'root';
  if (/^(buzzbug|staticPuff|wraith)/.test(id)) return 'flight';
  if (/^(rock|stoneCocoon|carrionBeetle|pangolinKing|mefm1|hedgehog)/.test(id)) return 'shell';
  return 'beast';
}

export function createStandeeSkin(w, h, kind, id) {
  const hound = id === 'snowwolf', wolf = id === 'kardas', rake = id === 'youngRakshasa';
  const machine = id === 'mefm1' || kind === 'engine';
  const sentry = kind === 'guard', robe = kind === 'robe', moth = kind === 'moth';
  const warden = id === 'candleWarden', commander = id === 'knightCommander';
  const marksman = /^(recruitGunner|sniper)/.test(id);
  const rogue = kind === 'rogue';
  const cloak = id === 'pyro', roots = id === 'corruptSource', plates = id === 'pangolinKing';
  const boss = wolf || machine || cloak || roots || plates || warden || commander;
  const knight = kind === 'knight';
  // 瑞米正面图朝左，背面图朝右。区分头颈与尾巴，翻面后仍绕各自的根部转。
  const fox = kind === 'companion';
  const armed = sentry || robe || rogue;
  const cloth = cloak || roots || robe || rogue;
  // 窄立绘的步幅随腿间距缩小，收脚时不让两条腿交叉翻面。
  const gait = knight || fox || hound ? 1 : sentry || rogue ? Math.min(0.61, w / h) : 0;
  const nose = id === 'remi_front' ? -1 : 1;
  const flexible = kind === 'root' || kind === 'gel';
  const articulated = gait > 0 || rake || robe || moth;
  const cols = boss ? 30 : knight ? 24 : articulated ? 20 : 10;
  const rows = boss || articulated ? 24 : 14;
  const geometry = new PlaneGeometry(w, h, cols, rows);
  // r185 的 DynamicDrawUsage 即使待机也会逐帧上传。动作和复位已经显式递增版本。
  const joint = knight ? gauntletJoint(geometry) : null;
  const pos = geometry.attributes.position;
  const rest = pos.array.slice();
  const hip = knight || sentry ? 0.36 : flexible ? 0.08 : 0.24;
  const neck = hound ? 0.54 : fox ? 0.5 : knight || sentry || robe ? 0.8 : 0.66;
  const pivotX = hound ? -0.107 * w / h : fox ? nose * 0.19 * w / h : wolf || warden ? -0.27 * w / h : 0;
  const waistX = warden ? pivotX : 0;
  // 绑定时算一次权重。膝盖屈曲、肩甲前送时让中部背甲和剑身尽量保持刚性。
  const weights = [];
  for (let j = 0; j < pos.count; j++) {
    const u = geometry.attributes.uv.getX(j);
    const v = geometry.attributes.uv.getY(j);
    const along = nose > 0 ? u : 1 - u;
    weights.push({
      tail: hound ? smooth(0.74, 0.99, u) * smooth(0, 0.19, v) * (1 - smooth(0.46, 0.69, v))
        : fox ? (1 - smooth(0.17, 0.53, along)) * smooth(0.31, 0.61, v) : 0,
      foot: gait ? (smooth(commander ? 0.6 : 0.29, commander ? 0.88 : 0.71, u) * 2 - 1)
        * (1 - smooth(0.04, 0.33, v)) * gait : 0,
      x: rest[j * 3] / h, y: v,
      // 守钟人与钟壳在同一张手绘上。空隙内衰减权重，不让钟座随手腕旋转。
      // 守钟人与右侧座钟共用一张画。只在中间的透明带过渡，限制朝钟摆一侧的位移。
      mobile: warden ? 1 - smooth(0.398, 0.665, u) : 1,
      wing: moth ? Math.max(0, v - 0.24) * smooth(0.24, 0.48, v) * smooth(0.15, 0.4, u) : 0,
      knee: knight || sentry ? smooth(0.01, 0.4, v) : smooth(0, machine ? 0.46 : 0.64, v),
      spine: knight || sentry ? smooth(0.19, 0.56, v) : smooth(0, 0.88, v),
      head: hound ? (1 - smooth(0.32, 0.55, u)) * smooth(0.22, 0.43, v) : fox ? smooth(0.38, 0.77, along) * smooth(0.32, 0.65, v) : knight
        ? smooth(0.77, 0.89, v) * (1 - smooth(0.58, 0.73, u))
        : wolf ? (1 - smooth(0.15, 0.34, u)) * smooth(0.39, 0.55, v)
          : machine ? 0 : smooth(0.52, 0.92, v),
      // 取原画上的颚缝、衣褶、趾端和背鳞。膝部机匣保持水平，树根与衣摆只在自由端张开。
      jaw: wolf ? (1 - smooth(0.082, 0.19, u)) * smooth(0.46, 0.61, v)
        * (1 - smooth(0.67, 0.78, v))
        : hound ? smooth(0.19, 0.27, u) * (1 - smooth(0.32, 0.43, u))
          * smooth(0.28, 0.365, v) * (1 - smooth(0.408, 0.455, v)) : 0,
      hem: cloth ? (u - 0.5) * smooth(0.01, 0.13, v) * (1 - smooth(0.15, 0.55, v)) : 0,
      scale: plates ? smooth(0.41, 0.86, v) * smooth(0.12, 0.4, u) * (1 - smooth(0.66, 0.99, u)) : 0,
      brace: machine ? (u < 0.42 ? -0.45 : 0.45) : 0,
      arm: knight ? smooth(0.58, 0.9, u) * smooth(0.20, 0.38, v) * (1 - smooth(0.53, 0.85, v))
        : commander ? (1 - smooth(0.38, 0.68, u)) * smooth(0.36, 0.57, v) * (1 - smooth(0.68, 0.84, v))
        : armed ? (1 - smooth(0.19, 0.54, u)) * smooth(0.15, 0.41, v)
          * (1 - smooth(marksman ? 0.57 : 0.66, 0.91, v))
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
    const reach = warden ? Math.min(0.48, 0.51 * w / h) : Math.min(1, h * 1.04 / w);
    const crouch = clamp(p.crouch + restWeight * 0.065, -0.055, knight ? 0.129 : 0.14);
    const bend = clamp(p.bend + restWeight * (knight ? 0.105 : -0.09), -0.34, 0.34) * reach;
    const twist = clamp(p.twist, -0.56, 0.56);
    const nod = clamp(p.nod + restWeight * (knight ? 0.15 : -0.09), -0.32, 0.32) * reach * (fox ? 0.78 : 1);
    const arm = knight ? clamp(p.arm, -0.064, 0.14) : rake ? clamp(p.arm, -0.08, 0.11)
      : armed ? clamp(p.arm, -0.072, 0.104) * Math.min(1, w / h * 1.4) : 0;
    const elbow = knight ? clamp(p.elbow ?? 0, 0, 2.55) : 0;
    const jaw = wolf || hound ? clamp(p.jaw ?? 0, -0.6, 1) : 0;
    const stride = gait ? clamp(p.stride ?? 0, -1, 1) : 0;
    const flare = hound || fox || cloth || plates || moth ? clamp(p.flare ?? 0, -1, 1) : 0;
    if (!(crouch || bend || twist || nod || arm || jaw || flare || stride || elbow)) return reset();
    if (dirty && last.crouch === crouch && last.bend === bend && last.twist === twist
      && last.nod === nod && last.arm === arm && last.elbow === elbow && last.jaw === jaw && last.flare === flare && last.stride === stride) return;
    last.crouch = crouch; last.bend = bend; last.twist = twist; last.nod = nod; last.arm = arm;
    last.elbow = elbow;
    last.jaw = jaw; last.flare = flare; last.stride = stride;
    const cb = Math.cos(bend), sb = Math.sin(bend);
    const ct = Math.cos(twist), st = Math.sin(twist);
    const cn = Math.cos(nod), sn = Math.sin(nod);
    // 翅膀绕翅根向镜头转动，胸腹留在立牌平面。短翼也可从背面越过原位。
    const tailAngle = hound ? flare * 0.33 : fox ? flare * 0.304 : 0;
    const tc = Math.cos(tailAngle) - 1, ts = Math.sin(tailAngle);
    const fold = moth ? flare * 0.85 : 0;
    const wingY = Math.cos(fold) - 1, wingZ = Math.sin(fold);
    const armX = armed ? -0.64 : rake ? -0.54 : 1;
    for (let j = 0; j < weights.length; j++) {
      const { x, y, knee, spine, head, arm: sleeve, jaw: chin, scale, hem, brace, mobile, wing, tail, foot } = weights[j];
      const tx = x + (hound ? -0.28 : nose * 0.18) * w / h, ty = y - (hound ? 0.31 : 0.45);
      const reachFoot = stride * foot;
      const liftFoot = Math.max(0, -reachFoot) * (1 - Math.abs(stride)) * 0.16;
      // 先颈部相对旋转，再让整个上身绕髋转。腿部由踩实的脚与下沉的髋共同约束。
      const hx = x + ((cn - 1) * (x - pivotX) + sn * (y - neck)) * head;
      const hy = y + ((cn - 1) * (y - neck) - sn * (x - pivotX)) * head;
      const bx = cb * ct * (hx - waistX) + sb * (hy - hip) + waistX;
      const by = cb * (hy - hip) - sb * ct * (hx - waistX) + hip;
      const kneeFlex = 4 * knee * (1 - knee) * crouch;
      pos.setXYZ(j,
        h * (x + mobile * ((bx - x) * spine + armX * arm * sleeve + (knight ? 0.38 : brace) * kneeFlex + hem * flare * 0.18
          + reachFoot * 0.084 + tail * (tc * tx - ts * ty))),
        h * (y - 0.5 + mobile * ((by - y) * spine - crouch * knee + arm * sleeve * (rake ? 0.32 : 0.72)
          - chin * jaw * 0.043 + scale * flare * 0.08 + wingY * wing + liftFoot + tail * (tc * ty + ts * tx))),
        h * mobile * (-st * hx * spine - kneeFlex * 0.36 + arm * sleeve * (rake ? 1 : 0.24)
          + flare * (scale * 0.071 - hem * 0.15) + wingZ * wing));
    }
    joint?.(elbow, arm);
    pos.needsUpdate = true;
    dirty = true;
  }

  // 在 UV 落到的实际三角形内做重心插值。细到眼睛、炮口的挂点也能按原画连续定位。
  function point(u, v, out = new Vector3()) {
    const x = clamp(u, 0, 1) * cols, y = (1 - clamp(v, 0, 1)) * rows;
    const i = Math.min(cols - 1, Math.floor(x)), j = Math.min(rows - 1, Math.floor(y));
    const du = x - i, dv = y - j, flip = du + dv > 1;
    // 直接读该三角的三个顶点，切开的护臂和手背锚点才能同步。
    const index = geometry.index.array, start = (j * cols + i) * 6;
    const a = index[start + (flip ? 4 : 0)];
    const b = index[start + (flip ? 3 : 2)], c = index[start + (flip ? 5 : 1)];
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
