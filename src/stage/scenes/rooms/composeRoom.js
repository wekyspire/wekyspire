// 房型配方层 房间组装器：墙/地生成 + L0-L3 红线摆放 + 合批 + 场景契约封装。
// 摆放方法 = CATALOG 地块红线法：功能分区(zoning) → 地块红线(plots) → 沿街立面(facade)
// → 撒印(stamping)，全程 createRng 确定性驱动；战场 keepout（站位 + 战线走廊）是绝对红线。
//
// 返回场景契约（字段见 composeRoom 尾部的 return）；其中 placements 随契约下发，
// 供调试陈列页与售货机模块取摆位。

import * as THREE from 'three';
import {
  K, M, P, shade, createRng, scatter, mergeStatic, setTheme,
} from '../kit/index.js';
import { GpuResourceScope, disposeObject3DResources } from '../../gpuResources.js';
import { propRegistry, getProp } from '../props/index.js';
import { buildKeepout, rectsIntersect } from './roomKeepout.js';
import { poolByPlace, pickWeighted, scatterRoom } from './scatterRoom.js';
import { buildSkydome } from '../skydome.js';
import { buildMoonDust } from '../moonDust.js';
import {
  FLOOR_X0, FLOOR_X1, FLOOR_Z0, FLOOR_Z1, FLOOR_Y, BACK_WALL_Z,
  buildLeftWall, buildBackWall,
} from './walls.js';
import { buildFloor } from './floor.js';
import { frostFloor } from './frost.js';
import { palaceWater } from './palaceWater.js';
import { generateTerrain, buildTerrain } from './terrain.js';
import { lightCampfire } from '../interactive/campfire.js';
import { createLighting } from './lighting.js';
import { planFortress, dressFortress, chooseFortressBay } from './fortressPlan.js';
import { dressBay } from './fortressBay.js';
import { buildFortressStructure } from './fortressStructure.js';
import { buildFortressTraces } from './fortressTraces.js';
import { planPalace, dressPalace } from './palacePlan.js';
import { buildPalaceStructure } from './palaceStructure.js';
import { buildPalaceTraces } from './palaceTraces.js';
import { createChapterInterior } from './chapterInterior.js';
import { dressShelter, buildShelter, shelterMarks } from './winterShelter.js';
import { dressLodge, buildLodge, lodgeMarks } from './palaceLodge.js';
import { getRecipe, mergeRecipeOverride } from './presets.js';
import { createPropPhysics } from '../../fx/phys/propPhysics.js';
import { createCombustion } from '../../fx/phys/combustion.js';

const BAND_Y = { low: 7, mid: 20, high: 34 }; // 墙面装饰高度带（地板相对挂点高）

// ---- 摆位记录（placements）：随契约下发，供调试陈列页与售货机模块取摆位 ----
function measure(obj) {
  const b = new THREE.Box3().setFromObject(obj);
  return { height: b.max.y - b.min.y, centerY: (b.max.y + b.min.y) / 2 };
}

/**
 * 组装一个房间。
 * @param recipeId 配方 id（presets.js）
 * @param seed 房间种子（同种子恒定同布局）
 * @param override 开场阵容、楼层、旅途种子及首领的专属房间配方
 */
