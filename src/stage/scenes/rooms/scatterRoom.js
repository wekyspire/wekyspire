// 通用房间以带状地块取样。和要塞的分组规划共用落件、占地、挂灯与交互登记。
import * as THREE from 'three';
import { K, P, shade, createRng } from '../kit/index.js';
import { propRegistry, getProp } from '../props/index.js';
import { FLOOR_X0, BACK_WALL_Z } from './walls.js';

// ---- L0 功能分区（地块红线法的带状分区；密度/格宽由配方 bandDensities 供给）----
const BANDS = {
  back: { x0: -86, x1: 134, z0: -78, z1: -64, wall: 'back' },   // 背墙边缘带（相机权重最高）
  left: { x0: -86, x1: -72, z0: -58, z1: 98, wall: 'left' },    // 左墙边缘带
  right: { x0: 102, x1: 136, z0: -58, z1: 58 },                 // 右墙边缘带（相机权重中）
  mid: { x0: -86, x1: -42, z0: -66, z1: -36 },                  // 中景带（敌侧翼，稀疏大剪影）
  midRight: { x0: 48, x1: 98, z0: -34, z1: 26 },                // 战场右翼（走廊与右墙之间，破空旷）
  fgLeft: { x0: -84, x1: -56, z0: 48, z1: 98 },                 // 前景角袋（框景大剪影，密度极低）
  fgRight: { x0: 58, x1: 96, z0: 44, z1: 96 },
  front: { x0: -38, x1: 46, z0: 56, z1: 100 },                  // 相机侧前景（小件点缀，框底边）
};

// 风味分区 tag（CATALOG2 §0.5：每件资产带且仅带一个区带 tag，多语境省视同 generic）
const ZONE_TAGS = ['prison', 'barrack', 'chapel', 'crypt', 'library', 'kitchen', 'smith', 'arcane', 'nature', 'quarters', 'vault', 'generic'];

// ---- 选品：tag 权重池（区带 tag + 内容 tag 加权）----
function zoneOf(def) {
  for (const t of def.tags || []) if (ZONE_TAGS.includes(t)) return t;
  return 'generic';
}

function tagWeight(def, weights = {}) {
  let w = weights[zoneOf(def)] || 0;
  for (const t of def.tags || []) w += weights[t] || 0;
  return w;
}

// 交互设施（老虎机 / 银行机 / 售货机…：prop 定义带 `interactive` 标签，build 时挂 userData.interactive
// 由 RoomStage 的 rig 驱动）：**只能由配方 guaranteed 定点摆放**，绝不进任何随机池。
// 它们带着 container / lamp / metal / glass 这些通用标签，不挡就会在任意 PCG 房间里随机长出
// （三台机器只出现在商店房——kind 表 'shop' 层的 shop 配方定点摆放）。
// 场景层的口径是"随机撒布永不放交互件"，两者互补。
const isInteractiveFixture = (d) => (d.tags ?? []).includes('interactive');

export function poolByPlace(place, weights) {
  return [...propRegistry.values()].filter(
    // mount:'ceiling' 的件（吊香炉/吊灯/梁上巢）原点在天花板——进地面撒布只会埋进地板
    // 浪费槽位，一律排除（顶挂走 ceiling 专用通道）
    d => d.place === place && d.mount !== 'ceiling' && !isInteractiveFixture(d) && tagWeight(d, weights) > 0,
  );
}

export function pickWeighted(rng, pool, weights, { sizeBias = 0, wideBias = 0 } = {}) {
  const w = (d) => {
    let x = tagWeight(d, weights);
    if (sizeBias > 0 && d.footprint) x *= 1 + (Math.max(d.footprint.x, d.footprint.z) / 8) * sizeBias;
    if (wideBias > 0 && d.bayWidth === 2) x *= wideBias;
    return x;
  };
  let total = 0;
  for (const d of pool) total += w(d);
  if (total <= 0) return null;
  let roll = rng() * total;
  for (const d of pool) {
    roll -= w(d);
    if (roll <= 0) return d;
  }
  return pool[pool.length - 1];
}