export function composeRoom(recipeId, seed, override = null) {
  const base = mergeRecipeOverride(getRecipe(recipeId), override);
  const baseRecipe = dressLodge(dressShelter(base, seed), seed);
  const hall = planFortress(baseRecipe, seed);
  const palace = planPalace(baseRecipe, seed);
  const keepout = buildKeepout(hall ?? palace);
  const recipe = palace ? dressPalace(baseRecipe, palace, keepout) : dressFortress(baseRecipe, hall, keepout);
  const layout = recipe.layout;
  setTheme(recipe.theme);
  const ground = layout ? { hard: [...keepout.hard, ...layout.reserve] } : keepout;
  // 房间有效边界（阶段配方 room.scale 缩小空间：右缘/近缘收入，左/背墙与战斗几何不动）；
  // 近缘半率收缩（相机在近缘外，收太多会露出地板边）
  const rs = recipe.room?.scale ?? 1;
  const RX1 = FLOOR_X0 + (FLOOR_X1 - FLOOR_X0) * rs;
  const RZ1 = FLOOR_Z0 + (FLOOR_Z1 - FLOOR_Z0) * (1 - (1 - rs) * 0.5);
  const placements = []; // {id, place, x, y, z, ry, fx, fz, height, tags, onWall}
  const occupied = [];   // 地板红线（XZ 矩形）
  const staticRoot = new THREE.Group();
  staticRoot.name = `room:${recipeId}`;
  // 地板与撒印独立合批：它们是贴地接收面，castShadow 必须关——
  // 水平薄板对低角度月光自投影 = 全场阴影痤疮（地板只 receive）
  // 可动组件（`live: true` 的构图定点件：老虎机/银行机这类带复杂动画的交互物）——
  // **不进静态合批**（合批后无法逐帧驱动子件），单独一根 root 并登记进 `interactives`
  const liveRoot = new THREE.Group();
  liveRoot.name = 'room:live';
  let campfire = null;
  const interactives = new Map();   // name -> { object, def, placement, kind }
  const notifiables = [];           // 被动响应件（behaviors 声明）：{ name, object, interactions }
  // behaviors[] → interactions 表组装（同名事件后者覆盖前者）；同名碰撞加序号后缀
  // （cast 按名登记，重名异对象会告警）
  const pushNotifiable = (baseName, obj, behaviors) => {
    const interactions = {};
    for (const b of behaviors) Object.assign(interactions, b?.interactions ?? {});
    let name = baseName;
    for (let n = 2; notifiables.some(x => x.name === name); n++) name = `${baseName}#${n}`;
    notifiables.push({ name, object: obj, interactions });
  };
  const floorRoot = new THREE.Group();
  floorRoot.name = 'room:floor';
  const decalRoot = new THREE.Group();
  decalRoot.name = 'room:decals';

  // 摆位记录（placements）：随契约下发（调试陈列页与售货机模块读）。onWall=墙面挂件；hosted=宿主顶摆件
  // （与宿主同 x/z，不参与地板红线）；floating=顶挂（悬空，不涉地板红线）；
  // composition=配方构图定点（压阵大件，允许进战场 keepout，by design）。
  // scale=落地件整体放大系数（相机不动靠体量撑场面；fp 同步缩放，红线语义不变）。
  const track = (def, obj, {
    x, y, z, ry = 0, onWall = false, hosted = false, composition = false, root = staticRoot, scale = 1,
    tiltX = 0, tiltZ = 0, hx, hz, station,
  }) => {
    obj.position.set(x, y, z);
    obj.rotation.y = ry;
    if (tiltX) obj.rotation.x = tiltX; // 斜坡姿态：垂直坡面法线（非水平摆放）
    if (tiltZ) obj.rotation.z = tiltZ;
    if (scale !== 1) obj.scale.setScalar(scale);
    root.add(obj);
    const fp = def.footprint || { x: 1, z: 1 };
    const { height, centerY } = measure(obj);
    placements.push({
      id: def.id, place: def.place, x, y, z, ry,
      fx: hx ?? (fp.x / 2) * scale, fz: hz ?? (fp.z / 2) * scale, height, midY: centerY,
      ...(station ? { station } : {}),
      tags: def.tags || [], lampGain: def.lampGain ?? 1, lampColor: def.lampColor,
      lampBands: def.lampBands ?? null,
      onWall, hosted, floating: def.mount === 'ceiling', composition,
    });
    return height;
  };

  // ---- 地形分区（低谷/高台/裂缝/斜坡，五类规则）----
  // 在 keepout 之后、一切摆放之前生成：分区避让站位区（单位永不踏上地形 = 站位区留空），
  // 摆放器经 terra.heightAt/zoneAt/tiltAt 取放置高度/选品限制/斜坡姿态。
  const terra = generateTerrain(
    createRng(`${seed}:${recipeId}:terrain`),
    recipe,
    ground,
    [...(recipe.fires || []), ...(recipe.guaranteed || [])],
    { x1: RX1, z1: RZ1 },
  );
  const ty = (x, z) => FLOOR_Y + terra.heightAt(x, z); // 放置高度（室内地平为基准）
  const terraIsBarren = (x, z) => { const t = terra.zoneAt(x, z)?.type; return t === 'slope' || t === 'fissure'; };

  // ---- 墙与地（独立 rng 流，子布局稳定）----
  const wallRng = createRng(`${seed}:${recipeId}:wall`);
  const wallTh = recipe.wall?.thickness ?? 12; // 配方可减薄（隔层）——内侧面/战斗几何不动
  const left = buildLeftWall(wallRng, { windows: recipe.wall.windows, brickChance: recipe.wall.brickChance, skinCfg: recipe.wallSkin, wallTh });
  staticRoot.add(left.group);
  const door = layout?.shell.door ?? { x: 30, w: 13, h: 22 };
  const back = buildBackWall(wallRng, { door, slits: recipe.wall.slits, brickChance: recipe.wall.brickChance, skinCfg: recipe.wallSkin, wallTh });
  staticRoot.add(back.group);
  const structure = palace ? buildPalaceStructure(palace, layout)
    : recipe.lodge ? buildLodge(recipe.lodge) : hall && buildFortressStructure(hall, layout);
  if (structure) {
    staticRoot.add(structure.root);
    if (structure.gate) liveRoot.add(structure.gate);
    if (structure.moving) liveRoot.add(structure.moving);
  }
  const bay = hall && chooseFortressBay(hall, back);
  if (bay) {
    hall.bannerX = bay.center;
    dressBay(hall, bay, staticRoot);
  }
  floorRoot.add(K.put(buildFloor(createRng(`${seed}:${recipeId}:floor`), {
    ...recipe.floor,
    avoid: layout ? [...terra.pitRects, ...ground.hard.map(r => ({
      x0: r.x0 - 8, x1: r.x1 + 8, z0: r.z0 - 8, z1: r.z1 + 8,
    }))] : terra.pitRects,
    area: { x0: FLOOR_X0 + 8, z0: FLOOR_Z0 + 6, x1: RX1 - 10, z1: RZ1 - 14 },
  }), 0, FLOOR_Y, 0));
  const pavingPlan = hall ?? palace ?? recipe.shelter ?? recipe.lodge;
  const paving = pavingPlan && createRng(pavingPlan.seed + ':paving');
  if (recipe.shelter) staticRoot.add(buildShelter(recipe.shelter));
  const surface = hall ? frostFloor(hall) : (palace || recipe.lodge) && palaceWater(recipe);
  staticRoot.add(K.put(buildTerrain(terra.grid, paving, surface?.tile), 0, FLOOR_Y, 0)); // 体素柱地形（台/坑/缝/坡，与道具同批）

  // ---- 摆放工具：占用红线 ----
  const claim = (x, z, fx, fz, margin = 1.2) => {
    const r = { x0: x - fx - margin, x1: x + fx + margin, z0: z - fz - margin, z1: z + fz + margin };
    occupied.push(r);
    return r;
  };
  const blocked = (x, z, fx, fz, margin = 1.2) => {
    const r = { x0: x - fx - margin, x1: x + fx + margin, z0: z - fz - margin, z1: z + fz + margin };
    return keepout.hard.some(k => rectsIntersect(r, k)) || occupied.some(o => rectsIntersect(r, o));
  };

  // 墙脚的武器撑、残梁和旗帜垂落处不再叠放货堆。
  if (bay) claim(bay.center, BACK_WALL_Z + 4, bay.half, 4);
  // 先留出机器近景和两处走位。随机摆件、散印不得再盖上来。
  if (recipe.anchors?.camp) claim(-1, -43, 33, 19, 0);
  if (recipe.shelter) claim(0, -62, 43, 16, 0);
  const scatterScale = recipe.scatter.scale ?? 1; // 落地件放大系数（体量撑场面，相机不动）

  const fireAnchorOf = (p) => {
    if (!p.tags.some(t => t === 'lightSource' || t === 'fire')) return null;
    return { x: p.x, y: p.y + (p.onWall ? 1.5 : Math.min(p.height * 0.75, 5)), z: p.z };
  };
  const fireAnchors = [];   // 构图定点火源（最高优先级，必发光）
  const fireExtra = [];   // 撒布/立面收集的火位（cap 富余时依次点亮）
  // 灯锚（`lamp` 标签：机器/招牌/彩灯串这类**自发光但不该冒火**的体）：单独一条通道，
  // lighting 只生成点光池、不生成火焰粒子（见 lighting.js 的 lamp 处方）。
  // 高度口径：落地件取体量上段（光池罩住四周）；**墙挂件取自身包围盒中心 + 向室内推
  // LAMP_WALL_PUSH**——挂件从挂点向下垂（彩灯串/吊灯），落地口径会把光池放到挂点上方；
  // 而灯池还贴墙的话（灯珠离墙 ~1）会在墙上打出爆白的彩色斑，推离墙面才是柔和的彩色氛围光。
  // **落地件也必须推到体外**：老虎机/银行机这类箱体，光池落在 (x,z)=机身中心 = **箱子内部**，
  // 于是"机身里有个大点光源"——按朝向 ry 沿前脸法线推出
  // (半深 + 12)，高度取体量上段；推得太近（~1.6 或 ~6）都会把前脸照爆——
  // 饱和壳色（正红）一旦过曝先丢色相变粉，再被 bloom 抹开，整台机器糊成一团。
  const LAMP_WALL_PUSH = 4.5;
  const LAMP_FRONT_PUSH = 12;
  /** 单个落地件的灯池位（推出机身前方 out 距离、高度 y）。 */
  const frontAnchor = (p, gain, y, push) => {
    const out = p.fz + push;
    return {
      x: p.x + Math.sin(p.ry) * out,
      y,
      z: p.z + Math.cos(p.ry) * out,
      gain, color: p.lampColor,
    };
  };
  /**
   * 灯锚（返回**数组**：一个件可以出多盏）。
   * 默认一件一池；道具若声明 `lampBands: [{ h, gain, push? }]`（h = 体量高度比例）
   * 则按分段出池——**这是"用光塑造体量"的接口**：银行机就靠"低位强池 + 高位弱池"
   * 做出"顶部暗、下方亮"，单盏点光给不了上下差。
   */
  const lampAnchorOf = (p) => {
    if (!p.tags.includes('lamp')) return [];
    const gain = p.lampGain ?? 1;
    if (p.onWall) {
      return [{
        x: p.x + Math.sin(p.ry) * LAMP_WALL_PUSH,
        y: p.midY ?? p.y,
        z: p.z + Math.cos(p.ry) * LAMP_WALL_PUSH,
        gain, color: p.lampColor,
      }];
    }
    if (Array.isArray(p.lampBands) && p.lampBands.length) {
      return p.lampBands.map((b) => frontAnchor(
        p,
        gain * (b.gain ?? 1),
        p.y + Math.min(p.height * (b.h ?? 0.6), 12),
        b.push ?? LAMP_FRONT_PUSH,
      ));
    }
    return [frontAnchor(p, gain, p.y + Math.min(p.height * 0.6, 8.5), LAMP_FRONT_PUSH)];
  };
  const lampAnchors = [];
  // 撒布/角簇/立面三类辅助摆位的锚收集（火位进 fireExtra 候补，灯位直接进 lampAnchors）
  const collectAuxAnchors = () => {
    const p = placements[placements.length - 1];
    const fa = fireAnchorOf(p);
    if (fa) fireExtra.push(fa);
    lampAnchors.push(...lampAnchorOf(p));
  };

  function placeFixtures() {
    // ---- 构图定点火源 + 压阵大件（不走格子，坐标为配方处方）----
    // 火源先查 blocked（keepout + 已占红线）：处方坐标被 breaker/撒布占时沿螺旋环带
    // 就近挪步找空位——火是构图锚点，不能与任何落地件交叠（红线测试两两不交）。
    const FIRE_NUDGES = [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5], [5, 5], [-5, 5], [5, -5], [-5, -5],
      [10, 0], [0, 10], [-10, 0], [0, -10], [10, 5], [-10, -5], [10, -5], [-10, 5]];
    for (const f of recipe.fires || []) {
      const def = getProp(f.id);
      const fsc = layout ? f.scale : scatterScale; // 火源道具同倍放大（2x 道具丛里的小火盆会失衡）
      const fhx = ((def.footprint?.x ?? 2) / 2) * fsc;
      const fhz = ((def.footprint?.z ?? 2) / 2) * fsc;
      const fireOk = (x, z) => !blocked(x, z, fhx, fhz) && !terraIsBarren(x, z);
      const nudge = layout ? [0, 0] : FIRE_NUDGES.find(([dx, dz]) => fireOk(f.x + dx, f.z + dz)) || [0, 0];
      const fx = f.x + nudge[0];
      const fz = f.z + nudge[1];
      const obj = def.build({ rng: createRng(`${seed}:${recipeId}:f:${f.id}`), banked: !!layout });
      // 火源也是构图定点件：带 behaviors 的（火盆受击震颤等）同样排除出静态合批、
      // 登记 notifiables——战斗房的火盆全走这条 fires 路径，漏登记 = notify 无人接
      const fireNotifiable = (def.behaviors?.length ?? 0) > 0;
      track(def, obj, { x: fx, y: ty(fx, fz), z: fz, ry: layout ? f.ry : Math.atan2(0 - fx, -10 - fz), scale: fsc, root: fireNotifiable ? liveRoot : staticRoot });
      claim(fx, fz, fhx, fhz);
      if (fireNotifiable) pushNotifiable(f.name ?? f.id, obj, def.behaviors);
      fireAnchors.push({ x: fx, y: FLOOR_Y + Math.min(measure(obj).height * 0.75, 5), z: fz });
    }
    for (const g of recipe.guaranteed || []) {
      const def = getProp(g.id);
      const rng = createRng(`${seed}:${recipeId}:g:${g.id}`);
      const isHearth = g.kind === 'camp' && g.id === 'brazierFire';
      const obj = def.build(isHearth ? { rng, banked: true, lit: false } : { rng });
      if (isHearth) campfire = lightCampfire(obj);
      const gsc = g.scale ?? 1;
      const live = !!g.live;
      // 带交互行为的道具（def.behaviors——受击震颤等 notify 响应件）不进静态合批，
      // 登记进 notifiables（舞台 cast 'prop:' 前缀 + fx/notify 单向分发；与 live 机器
      // 是两条路：notifiables 不可点、只管被动响应）。随机撒布件的 behaviors 按预算
      // 抽签生效（见撒布段注释），定点件一律生效。
      const notifiable = (def.behaviors?.length ?? 0) > 0;
      track(def, obj, {
        x: g.x, y: FLOOR_Y + (layout ? g.y : 0), z: g.z, ry: g.ry ?? 0, composition: true, scale: gsc,
        ...(layout ? { hx: g.hx, hz: g.hz, onWall: !!g.onWall } : {}),
        root: (live || notifiable) ? liveRoot : staticRoot,
      });
      claim(g.x, g.z, ((def.footprint?.x ?? 2) / 2) * gsc, ((def.footprint?.z ?? 2) / 2) * gsc);
      if (live) {
        // 交互 kind 三级口径：①道具自报（userData.interactive——专用机器件，件本身即机器）；
        // ②**配方指派**（g.kind——通用装饰件被配方拎出来当交互物用，如篝火=营地、训练桩=训练；
        //   装饰件不能全局自报 interactive，否则会被静态合批跳过、在别的房间里凭空消失）；
        // ③兜底 = 道具 id。
        interactives.set(g.name ?? g.id, {
          object: obj, def, kind: obj.userData.interactive ?? g.kind ?? g.id,
          x: g.x, z: g.z, ry: g.ry ?? 0, scale: gsc, parts: obj.userData.parts ?? null,
        });
      }
      if (notifiable) pushNotifiable(g.name ?? g.id, obj, def.behaviors);
      const anchor = fireAnchorOf(placements[placements.length - 1]);
      if (anchor) fireAnchors.push(isHearth ? { ...anchor, color: 0xff9657, campfire } : anchor);
      lampAnchors.push(...lampAnchorOf(placements[placements.length - 1]));
    }
  }

  if (palace) {
    // 高台和轮班桌已随廊柱合批。陈列页仍能查看包围盒，地表撒布也要避让。
    for (const p of [layout.deck, ...layout.station]) {
      const id = p === layout.deck ? palace.structure : p.id;
      placements.push({ id, station: id, place: 'floor', x: p.x, y: FLOOR_Y, z: p.z, ry: p.ry,
        fx: p.hx, fz: p.hz, height: p.height, midY: FLOOR_Y + p.height / 2, tags: [] });
    }
    occupied.push(...layout.reserve);
    placeFixtures();
  } else if (hall) {
    let budget = 3;
    const furnish = (station, pieces) => {
      for (const [i, p] of pieces.entries()) {
        const def = getProp(p.id);
        const obj = def.build({ rng: createRng(hall.seed + ':' + station + ':' + i) });
        const live = def.behaviors?.length && budget > 0;
        track(def, obj, { ...p, y: FLOOR_Y + p.y, station, root: live ? liveRoot : staticRoot });
        if (live) {
          budget--;
          pushNotifiable(p.id, obj, def.behaviors);
        }
        collectAuxAnchors();
      }
    };
    furnish('exhibit', layout.exhibit?.pieces ?? []);
    furnish('watch', layout.station);
    occupied.push(...layout.reserve);
    placeFixtures();
  } else {
    scatterRoom({ recipe, seed, left, back, terra, ty, terraIsBarren, liveRoot, placements,
      claim, blocked, track, collectAuxAnchors, pushNotifiable, placeFixtures });
  }

  // ---- L2 沿街立面：bay 分段 → 开口避让 → wallStructure（允许同 bay 叠加）→ wallDecor（并集层）----
  // 组合规则：bay 只被"开口"硬门约束；墙面结构（柱/凸拱/壁炉/扶壁件）允许互相
  // 重叠摆放（同 bay 主结构 + 叠加结构，二次 roll 排除同 def），扶壁肋只挡装饰不挡结构；
  // 墙面装饰 = 并集层——在除开口/肋体外的所有 bay 独立 roll，与被结构占据的 bay 共存
  // （被凸起遮住的装饰自然浪费，露出的部分强化"挂在上面的组合感"）。
  const facadeRng = createRng(`${seed}:${recipeId}:facade`);
  const structurePool = poolByPlace('wallStructure', recipe.facade.tags);
  const decorPool = poolByPlace('wallDecor', recipe.facade.tags);
  const decorateWall = (wall) => {
    const bayCount = Math.floor((wall.u1 - wall.u0) / wall.bay);
    const openFree = new Array(bayCount).fill(true);  // 开口硬门：结构/装饰都不放
    const ribFree = new Array(bayCount).fill(true);   // 肋门：只挡装饰（结构可叠上肋体）
    const uOf = i => wall.u0 + i * wall.bay;
    const openingBays = wall.openings.map(([a, b]) => [
      Math.floor((a - wall.u0) / wall.bay), Math.ceil((b - wall.u0) / wall.bay),
    ]);
    for (const [a, b] of openingBays) {
      for (let i = Math.max(0, a - 1); i <= Math.min(bayCount - 1, b); i++) openFree[i] = false;
    }
    // 扶壁肋占用区间：肋上及两侧 bay 不挂饰（挂件会悬在肋外或插进肋体），但允许叠结构
    for (const r of wall.reserved || []) {
      const a = Math.floor((r.u0 - wall.u0) / wall.bay);
      const b = Math.ceil((r.u1 - wall.u0) / wall.bay);
      for (let i = Math.max(0, a); i <= Math.min(bayCount - 1, b); i++) ribFree[i] = false;
    }
    const maint = recipe.maintenance ?? 0; // 维护度：墙饰歪挂概率/歪斜幅度（阶段配方驱动）
    const placeAt = (def, u, y, isDecor = false) => {
      const obj = def.build({ rng: createRng(`${seed}:${recipeId}:w:${placements.length}`) });
      const pos = wall.axis === 'x'
        ? { x: u, y, z: wall.face + 0.15 }
        : { x: wall.face + 0.15, y, z: u };
      // 维护差 → 挂饰歪挂：绕贴墙轴小角度旋 + 离墙点松脱（paintingTilted 是"天生歪"，这里是后天歪）
      let ry = wall.ry;
      if (isDecor && maint > 0 && facadeRng() < maint * 0.55) {
        ry += (facadeRng() - 0.5) * 0.5 * maint;
        if (wall.axis === 'x') pos.z += facadeRng() * 0.4 * maint;
        else pos.x += facadeRng() * 0.4 * maint;
      }
      track(def, obj, { ...pos, ry, onWall: true });
      collectAuxAnchors();
    };
    // 结构层：每 bay 独立 roll 主结构；命中后再按 structureOverlapProb roll 叠加结构
    // （排除同 def，bayWidth2 需邻 bay 也开口自由——只约束开口，不互斥其他结构）
    const overlapProb = recipe.facade.structureOverlapProb ?? 0.35;
    const placeStructure = (i, exclude) => {
      const two = openFree[i + 1] || false;
      const candidates = structurePool.filter(d => d !== exclude
        && (d.bayWidth === 1 || (d.bayWidth === 2 && two)));
      const def = pickWeighted(facadeRng, candidates, recipe.facade.tags, { wideBias: 2.0 });
      if (!def) return null;
      const n = Math.min(def.bayWidth, two ? 2 : 1);
      placeAt(def, uOf(i) + (n * wall.bay) / 2, FLOOR_Y);
      return def;
    };
    for (let i = 0; i < bayCount; i++) {
      if (!openFree[i] || facadeRng() >= recipe.facade.structureProb) continue;
      const first = placeStructure(i, null);
      if (first && facadeRng() < overlapProb) placeStructure(i, first);
    }
    // 装饰层（并集）：除开口/肋体外所有 bay 独立 roll，同 bay 上限 2，与结构共存
    for (let i = 0; i < bayCount; i++) {
      if (!openFree[i] || !ribFree[i]) continue;
      let placed = 0;
      for (const band of ['low', 'mid', 'high']) {
        if (placed >= 2) break;
        if (facadeRng() >= recipe.facade.decorProb[band]) continue;
        const candidates = decorPool.filter(d => d.band === band || (Array.isArray(d.band) && d.band.includes(band)));
        const def = pickWeighted(facadeRng, candidates, recipe.facade.tags);
        if (!def) continue;
        placeAt(def, uOf(i) + wall.bay / 2, FLOOR_Y + BAND_Y[band], true);
        placed++;
      }
    }
  };
  decorateWall({
    axis: 'x', face: BACK_WALL_Z, ry: 0, bay: 5.2,
    u0: FLOOR_X0 + 2, u1: RX1 - 6,
    openings: [...(bay ? [[bay.center - bay.half, bay.center + bay.half]] : []),
      [door.x - door.w / 2 - 2, door.x + door.w / 2 + 2],
      ...(back.skin?.holes || []).map(h => [h.u0 - 2, h.u1 + 2])],
    reserved: back.relief,
  });
  decorateWall({
    axis: 'z', face: FLOOR_X0, ry: Math.PI / 2, bay: 5.2,
    u0: -78, u1: 100,
    openings: [...recipe.wall.windows.map(w => [w.z0 - 2, w.z1 + 2]),
      ...(left.skin?.holes || []).map(h => [h.u0 - 2, h.u1 + 2])],
    reserved: left.relief,
  });

  // ---- 维护度·蛛网 pass：高墙顶角/窗楣旁张网（maintenance 驱动，阶段 3 维护变差）----
  // 网走 unlit pale 丝线，暗室里泛微光；避开口（网心撞窗洞/门洞上缘就跳）。
  const maint = recipe.maintenance ?? 0;
  if (maint > 0) {
    const webRng = createRng(`${seed}:${recipeId}:web`);
    const webDef = getProp('cobwebCorner');
    const webWalls = [
      {
        axis: 'x', face: BACK_WALL_Z, ry: 0, u0: FLOOR_X0 + 8, u1: RX1 - 12,
        openings: [...(back.skin?.holes || []).map(h => [h.u0, h.u1, h.y1]),
          ...recipe.wall.slits.map(s => [s.x - 3, s.x + 3, s.y + 7])],
      },
      {
        axis: 'z', face: FLOOR_X0, ry: Math.PI / 2, u0: -72, u1: 94,
        openings: [...recipe.wall.windows.map(w => [w.z0, w.z1, w.top]),
          ...(left.skin?.holes || []).map(h => [h.u0, h.u1, h.y1])],
      },
    ];
    const webCount = Math.round(maint * 10);
    for (let n = 0; n < webCount; n++) {
      const wall = webWalls[n % 2];
      const u = wall.u0 + webRng() * (wall.u1 - wall.u0);
      const y = FLOOR_Y + 52 + webRng() * 14; // 高带：顶角/窗楣高度
      if (wall.openings.some(([a, b, top]) => u > a - 2 && u < b + 2 && y < FLOOR_Y + top + 2)) continue;
      const obj = webDef.build({ rng: createRng(`${seed}:${recipeId}:web${n}`) });
      const pos = wall.axis === 'x'
        ? { x: u, y, z: wall.face + 0.3 }
        : { x: wall.face + 0.3, y, z: u };
      track(webDef, obj, { ...pos, ry: wall.ry + (webRng() - 0.5) * 0.3, onWall: true });
    }
  }

  // ---- 顶挂（不占地块）：吊灯按配方数挂在构图点 ----
  const ceilRng = createRng(`${seed}:${recipeId}:ceil`);
  const ceilPool = [...propRegistry.values()].filter(d => d.mount === 'ceiling');
  const ceilSpots = [[-6, -30], [14, 8]];
  for (let i = 0; i < (recipe.ceiling.chandeliers || 0) && i < ceilSpots.length; i++) {
    const def = pickWeighted(ceilRng, ceilPool, {}) || ceilPool[0];
    if (!def) break;
    const obj = def.build({ rng: createRng(`${seed}:${recipeId}:c${i}`) });
    const [x, z] = ceilSpots[i];
    track(def, obj, { x, y: FLOOR_Y + 64, z, ry: ceilRng() * Math.PI * 2 });
  }

  // ---- L3 撒印：floorDecal 走红线外撒布（避让战场软 keepout 与已占红线）----
  const decalRng = createRng(`${seed}:${recipeId}:decal`);
  const decalPool = poolByPlace('floorDecal', recipe.decals.tags);
  if (decalPool.length && recipe.decals.count > 0) {
    const pts = scatter(decalRng, {
      count: recipe.decals.count,
      area: { x0: FLOOR_X0 + 5, z0: FLOOR_Z0 + 4, x1: RX1 - 8, z1: RZ1 - 10 },
      avoid: [...occupied, ...keepout.soft, ...terra.pitRects],
      spacing: 5,
    });
    for (const p of pts) {
      const def = pickWeighted(decalRng, decalPool, recipe.decals.tags);
      if (!def) break;
      const obj = def.build({ rng: createRng(`${seed}:${recipeId}:d${placements.length}`) });
      track(def, obj, { x: p.x, y: FLOOR_Y + 0.05, z: p.z, ry: p.rot, root: decalRoot });
    }
  }
  if (recipe.compositionDecal) {
    const def = getProp(recipe.compositionDecal.id);
    const obj = def.build({ rng: createRng(`${seed}:${recipeId}:dc`) });
    track(def, obj, {
      x: recipe.compositionDecal.x, y: FLOOR_Y + 0.05, z: recipe.compositionDecal.z, composition: true, root: decalRoot,
    });
  }

  // ---- 地面起伏处方：废墟铺地补丁（战场水平铁律不动——单位脚底锚定/卡牌路径/阴影相机
  // 全建在 FLOOR_Y 平面上；起伏只发生在战区外）----
  // 每补丁 = 3~6 块错位大石板薄叠（破裂铺地），高度抖 0.2~0.9：道具基座微埋进瓦砾是
  // 自然残破感。走 floorRoot 合批（castShadow 关——水平薄板自投影痤疮口径同地板）。
  const reliefRng = createRng(`${seed}:${recipeId}:relief`);
  const reliefPatches = recipe.floor?.patches ?? 0;
  if (reliefPatches > 0) {
    const pts = scatter(reliefRng, {
      count: reliefPatches,
      area: { x0: FLOOR_X0 + 12, z0: FLOOR_Z0 + 12, x1: RX1 - 16, z1: RZ1 - 12 },
      avoid: [...occupied, ...keepout.hard, ...terra.pitRects],
      spacing: 18,
    });
    for (const p of pts) {
      const n = 3 + Math.floor(reliefRng() * 4);
      for (let k = 0; k < n; k++) {
        const w = 6 + reliefRng() * 9;
        const d = 5 + reliefRng() * 7;
        const slab = K.box({ color: shade(P.stone, -0.1 + reliefRng() * 0.16), size: [w, 0.7 + reliefRng() * 0.6, d] });
        K.jitter(slab, reliefRng, { pos: 0.15, rot: 0.02 });
        K.put(slab, p.x + (reliefRng() - 0.5) * 10, FLOOR_Y + 0.25 + reliefRng() * 0.5, p.z + (reliefRng() - 0.5) * 8);
        slab.rotation.y = reliefRng() * Math.PI;
        floorRoot.add(slab);
      }
    }
  }

  // ---- 合批：墙/道具/顶挂走投影批（unlit 族不投影），地板/撒印走接收批 ----
  const merged = mergeStatic(staticRoot);
  merged.traverse(o => {
    if (!o.isMesh) return;
    const fam = o.material?.userData?.kitFamily;
    o.castShadow = fam !== 'unlit';
    o.receiveShadow = true;
  });
  const floorMerged = mergeStatic(floorRoot);
  floorMerged.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
  const decalMerged = mergeStatic(decalRoot);
  decalMerged.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
  const group = new THREE.Group();
  group.name = `roomScene:${recipeId}`;
  group.add(merged, floorMerged, decalMerged, liveRoot);
  // 可动件已被 mergeStatic 搬走。断开原料树，避免房间闭包一直留住合批前的网格。
  staticRoot.clear();
  floorRoot.clear();
  decalRoot.clear();
  const gpu = new GpuResourceScope('room');

  // ---- 布光 / 夜空 / 月光浮尘 ----
  // 灯锚按 gain 降序：颜色轮转表的前几位留给 gain=1 的机器，彩灯串（gain<1）拿后面的彩灯色
  lampAnchors.sort((a, b) => (b.gain ?? 1) - (a.gain ?? 1));
  const lighting = createLighting(recipe.lighting, [...fireAnchors, ...fireExtra], lampAnchors);
  // 房间覆写的布光字段（Boss 主题房：一阶段压暗全场 / 火光独立增益）——
  // 落 mood 乘子而非逐灯改强度（update 每帧按 base 重写，直改会被覆盖）
  if (recipe.dim !== undefined) lighting.mood.dim = recipe.dim;
  if (recipe.fireGain !== undefined) lighting.mood.fireGain = recipe.fireGain;
  group.add(lighting.group);
  const marks = palace ? buildPalaceTraces(palace, layout, terra.heightAt)
    : hall && buildFortressTraces(hall, layout, terra.heightAt);
  if (marks) group.add(marks.mesh);
  if (recipe.shelter) group.add(shelterMarks(recipe, placements));
  if (recipe.lodge) group.add(lodgeMarks(recipe, placements));
  const interior = recipe.towerFloor ? createChapterInterior({
    recipe, lighting, seed, marks, surface, campfire, gate: structure?.gate, parts: structure?.parts,
  }) : null;
  if (interior) {
    group.add(interior.group);
    pushNotifiable('chapterInterior', interior.group, [interior]);
  }
  const skydome = buildSkydome({ moonDir: new THREE.Vector3(-0.55, 0.5, -0.45), flat: true });
  group.add(skydome);
  let moonDust = null;
  // 光路 = 窄高窗 + 皮肤透穿洞（左墙破洞漏月光成柱）：只取上半墙 breach 洞
  // （kind=bite 的贴地咬口出的是贴地乱溅光扇，读作地板白斑）；
  // skin 洞 rect 是 {u0,u1,y0,y1} 口径，统一转成窗的 {sill,top,u0,u1}
  const beamRects = [
    ...left.windowRects.map(w => ({ sill: w.sill, top: w.top, u0: w.z0, u1: w.z1 })),
    ...(left.skin?.holes || []).filter(h => h.kind === 'breach' && h.y1 - h.y0 >= 4)
      .map(h => ({ sill: h.y0, top: h.y1, u0: h.u0, u1: h.u1 })),
  ];
  if (beamRects.length) {
    // 光轴方向从真实月灯派生（position→target；光柱浮尘贴轴循环，见 moonDust.js 头注）
    const beamDir = new THREE.Vector3()
      .subVectors(lighting.moonlight.target.position, lighting.moonlight.position).normalize();
    moonDust = buildMoonDust({
      beams: beamRects.map(w => ({
        origin: new THREE.Vector3(FLOOR_X0 + 0.5, FLOOR_Y + w.top, (w.u0 + w.u1) / 2),  // 窗顶心（光柱起点）
        dir: beamDir,
        height: w.top,                                     // 竖直落差：窗顶 → 地板
        radius: (w.u1 - w.u0) * 0.39,
      })),
    });
    group.add(moonDust.points);
    // 这只 Sprite 换过私有实例几何，不能走共享 Sprite 几何的跳过规则。
    gpu.own(moonDust.points.geometry, 'moonDust');
  }

  // kit 单例只作模板。直接拿单例渲染会通过材质的 dispose 监听器留住各房间
  // 的 RenderObject。每房每族仅实例化一次，保留独立上色或已带特效的材质。
  const localMaterials = new Map();
  function roomMaterial(m) {
    if (!m || M[m.userData?.kitFamily] !== m) return m;
    if (!localMaterials.has(m)) localMaterials.set(m, gpu.own(m.clone(), 'roomKit'));
    return localMaterials.get(m);
  }
  group.traverse(o => {
    if (o.material) o.material = Array.isArray(o.material) ? o.material.map(roomMaterial) : roomMaterial(o.material);
  });

  // ---- 场景契约：update / sampleStandeeTint（色彩参数走布光预设）----
  const scratch = new THREE.Color();
  function update(dt, particles = null, camPos = null, sound = null) {
    campfire?.update(dt);
    lighting.update(dt, particles, camPos);
    interior?.update(dt, particles, sound);
    if (camPos) skydome.updateSkydome(camPos);
    if (moonDust) moonDust.update(dt, lighting.moonlight);
    // 场景交互世界步进（物理刚体 + 燃烧状态机/材质 uniform）
    propPhys.step(dt);
    physT += dt;
    combust.step(dt, physT);
  }

  function sampleStandeeTint(pos, out = scratch) {
    const t = lighting.tint;
    out.setRGB(t.base[0], t.base[1], t.base[2]);
    for (const tor of lighting.torches) {
      const d = Math.hypot(pos.x - tor.x, pos.y - tor.y);
      const f = tor.intensity * Math.max(0, 1 - d / t.radius);
      out.r += t.fireGain[0] * f;
      out.g += t.fireGain[1] * f;
      out.b += t.fireGain[2] * f;
    }
    const dim = THREE.MathUtils.clamp(1 - Math.max(0, 8 - pos.z) * 0.008, 0.72, 1);
    out.multiplyScalar(dim);
    out.r = Math.min(out.r, 1.12);
    out.g = Math.min(out.g, 1.12);
    out.b = Math.min(out.b, 1.12);
    return out;
  }

  // ---- 场景交互世界（冲击物理 + 燃烧）：挂 group.userData 供
  // behaviors（B.physBody/B.combustible）上溯寻址；update 每帧驱动。粒子池由
  // 舞台装配后 bindPool 注入（场景层不知道舞台） ----
  const propPhys = createPropPhysics({ heightAt: (x, z) => terra.heightAt(x, z) }).bind(group);
  const combust = createCombustion();
  group.userData.propPhys = propPhys;
  group.userData.combust = combust;
  let physT = 0;
  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    campfire?.extinguish(true);
    interior?.dispose();
    propPhys.dispose();
    combust.dispose();
    delete group.userData.propPhys;
    delete group.userData.combust;
    disposeObject3DResources(group, { label: 'roomScene', scope: gpu });
    // 点燃等特效可能已把原材质从树上换下，仍由房间兜底回收。
    gpu.dispose();
    localMaterials.clear();
  }

  return {
    group,
    campfire,
    dispose,
    materialForFamily: family => localMaterials.get(M[family]),
    propPhys,       // 物理世界（dispose 用）
    combust,        // 燃烧世界（bindPool/dispose 用）
    placements,
    interactives,   // 可动组件登记（休息房的机器等）：{ object, parts, kind, x/z/ry }
    notifiables,    // 被动响应件（fx/notify 分发目标）：{ name, object, interactions }
    recipe,
    // 特殊色调：配方 grading 随契约下发——exposure=渲染曝光倍率；
    // tint=[r,g,b] 场景调色（composer 路径生效；非 composer 路径渲染层以曝光为准）
    grading: recipe.grading ?? null,
    update,
    sampleStandeeTint,
    interior,
    marks,
    moonlight: lighting.moonlight,
    // 布光句柄（休息房交互层用）：setFocus(target|null) 做 zoomin 追光（压暗外围、打亮机器）
    lighting,
    skydome,
  };
}