export function scatterRoom({
  recipe, seed, left, back, terra, ty, terraIsBarren, liveRoot, placements,
  claim, blocked, track, collectAuxAnchors, pushNotifiable, placeFixtures,
}) {
  const recipeId = recipe.id;
  const scatterScale = recipe.scatter.scale ?? 1;
  // ---- 单调打断体（breaker）：打破"两面墙+一个地板"的基本几何组合（原则）----
  // 手段不限于立柱：房中立柱/断柱、墙角塌方体（大石块向上堆高）、岩堆、
  // 木箱高塔（向上堆积）、贴墙斜倒石板（斜线破竖横）——按候选点语义 rng 选型。
  // 所有点位都不进战线走廊（blocked() 由 keepout 保证），footprint 走 scatterScale 放大。
  const breakerRng = createRng(`${seed}:${recipeId}:breaker`);
  const columnDef = getProp('columnRound');
  // 程序化打断体（与 cratePile 同范式：合成 def，几何全走 kit 图元）
  const BREAKER_DEFS = {
    collapsedCorner: {
      id: 'collapsedCorner', place: 'prop', tags: ['stone', 'rubble'], behaviors: [],
      footprint: { x: 13, z: 13 }, // 墙角塌方：充填一角，石块两三层向上堆
      build({ rng }) {
        const g = new THREE.Group();
        const n = 5 + Math.floor(rng() * 3);
        for (let i = 0; i < n; i++) {
          const s = 3.5 + rng() * 3.5;
          const b = K.box({ color: shade(P.stone, -0.16 + rng() * 0.2), size: [s, s * (0.6 + rng() * 0.5), s * (0.7 + rng() * 0.4)] });
          K.jitter(b, rng, { pos: 0.08, rot: 0.03 });
          const ring = i < 3 ? 4.2 : 1.2; // 底层贴外圈、上层收进中心 = 塌落堆形
          const a = rng() * Math.PI * 2;
          K.put(b, Math.cos(a) * ring, s * 0.32 + (i >= 3 ? 4.5 + rng() * 2 : 0), Math.sin(a) * ring);
          b.rotation.y = rng() * Math.PI;
          g.add(b);
        }
        return g;
      },
    },
    rockPile: {
      id: 'rockPile', place: 'prop', tags: ['stone', 'rubble'], behaviors: [],
      footprint: { x: 10, z: 9 },
      build({ rng }) {
        const g = new THREE.Group();
        const n = 4 + Math.floor(rng() * 3);
        for (let i = 0; i < n; i++) {
          const r = 1.8 + rng() * 2.2;
          const rock = K.cyl({ color: shade(P.stone, -0.1 + rng() * 0.18), r, rTop: r * (0.55 + rng() * 0.3), h: r * (0.9 + rng() * 0.6), seg: 6 });
          K.jitter(rock, rng, { pos: 0.06, rot: 0.04 });
          K.put(rock, (rng() - 0.5) * 5.5, r * 0.4 + (i >= 3 ? r * 0.8 : 0), (rng() - 0.5) * 4.5);
          rock.rotation.y = rng() * Math.PI;
          g.add(rock);
        }
        return g;
      },
    },
    crateTower: {
      id: 'crateTower', place: 'prop', tags: ['container', 'generic'], behaviors: [],
      footprint: { x: 6.5, z: 6.5 }, // 向上堆积：2~3 层大木箱塔（竖向体量）
      build({ rng }) {
        const g = new THREE.Group();
        const levels = 2 + Math.floor(rng() * 2);
        for (let lv = 0; lv < levels; lv++) {
          for (let k = 0; k < 2; k++) {
            if (lv > 0 && rng() < 0.3) continue;
            const s = 2.8 + rng() * 0.9;
            const b = K.box({ color: shade(P.wood, -0.18 + rng() * 0.2), size: [s, s, s] });
            K.jitter(b, rng, { pos: 0.04, rot: 0.02 });
            K.put(b, (k - 0.5) * (s + 0.3) + (rng() - 0.5), s / 2 + lv * (s + 0.15), (rng() - 0.5) * 1.5);
            b.rotation.y = (rng() - 0.5) * 0.4;
            g.add(b);
          }
        }
        return g;
      },
    },
    leaningSlab: {
      id: 'leaningSlab', place: 'prop', tags: ['stone', 'rubble'], behaviors: [],
      footprint: { x: 5, z: 9 }, // 斜线：断板斜靠墙面（顶端倒向墙，碎块散在板脚）
      build({ rng }) {
        const g = new THREE.Group();
        const inner = new THREE.Group();
        // 尺寸克制（板子一大就读成墙色大长方体、冒充墙体）：
        // 窄板（4~5.4 宽）+ 低板（13~20 高）+ 陡斜（42°+）——读作"塌下来的断板"而非墙
        const h = 13 + rng() * 7;
        const slab = K.box({ color: shade(P.stone, -0.3 + rng() * 0.16), size: [3.8 + rng() * 1.6, h, 2.2] });
        K.jitter(slab, rng, { rot: 0.012 });
        K.chip(slab, { corner: [1, 1, 1], amount: 0.35 }); // 顶角崩缺
        K.put(slab, 0, h / 2 - 0.5, 0);
        inner.add(slab);
        // 断口截面：板顶一道浅色茬口（读出断裂面）
        inner.add(K.put(K.box({ color: shade(P.stone, 0.02), size: [3.4, 0.7, 2.0] }), 0, h - 0.8, 0));
        // 板面裂缝两道（深色细条贴面）
        for (let i = 0; i < 2; i++) {
          const crack = K.box({ color: shade(P.night, 0.1), size: [0.4 + rng() * 0.5, h * (0.3 + rng() * 0.3), 0.2], family: 'unlit' });
          K.tilt(crack, 0, 0, (rng() - 0.5) * 0.5);
          inner.add(K.put(crack, (rng() - 0.5) * 2.4, h * (0.35 + rng() * 0.3), 1.15));
        }
        for (let i = 0; i < 3; i++) {
          const s = 1.2 + rng() * 1.2;
          const b = K.box({ color: shade(P.stone, -0.2 + rng() * 0.18), size: [s, s * 0.7, s] });
          K.put(b, (rng() - 0.5) * 4, s * 0.3, 2.4 + rng() * 2.2);
          b.rotation.y = rng() * Math.PI;
          inner.add(b);
        }
        // 斜靠：rotation.x 正值把顶端倒向局部 -z（由 spot.ry 把局部 -z 对准墙）
        inner.rotation.x = 0.42 + rng() * 0.18;
        g.add(inner);
        return g;
      },
    },
  };
  // 候选点：两翼/近景（柱、塔、岩堆）+ 贴墙线（斜靠板）+ 墙角（塌方/岩堆，corner 标记）
  const BREAKER_SPOTS = [
    { x: -52, z: -30 }, { x: -50, z: -4 },               // 左翼（左墙与战场之间）
    { x: 66, z: -10 }, { x: 74, z: 16 }, { x: 92, z: -22 }, // 右翼（右墙与敌排之间）
    // 斜机位下 x=38 的近景高柱会正挡住敌排左端，把它移到画面右缘。
    { x: 88, z: 40 }, { x: -46, z: 44 },
    { x: -60, z: -70, ry: 0 }, { x: 48, z: -70, ry: 0 },      // 背墙贴墙线
    { x: -82, z: 30, ry: Math.PI / 2 }, { x: -82, z: -52, ry: Math.PI / 2 }, // 左墙贴墙线
    { x: -76, z: -71, corner: true }, { x: 120, z: -71, corner: true },      // 背墙两角（塌方叙事位）
  ];
  const pickBreaker = (rng, spot) => {
    if (spot.corner) return rng() < 0.55 ? 'collapsedCorner' : 'rockPile';
    if (spot.ry !== undefined) return rng() < 0.45 ? 'leaningSlab' : 'rockPile';
    const roll = rng();
    return roll < 0.45 ? 'column' : roll < 0.72 ? 'crateTower' : 'rockPile';
  };
  // 要塞左翼留给同一用途的一组小件。避免高箱堆遮住手臂和出手轨迹。
  const brPicks = BREAKER_SPOTS.slice();
  for (let i = brPicks.length - 1; i > 0; i--) {
    const j = Math.floor(breakerRng() * (i + 1));
    [brPicks[i], brPicks[j]] = [brPicks[j], brPicks[i]];
  }
  for (const spot of brPicks.slice(0, recipe.breakers ?? 5)) {
    const kind = pickBreaker(breakerRng, spot);
    let def; let buildOpts = { rng: createRng(`${seed}:${recipeId}:br:${spot.x}:${spot.z}`) };
    if (kind === 'column') {
      const broken = breakerRng() < 0.3;
      def = columnDef;
      buildOpts = { ...buildOpts, shaftH: broken ? 12 + breakerRng() * 12 : 34 + breakerRng() * 26 };
    } else {
      def = BREAKER_DEFS[kind];
    }
    const fp = def.footprint || { x: 4, z: 4 };
    // 斜靠板收 cap（放到 2.2× 就是墙色巨板，读作墙体——它只需"斜线破竖横"，不需撑体量）
    const ksc = kind === 'leaningSlab' ? Math.min(scatterScale, 1.35) : scatterScale;
    const bhx = (fp.x / 2) * ksc;
    const bhz = (fp.z / 2) * ksc;
    if (terraIsBarren(spot.x, spot.z)) continue; // 坡/缝不放打断体（大件插不进坡面）
    if (blocked(spot.x, spot.z, bhx, bhz, 1.2)) continue;
    const obj = def.build(buildOpts);
    // 斜靠板必须让局部 -z 对准墙（spot.ry），其余面向战场中轴
    const ry = spot.ry !== undefined ? spot.ry + (breakerRng() - 0.5) * 0.2
      : Math.atan2(0 - spot.x, -10 - spot.z);
    track(def, obj, { x: spot.x, y: ty(spot.x, spot.z), z: spot.z, ry, scale: ksc });
    claim(spot.x, spot.z, bhx, bhz, 1.2);
  }

  // ---- 皮肤咬口底部瓦砾接续：坍塌咬口在地板上留下石堆（墙→地叙事连续，wallSkin.floorRects）----
  for (const [wallSide, skin] of [['left', left.skin], ['back', back.skin]]) {
    for (const fr of skin?.floorRects || []) {
      const u = (fr.u0 + fr.u1) / 2;
      const x = wallSide === 'left' ? FLOOR_X0 + 6 : u;
      const z = wallSide === 'left' ? u : BACK_WALL_Z + 6.5;
      const def = BREAKER_DEFS.rockPile;
      const ksc = Math.min(scatterScale, 6.2 / (def.footprint.z / 2)); // 贴墙行深度 cap（同角簇口径）
      const fpx = (def.footprint.x / 2) * ksc; const fpz = (def.footprint.z / 2) * ksc;
      if (terraIsBarren(x, z)) continue;
      if (blocked(x, z, fpx, fpz, 1.2)) continue;
      const obj = def.build({ rng: createRng(`${seed}:${recipeId}:spill:${wallSide}:${Math.round(u)}`) });
      track(def, obj, { x, y: ty(x, z), z, ry: Math.atan2(0 - x, -10 - z), scale: ksc });
      claim(x, z, fpx, fpz, 1.2);
    }
  }

  // ---- L1 地块红线：边缘带/中景/前景逐格撒布 ----
  const plotRng = createRng(`${seed}:${recipeId}:plot`);
  let scatterNotifBudget = 3;   // 撒布件交互激活预算（见撒布段注释）
  const normalPool = poolByPlace('prop', recipe.scatter.tags)
    .concat(poolByPlace('smallWall', recipe.scatter.tags));
  const bigPool = (recipe.bigSilhouettes || []).map(id => getProp(id));

  // 扶壁肋墙带避让：件背缘与墙面间隙小于肋深时，给出沿离墙方向的推距（不推=0）。
  // 墙裙恒定 1.6 深，由基础间隙 2.0 覆盖；肋体更深，逐个核算。
  const ribPush = (wallKey, cx, cz, halfAlong, halfDeep) => {
    const rear = wallKey === 'back';
    if (!rear && wallKey !== 'left') return 0;
    const u = rear ? cx : cz, gap = (rear ? cz - BACK_WALL_Z : cx - FLOOR_X0) - halfDeep;
    // 扶壁基座比墙裙更深。即使通过 2 单位墙裙检查，仍可能和基座相撞。
    let clearance = 2;
    for (const r of rear ? back.relief : left.relief) {
      if (u + halfAlong > r.u0 && u - halfAlong < r.u1) clearance = Math.max(clearance, r.depth + 0.4);
    }
    return Math.max(0, clearance - gap);
  };

  for (const [bandKey, band] of Object.entries(BANDS)) {
    const cfg = recipe.scatter.bands[bandKey];
    if (!cfg || cfg.density <= 0) continue;
    const isEdge = bandKey === 'back' || bandKey === 'left' || bandKey === 'right';
    const nx = Math.max(1, Math.floor((band.x1 - band.x0) / cfg.cell));
    const nz = Math.max(1, Math.floor((band.z1 - band.z0) / cfg.cell));
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        if (plotRng() >= cfg.density) continue;
        const cx = band.x0 + (ix + 0.5) * cfg.cell + (plotRng() - 0.5) * cfg.cell * 0.3;
        const cz = band.z0 + (iz + 0.5) * cfg.cell + (plotRng() - 0.5) * cfg.cell * 0.3;
        // 大剪影池：前景/中景高概率，边缘带也有机会（破"小而碎"的处方手段）
        const bigChance = (bandKey === 'fgLeft' || bandKey === 'fgRight' || bandKey === 'mid') ? 0.65
          : isEdge ? 0.45 : 0;
        const useBig = bigPool.length && plotRng() < bigChance;
        const cellPool = useBig ? bigPool : normalPool.filter(d => {
          const fp = d.footprint || { x: 2, z: 2 };
          return Math.max(fp.x, fp.z) <= cfg.cell * 0.95;
        });
        // 地形分区选品限制：裂缝/斜坡仅 rubble 类装饰；斜坡另限小型件
        const zn0 = terra.zoneAt(cx, cz);
        const pool = (zn0?.type === 'fissure' || zn0?.type === 'slope')
          ? cellPool.filter(d => (d.tags || []).includes('rubble')
              && Math.max(d.footprint?.x ?? 2, d.footprint?.z ?? 2) <= (zn0.type === 'slope' ? 3.5 : 99))
          : cellPool;
        // sizeBias：大件权重上浮（堆积感的大物体优先于小零碎）
        const def = pickWeighted(plotRng, pool, recipe.scatter.tags, { sizeBias: 1 });
        if (!def) continue;
        const fp = def.footprint || { x: 2, z: 2 };
        // 落地件按 scatterScale 放大：红线/keepout/扶壁肋避让全部按放大后口径核算。
        // 墙带深度有限（14）：深度方向半跨 >5.4 的件按带深收 cap（不穿墙、不探进战场）
        let isc = scatterScale;
        if (band.wall === 'back') isc = Math.min(isc, 5.4 / (fp.z / 2));
        else if (band.wall === 'left') isc = Math.min(isc, 5.4 / (fp.x / 2));
        const hx = (fp.x / 2) * isc;
        const hz = (fp.z / 2) * isc;
        let px = cx; let pz = cz;
        if (band.wall === 'back') pz += ribPush('back', px, pz, hx, hz);
        else if (band.wall === 'left') px += ribPush('left', px, pz, hz, hx);
        if (blocked(px, pz, hx, hz)) continue;
        const obj = def.build({ rng: createRng(`${seed}:${recipeId}:p${placements.length}`) });
        // 面向战场中轴（+z 为资产观众侧）；斜坡带 tilt（垂直坡面法线躺贴）
        const ry = Math.atan2(0 - px, -10 - pz);
        const tilt = terra.tiltAt(px, pz) || {};
        // 撒布件限流激活（场景交互）：带 behaviors 的撒布件按预算随机
        // 抽签退出静态合批、登记 notifiable（冲击物理/燃烧才生效）。预算 = 每房 3 件
        // ——合批代价可控，且每间房的「可炸之物」位置随种子漂移（布景不能全是炸药）
        const scatNotif = (def.behaviors?.length ?? 0) > 0
          && scatterNotifBudget > 0 && plotRng() < 0.4;
        if (scatNotif) {
          scatterNotifBudget -= 1;
          track(def, obj, { x: px, y: ty(px, pz), z: pz, ry, scale: isc, ...tilt, root: liveRoot });
          pushNotifiable(def.id, obj, def.behaviors);
        } else {
          track(def, obj, { x: px, y: ty(px, pz), z: pz, ry, scale: isc, ...tilt });
        }
        claim(px, pz, hx, hz);
        collectAuxAnchors();
        // 堆积感：边缘带主物旁补一个小件货堆（桶挨着箱、筐挨着架）；坡/缝不补
        if (isEdge && !terraIsBarren(px, pz) && plotRng() < 0.6) {
          const compPool = normalPool.filter(d => {
            const f = d.footprint || { x: 2, z: 2 };
            return Math.max(f.x, f.z) <= 4.5;
          });
          const comp = pickWeighted(plotRng, compPool, recipe.scatter.tags);
          if (comp) {
            const cfp = comp.footprint || { x: 2, z: 2 };
            let csc = scatterScale;
            if (band.wall === 'back') csc = Math.min(csc, 5.4 / (cfp.z / 2));
            else if (band.wall === 'left') csc = Math.min(csc, 5.4 / (cfp.x / 2));
            const chx = (cfp.x / 2) * csc;
            const chz = (cfp.z / 2) * csc;
            const sgn = plotRng() < 0.5 ? -1 : 1;
            const along = bandKey === 'back' ? [sgn, 0] : [0, sgn]; // 沿墙方向贴靠
            let ox = px + along[0] * (hx + chx + 0.6);
            let oz = pz + along[1] * (hz + chz + 0.6);
            if (band.wall === 'back') oz += ribPush('back', ox, oz, chx, chz);
            else if (band.wall === 'left') ox += ribPush('left', ox, oz, chz, chx);
            if (!blocked(ox, oz, chx, chz, 0.8)) {
              const cobj = comp.build({ rng: createRng(`${seed}:${recipeId}:p${placements.length}`) });
              track(comp, cobj, { x: ox, y: ty(ox, oz), z: oz, ry: Math.atan2(0 - ox, -10 - oz), scale: csc });
              claim(ox, oz, chx, chz, 0.8);
              collectAuxAnchors();
            }
          }
        }
        // 宿主层级：smallWall 顶面可再摆小件（topY 随宿主缩放）
        if (def.place === 'smallWall' && def.topY >= 3 && plotRng() < 0.4) {
          const topPool = normalPool.filter(d => (d.mount === 'smallWallTop' || (Array.isArray(d.mount) && d.mount.includes('smallWallTop'))));
          const top = pickWeighted(plotRng, topPool, recipe.scatter.tags);
          if (top) {
            const tobj = top.build({ rng: createRng(`${seed}:${recipeId}:t${placements.length}`) });
            track(top, tobj, { x: px, y: ty(px, pz) + def.topY * isc, z: pz, ry: plotRng() * Math.PI * 2, hosted: true });
          }
        }
      }
    }
  }

  placeFixtures();

  // ---- 墙根角簇：大件沿墙密堆积，塑造几何起伏 ----
  // 每簇 3~5 件沿墙线性密排（间距 0.4~1.0），首件高概率是程序化木箱货堆——
  // 兜底保证每个激活角都有"立方体级"体量；选品走 container/furniture 中大件池。
  const clusterRng = createRng(`${seed}:${recipeId}:cluster`);
  const clusterWeights = { container: 2.2, furniture: 1.4, generic: 1.2, ...recipe.scatter.tags };
  const clusterPool = [...propRegistry.values()].filter(d => {
    if (d.place !== 'prop' || !d.footprint || isInteractiveFixture(d)) return false;
    const m = Math.max(d.footprint.x, d.footprint.z);
    return m >= 2.5 && m <= 8.5;
  });
  const cratePileDef = {
    id: 'cratePile', place: 'prop', tags: ['container', 'generic'], behaviors: [],
    footprint: { x: 7, z: 6 },
    build({ rng }) {
      const g = new THREE.Group();
      const n = 3 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const s = 2.4 + rng() * 2.2;
        const b = K.box({ color: shade(P.wood, -0.18 + rng() * 0.22), size: [s, s * (0.65 + rng() * 0.5), s * (0.75 + rng() * 0.35)] });
        K.jitter(b, rng, { pos: 0.06, rot: 0.025 });
        K.put(b, (rng() - 0.5) * 3.2, s * 0.36 + (i >= 2 ? s * 0.55 : 0), (rng() - 0.5) * 2.4);
        b.rotation.y = rng() * Math.PI;
        g.add(b);
      }
      const plank = K.box({ color: shade(P.wood, -0.28), size: [6.4, 0.5, 1.7] });
      K.put(plank, 0.6, 3.2, 0.8);
      plank.rotation.z = 0.22;
      plank.rotation.y = 0.4;
      g.add(plank);
      return g;
    },
  };
  // 角簇锚点：背墙两端 + 左墙两端（相机可见侧）；axis=沿墙走向，wall=墙面内缘坐标
  const CLUSTER_SPOTS = [
    { axis: 'x', wall: BACK_WALL_Z, from: -84, to: -56 },
    { axis: 'x', wall: BACK_WALL_Z, from: 124, to: 96 },
    { axis: 'z', wall: FLOOR_X0, from: -72, to: -48 },
    { axis: 'z', wall: FLOOR_X0, from: 86, to: 58 },
  ];
  const spots = CLUSTER_SPOTS.slice(0, recipe.clusters ?? 3);
  for (const spot of spots) {
    const dir = Math.sign(spot.to - spot.from);
    let u = spot.from;
    const target = 3 + Math.floor(clusterRng() * 3);
    for (let n = 0; n < target && (u - spot.to) * dir <= 0; n++) {
      // 首件 75% 用程序化货堆（保证体量），其余从 container 大件池选；
      // 地形限制：斜坡不放（大件躺不进坡面），裂缝仅 rubble
      const kzn = terra.zoneAt(
        spot.axis === 'x' ? u : spot.wall,
        spot.axis === 'x' ? spot.wall : u,
      );
      if (kzn?.type === 'slope') break;
      let def = (n === 0 && clusterRng() < 0.75) ? cratePileDef
        : pickWeighted(clusterRng, clusterPool, clusterWeights, { sizeBias: 1.2 });
      if (kzn?.type === 'fissure') {
        def = pickWeighted(clusterRng, clusterPool.filter(d => (d.tags || []).includes('rubble')), clusterWeights);
      }
      if (!def) def = cratePileDef;
      const fp = def.footprint || { x: 2, z: 2 };
      const along = spot.axis === 'x' ? fp.x : fp.z;   // 沿墙方向跨度
      const deep = spot.axis === 'x' ? fp.z : fp.x;    // 垂直墙方向跨度
      const ksc = Math.min(scatterScale, 6.2 / (deep / 2)); // 贴墙行深度有限，按墙深收 cap
      const khx = (fp.x / 2) * ksc;
      const khz = (fp.z / 2) * ksc;
      const kalong = (along / 2) * ksc;
      const kdeep = (deep / 2) * ksc;
      let cx = spot.axis === 'x' ? u + dir * kalong : spot.wall + kdeep + 0.4;
      let cz = spot.axis === 'x' ? spot.wall + kdeep + 0.4 : u + dir * kalong;
      // 扶壁肋/墙裙避让：背墙簇沿 +z 推、左墙簇沿 +x 推
      if (spot.axis === 'x') cz += ribPush('back', cx, cz, khx, khz);
      else cx += ribPush('left', cx, cz, khz, khx);
      if (blocked(cx, cz, khx, khz, 1.2)) { u += dir * (kalong * 2 + 2); continue; }
      const obj = def.build({ rng: createRng(`${seed}:${recipeId}:k${placements.length}`) });
      track(def, obj, { x: cx, y: ty(cx, cz), z: cz, ry: Math.atan2(0 - cx, -10 - cz), scale: ksc });
      claim(cx, cz, khx, khz, 1.2);
      collectAuxAnchors();
      u += dir * (kalong * 2 + 1.0 + clusterRng() * 1.2);
    }
  }
}
