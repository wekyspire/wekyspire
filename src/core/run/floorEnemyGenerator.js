// floorEnemyGenerator：按楼层难度挑选遭遇编成（run 层，确定性）。
// 难度制：
//   1. 每只敌人只有一组**固定数值**（设计卡写多少，玩家就看到多少）；
//      敌人元数据只剩 `{ base, floorMin, floorMax }` + 可选 `elite`：
//      base = 固定难度（该敌的战力档位）、楼层区间 = 允许出没层、
//      elite 挡在普通通配池外只经精英房出场；
//   2. 楼层难度 D(band) 仍是一层的战斗总预算（曲线见下）；Boss 层走独立难度表；
//   3. 模板（主题编成）= 固定结构 + 楼层区间 + **编成难度**（各槽 base 之和）；
//   4. 生成 = 在「本层允许、且编成难度落在 [D−2, D+2] 漂移窗内」的模板里，
//      按「编成难度距 D 越近越常出」加权随机取一，槽位再按敌人 base 就近取材；
//   5. 后处理：静电毛球血量随机 / 音叉群错拍（见文件尾）。
//      （同种多只的错峰一律由 B 变体起始节拍或定义内机制表达。）
// 塔层 → 内容坐标经 towerLayout.bandFloor() 线性映射（band 坐标），
// 本文件内一切「楼层」都指 **band 坐标**。
// 确定性：编成选取全部由 deriveBattleSeed(run.seed, 塔层) 派生 rng 驱动，
// 同 seed 同塔层恒定（回放/测试可复现）。

import { createRng } from '../state/rng.js';
import { allEnemies, getEnemyDefinition } from '../enemies/registry.js';
import { deriveBattleSeed, bandFloor, chapterOf, floorInChapter, kindStaticOf, BAND_START, TOWER_TOTAL_FLOORS } from './towerLayout.js';
// roomOf 定义在 runFlow（kind 表的消费口径）；runFlow ←→ 本文件的 import 环在 ESM 下安全
// （双方都只在函数体内引用对方，无模块顶层求值依赖）。
import { roomOf } from './runFlow.js';

// ---- 楼层难度（调平衡只动这里）----
// 章1 采用**固定战斗序列**口径（ENEMIES_1.md：第 1/2/3/4/5 场战斗 = 2/3/5/7/10，其后恒 10）：
// 序号只数静态编排里的固定战斗层；**事件层掷出的战斗不占序号**，预算走所在层的 band
// 曲线（事件战斗是额外随机性，不推动主线难度）。精英层不占序号，
// 预算走 band 表；挑战支线不占序号（可选支线，见 generateSideBattle）。
// band 等价曲线 [2,3,5,6,7,8,9,10,10,10] 使五场固定战斗（band 1/2/5/5/9）的序列预算
// 与固定序号一致。章 2 表驱动（ENEMIES_2.md 阶梯 10→15），章 3–4 每 2 层 +1；
// Boss 层难度按章取值。D 是一层战斗的总预算，与编成难度对齐（漂移 ±2）。
const CHAPTER3_4_BASE = [13, 17];                  // 章3/章4 起始难度（下标 = 章号 - 2；章1 走曲线、章2 表驱动）
const CHAPTER1_BATTLE_CURVE = [2, 3, 5, 7, 10];   // 第 N 场**固定**战斗（事件层掷出的战斗不计入）
const CHAPTER1_CURVE = [2, 3, 5, 6, 7, 8, 9, 10, 10, 10]; // band 等价曲线（精英层/挑战支线消费）
const CHAPTER2_CURVE = [10, 11, 11, 12, 12, 12, 13, 13, 13, 15]; // 章2 表驱动（ENEMIES_2.md 阶梯；F21=15 是 Boss 前冲刺层）
const BOSS_DIFFICULTY = [8, 11, 14, 18];
// 前 3 场战斗：玩家构筑尚未起步，编成难度硬上限 5（ENEMIES_1.md 特殊难度规则）。
const EARLY_BATTLE_COUNT = 3;
const EARLY_BATTLE_MAX_COST = 5;

// band 坐标 → 章号（0 起）
const bandChapterOf = (band) => BAND_START.findIndex((s, i) =>
  band >= s && (i === BAND_START.length - 1 || band < BAND_START[i + 1]));

/** 楼层难度（自变量 = band 坐标；Boss 位返回 Boss 难度；越界钳到 1..44）。 */
export function floorDifficulty(band) {
  const f = Math.min(Math.max(1, Math.floor(band)), 44);
  if (f % 11 === 0) return BOSS_DIFFICULTY[f / 11 - 1];
  if (f <= 10) return CHAPTER1_CURVE[f - 1];
  if (f <= 21) return CHAPTER2_CURVE[f - 12];
  const ch = bandChapterOf(f);
  return CHAPTER3_4_BASE[ch - 2] + Math.floor((f - BAND_START[ch]) / 2);
}

// 章1 固定战斗序号（只数静态编排的 battle 层；事件层掷出的战斗、精英层都不占序号）。
// 静态表整局不变，历史重放与真实生成自然同源。
function chapter1BattleOrdinal(floor) {
  let n = 0;
  for (let f = 1; f <= floor; f++) {
    if (kindStaticOf(f) === 'battle') n++;
  }
  return n;
}

/** 章1 某场**固定**战斗的预算：曲线外恒 10；前 3 场叠加编成难度硬上限 5。 */
function chapter1BattleOpts(floor) {
  const n = Math.max(1, chapter1BattleOrdinal(floor));
  return {
    difficulty: CHAPTER1_BATTLE_CURVE[Math.min(n, CHAPTER1_BATTLE_CURVE.length) - 1],
    maxCost: n <= EARLY_BATTLE_COUNT ? EARLY_BATTLE_MAX_COST : Infinity,
  };
}

// ---- 战斗模板（主题编成）----
// slots：{ fixed?: defId }——fixed 为钉死位，其余为通配位（从当层可用池就近取材）。
// 模板适用条件：楼层 ∈ [minFloor,maxFloor]，且编成难度落在 [D−2, D+2] 漂移窗内。
// 编成难度：显式 `cost` 优先（章1 主题战 = 设计卡标定的遭遇难度，不等于槽位 base 之和），
// 否则 = 各槽位难度之和（钉死位取该敌 base；通配位取当层池的代表难度——池面 base
// 的众数低值，通配位是变量，模板难度只作锚）。
// 章规则元数据（ENEMIES_1.md）：`once: true` 一局至多出现一次；
// `excl: [...]` 与列出的模板互斥（对方出现过则本模板不再出）。历史由「确定性重放
// 1..floor-1 的普通层模板选择」推得（同 seed 同分布，无新增存档字段）。
// 组合威胁按整队标价。固定槽避免通配池总选最低档，导致庄园连续出现三只龟。
function formation(id, name, cost, minFloor, maxFloor, ids, once = true) {
  return { id, name, cost, minFloor, maxFloor, once, slots: ids.map(fixed => ({ fixed })) };
}

const TEMPLATES = [
  { id: 'tutorial', name: '教学单挑', minFloor: 1, maxFloor: 1, slots: [{ fixed: 'slime' }] },
  { id: 'slimeWar', name: '史莱姆战', minFloor: 2, maxFloor: 4, slots: [{ fixed: 'slime' }, {}] },
  { id: 'duo', name: '双人组', minFloor: 2, maxFloor: 24, slots: [{}, {}] },
  // —— 第一章主题战（ENEMIES_1.md；cost=设计卡标定遭遇难度）——
  { id: 'wraithBurst', name: '怨灵爆发', cost: 6, minFloor: 4, maxFloor: 6, once: true,
    slots: [{ fixed: 'wraithA' }, { fixed: 'wraithB' }] },
  { id: 'slimeNest', name: '黏巢', cost: 3, minFloor: 1, maxFloor: 2, once: true,
    slots: [{ fixed: 'slime' }, { fixed: 'slimeletA' }] },
  { id: 'hazardCargo', name: '危险货运', cost: 4, minFloor: 2, maxFloor: 3, once: true,
    slots: [{ fixed: 'blastPod' }, { fixed: 'slimeletA' }, { fixed: 'slimeletB' }] },
  { id: 'thornPath', name: '荆棘小径', cost: 5, minFloor: 3, maxFloor: 5, once: true,
    slots: [{ fixed: 'hedgehog' }, { fixed: 'thornWeed' }, { fixed: 'slimeletA' }] },
  { id: 'slimeletBurst', name: '小史莱姆爆发', cost: 4, minFloor: 3, maxFloor: 4, once: true,
    slots: [{ fixed: 'slimeletA' }, { fixed: 'slimeletA' }, { fixed: 'slimeletB' }, { fixed: 'slimeletB' }] },
  { id: 'slimeBurst', name: '史莱姆爆发', cost: 6, minFloor: 3, maxFloor: 5, once: true, excl: ['slimeletBurst'],
    slots: [{ fixed: 'slimeletA' }, { fixed: 'slimeletA' }, { fixed: 'slimeletB' }, { fixed: 'slimeletB' }, { fixed: 'slimeB' }] },
  { id: 'mudFlat', name: '沼泽泥地', cost: 6, minFloor: 3, maxFloor: 10, once: true, excl: ['rotEye', 'rotHeart'],
    slots: [{ fixed: 'mossBallC' }, { fixed: 'mossBallB' }, { fixed: 'slime' }] },
  { id: 'pester', name: '难缠麻烦', cost: 6, minFloor: 2, maxFloor: 10, once: true,
    slots: [{ fixed: 'hedgehog' }, { fixed: 'mossBallA' }, { fixed: 'pufferToadA' }] },
  { id: 'toadPool', name: '蛤蟆漩涡', cost: 7, minFloor: 3, maxFloor: 10, once: true, excl: ['greatToadPool'],
    slots: [{ fixed: 'pufferToadA' }, { fixed: 'pufferToadB' }, { fixed: 'pufferToadC' }] },
  { id: 'greatToadPool', name: '大蛤蟆漩涡', cost: 8, minFloor: 4, maxFloor: 10, once: true, excl: ['toadPool'],
    slots: [{ fixed: 'pufferToadA' }, { fixed: 'pufferToadB' }, { fixed: 'pufferToadC' }, { fixed: 'mossBallA' }] },
  { id: 'rotEye', name: '腐败之眼', cost: 9, minFloor: 3, maxFloor: 10, once: true, excl: ['rotHeart', 'mudFlat'],
    slots: [{ fixed: 'mossBallA' }, { fixed: 'mossBallB' }, { fixed: 'rottenRoot' }, { fixed: 'rottenRootB' }] },
  { id: 'rotHeart', name: '腐败之心', cost: 10, minFloor: 3, maxFloor: 10, once: true, excl: ['rotEye', 'mudFlat'],
    slots: [{ fixed: 'rottenRoot' }, { fixed: 'rottenRoot' }, { fixed: 'rottenRootB' }, { fixed: 'rottenTreeHeart' }] },
  // 石缝生物族（E/A/B/C/D 五套互斥；全部 once）
  { id: 'creviceE', name: '石缝生物E', cost: 5, minFloor: 2, maxFloor: 10, once: true,
    excl: ['creviceA', 'creviceB', 'creviceC', 'creviceD'],
    slots: [{ fixed: 'blastPodB' }, { fixed: 'stoneCocoon' }] },
  { id: 'creviceA', name: '石缝生物A', cost: 6, minFloor: 2, maxFloor: 10, once: true,
    excl: ['creviceB', 'creviceC', 'creviceD', 'creviceE'],
    slots: [{ fixed: 'blastPodB' }, { fixed: 'stoneCocoon' }, { fixed: 'mossBallA' }] },
  { id: 'creviceB', name: '石缝生物B', cost: 9, minFloor: 2, maxFloor: 10, once: true,
    excl: ['creviceA', 'creviceC', 'creviceD', 'creviceE'],
    slots: [{ fixed: 'blastPod' }, { fixed: 'stoneCocoon' }, { fixed: 'pufferToadA' }] },
  { id: 'creviceC', name: '石缝生物C', cost: 9, minFloor: 2, maxFloor: 10, once: true,
    excl: ['creviceA', 'creviceB', 'creviceD', 'creviceE'],
    slots: [{ fixed: 'blastPodB' }, { fixed: 'blastPodB' }, { fixed: 'stoneCocoon' }, { fixed: 'pufferToadA' }] },
  { id: 'creviceD', name: '石缝生物D', cost: 10, minFloor: 2, maxFloor: 10, once: true,
    excl: ['creviceA', 'creviceB', 'creviceC', 'creviceE'],
    slots: [{ fixed: 'blastPod' }, { fixed: 'stoneCocoon' }, { fixed: 'rockSnail' }] },
  { id: 'thicket', name: '草丛', cost: 6, minFloor: 2, maxFloor: 10, once: true,
    slots: [{ fixed: 'thornWeed' }, { fixed: 'thornWeed' }, { fixed: 'thornWeedB' }] },
  { id: 'grassA', name: '草地麻烦A', cost: 6, minFloor: 4, maxFloor: 10, once: true, excl: ['grassB'],
    slots: [{ fixed: 'thornWeed' }, { fixed: 'carrionBeetle' }, { fixed: 'carrionBeetle' }] },
  { id: 'grassB', name: '草地麻烦B', cost: 6, minFloor: 4, maxFloor: 10, once: true, excl: ['grassA'],
    slots: [{ fixed: 'thornWeed' }, { fixed: 'thornWeed' }, { fixed: 'carrionBeetle' }] },
  { id: 'grassBigA', name: '草地大麻烦A', cost: 9, minFloor: 4, maxFloor: 10, once: true, excl: ['grassBigB'],
    slots: [{ fixed: 'thornWeed' }, { fixed: 'carrionBeetle' }, { fixed: 'diggerMole' }] },
  { id: 'grassBigB', name: '草地大麻烦B', cost: 10, minFloor: 4, maxFloor: 10, once: true, excl: ['grassBigA'],
    slots: [{ fixed: 'thornWeed' }, { fixed: 'thornWeed' }, { fixed: 'carrionBeetleB' }, { fixed: 'diggerMole' }] },
  { id: 'staticFieldA', name: '静电草地A', cost: 6, minFloor: 4, maxFloor: 10, once: true, excl: ['staticFieldB'],
    slots: [{ fixed: 'staticPuff' }, { fixed: 'staticPuff' }, { fixed: 'staticPuffB' }] },
  { id: 'staticFieldB', name: '静电草地B', cost: 9, minFloor: 4, maxFloor: 10, once: true, excl: ['staticFieldA'],
    slots: [{ fixed: 'staticPuff' }, { fixed: 'staticPuff' }, { fixed: 'staticPuffB' }, { fixed: 'carrionBeetle' }] },
  { id: 'skyLandFeast', name: '空陆大餐', cost: 9, minFloor: 4, maxFloor: 10, once: true, excl: ['bugSwarm'],
    slots: [{ fixed: 'buzzbugA' }, { fixed: 'buzzbugB' }, { fixed: 'buzzbugA' }, { fixed: 'diggerMole' }] },
  { id: 'bugSwarm', name: '全是虫虫', cost: 8, minFloor: 4, maxFloor: 10, once: true, excl: ['skyLandFeast'],
    slots: [{ fixed: 'buzzbugA' }, { fixed: 'buzzbugB' }, { fixed: 'buzzbugA' }, { fixed: 'buzzbugB' }] },
  { id: 'trinity', name: '三位一体', cost: 11, minFloor: 4, maxFloor: 10, once: true,
    slots: [{ fixed: 'diggerMole' }, { fixed: 'rottenTreeHeart' }, { fixed: 'rockSnail' }] },
  // —— 第二章主题战（ENEMIES_2.md；cost = 设计卡标定遭遇难度，全部 once ——
  // 潜伏/暴露/双雄三互斥，操练↔实弹、罪人↔押送↔赎罪分段互斥；蛊惑首槽 oneOf 择一）——
  { id: 'lurk', name: '潜伏', cost: 11, minFloor: 12, maxFloor: 21, once: true, excl: ['powerDuo'],
    slots: [{ fixed: 'corpAssassin' }, { fixed: 'corpAssassinB' }, { fixed: 'spy' }] },
  { id: 'expose', name: '暴露', cost: 11, minFloor: 12, maxFloor: 21, once: true, excl: ['powerDuo'],
    slots: [{ fixed: 'corpGuard' }, { fixed: 'corpGuardB' }, { fixed: 'killer' }] },
  { id: 'powerDuo', name: '双雄', cost: 11, minFloor: 12, maxFloor: 21, once: true, excl: ['lurk', 'expose'],
    slots: [{ fixed: 'spy' }, { fixed: 'killer' }] },
  { id: 'drill', name: '新兵操练', cost: 10, minFloor: 12, maxFloor: 21, once: true, excl: ['liveFire'],
    slots: [{ fixed: 'recruitGunner' }, { fixed: 'recruitGunner' }, { fixed: 'recruitGunnerB' }] },
  { id: 'liveFire', name: '实弹演习', cost: 12, minFloor: 12, maxFloor: 21, once: true, excl: ['drill'],
    slots: [{ fixed: 'recruitGunner' }, { fixed: 'recruitGunner' }, { fixed: 'recruitGunnerB' }, { fixed: 'recruitGunnerC' }] },
  { id: 'huntSquad', name: '猎杀小队', cost: 15, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'spy' }, { fixed: 'spyB' }, { fixed: 'killer' }, { fixed: 'channeler' }] },
  { id: 'butterflySwarm', name: '蝶群', cost: 10, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'nymph' }, { fixed: 'nymphB' }, { fixed: 'nymphC' }, { fixed: 'nymphD' }] },
  { id: 'monsterInvasion', name: '怪物入侵', cost: 12, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'nymph' }, { fixed: 'nymphD' }, { fixed: 'slime' }, { fixed: 'bigSlime' }] },
  { id: 'courtGuard', name: '宫廷守护', cost: 11, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'palaceGuard' }, { fixed: 'soldier' }, { fixed: 'channeler' }] },
  { id: 'darkCollusion', name: '黑暗勾结', cost: 12, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'corpAssassin' }, { fixed: 'corpGuard' }, { fixed: 'palaceGuard' }, { fixed: 'channeler' }] },
  { id: 'apprenticeClass', name: '见习课堂', cost: 11, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'apprentice' }, { fixed: 'apprentice' }, { fixed: 'palaceGuard' }] },
  { id: 'spiritStudy', name: '灵御研习', cost: 12, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'apprentice' }, { fixed: 'apprenticeB' }, { fixed: 'apprenticeC' }] },
  { id: 'sinnerConvoy', name: '罪人', cost: 12, minFloor: 12, maxFloor: 21, once: true, excl: ['escortConvoy'],
    slots: [{ fixed: 'burnBot' }, { fixed: 'burnBot' }, { fixed: 'burnBotC' }, { fixed: 'burnBotB' }] },
  { id: 'escortConvoy', name: '押送', cost: 14, minFloor: 12, maxFloor: 21, once: true, excl: ['sinnerConvoy', 'atonement'],
    slots: [{ fixed: 'burnBot' }, { fixed: 'burnBotC' }, { fixed: 'burnBotC' }, { fixed: 'burnBotB' }, { fixed: 'corpGuard' }] },
  { id: 'atonement', name: '赎罪', cost: 14, minFloor: 12, maxFloor: 21, once: true, excl: ['escortConvoy'],
    slots: [{ fixed: 'burnBot' }, { fixed: 'burnBotB' }, { fixed: 'burnBotC' }, { fixed: 'burnBotC' }, { fixed: 'bugler' }] },
  { id: 'fullCharge', name: '冲锋', cost: 15, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'legionnaire' }, { fixed: 'legionnaireB' }, { fixed: 'bugler' }, { fixed: 'sniper' }] },
  { id: 'motherLair', name: '巨蝶巢穴', cost: 13, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ fixed: 'motherNymph' }, { fixed: 'motherNymph' }, { fixed: 'nymphB' }, { fixed: 'nymphC' }] },
  { id: 'bewitch', name: '蛊惑', cost: 12, minFloor: 12, maxFloor: 21, once: true,
    slots: [{ oneOf: ['corpAssassin', 'corpGuard'] }, { fixed: 'soldier' }, { fixed: 'nymph' }, { fixed: 'motherNymph' }] },
  formation('lightMeter', '路灯抄表', 10, 12, 19, ['lampClerk', 'wireGuard']),
  formation('lastShift', '换班点名', 10, 12, 19, ['lateBugler', 'soldier', 'apprentice']),
  formation('rainDrill', '雨里操练', 11, 12, 21, ['wireGuard', 'recruitGunnerB']),
  formation('tollBooth', '亮灯费', 12, 13, 21, ['corpGuard', 'lampClerk', 'spy']),
  formation('lightningLine', '屋脊检修', 13, 15, 21, ['lateBugler', 'wireGuard', 'apprenticeC']),
  formation('nightCensus', '街口查票', 13, 15, 21, ['lampClerk', 'lateBugler', 'soldier']),
  { id: 'trio', name: '三人众', minFloor: 12, maxFloor: 21, slots: [{}, {}, {}] },
  // 庄园与图书馆。紧挨的考验优先抽不同编成。
  formation('drunkHall', '醉鬼客厅', 12, 23, 30, ['tippler', 'tippler']),
  formation('wineDebt', '赊酒', 13, 23, 27, ['tallySpirit', 'tippler']),
  formation('windTunnel', '回廊穿堂风', 13, 23, 32, ['windRaccoon', 'windRaccoon', 'rockshell']),
  formation('stoneLedger', '石室藏账', 14, 23, 27, ['gargoyle', 'tallySpirit']),
  formation('tipsyWatch', '偷闲的守卫', 14, 23, 30, ['tippler', 'gargoyle', 'windRaccoon']),
  formation('shellLine', '龟甲阵', 15, 23, 32, ['rockshell', 'gargoyle', 'windRaccoon'], false),
  formation('foxCellar', '风狸窃酒', 15, 23, 30, ['windRaccoon', 'tippler', 'tippler']),
  formation('colossus', '双像列阵', 16, 23, 32, ['gargoyle', 'windRaccoon', 'gargoyle'], false),
  formation('nightPatrol', '庭院巡夜', 16, 23, 32, ['rockshell', 'windRaccoon', 'windRaccoon']),
  formation('gardenParty', '荒园夜宴', 16, 24, 30, ['rockshell', 'tippler', 'gargoyle']),
  formation('emptyHall', '空厅回响', 17, 28, 32, ['windRaccoon', 'gargoyle', 'windRaccoon']),
  formation('wellAnswer', '井口有人', 13, 23, 29, ['wellBell', 'echoShade']),
  formation('repairCrew', '补桥', 13, 23, 29, ['bridgeStatue', 'tabletMender']),
  formation('nightCrossing', '石桥夜行', 14, 23, 30, ['bridgeStatue', 'echoShade']),
  formation('wrongEcho', '多响一声', 14, 23, 30, ['wellBell', 'tippler', 'windRaccoon']),
  formation('lostChisel', '失物招领', 15, 24, 32, ['tabletMender', 'windRaccoon', 'gargoyle']),
  formation('crossToll', '过桥钱', 16, 25, 32, ['wellBell', 'bridgeStatue', 'tabletMender']),
  formation('hollowParty', '空椅宴', 16, 26, 32, ['tippler', 'echoShade', 'windRaccoon']),
  formation('sunkenGallery', '沉廊', 17, 28, 32, ['echoShade', 'bridgeStatue', 'wellBell']),
  formation('meridianRoom', '日晷校准', 17, 34, 43, ['meridianEye', 'starReader']),
  formation('lateEdition', '夜报加印', 17, 34, 43, ['nightPress', 'pageBinder']),
  formation('wrongIndex', '错页', 17, 34, 43, ['pageBinder', 'bookWorm', 'tomeWarden']),
  formation('starCatalog', '星图抄本', 18, 36, 43, ['starReader', 'nightPress']),
  formation('doubleFocus', '折光实验', 18, 36, 43, ['meridianEye', 'dustkeeper', 'candleSpirit']),
  formation('planetaryClock', '夜间观测', 18, 36, 43, ['tuningFork', 'starReader', 'pageBinder']),
  formation('archiveVault', '禁书库', 17, 34, 43, ['tomeWarden', 'bookWorm', 'bookWorm']),
  formation('dustRoom', '旧书除尘', 17, 34, 43, ['dustkeeper', 'bookWorm', 'tomeWarden']),
  formation('lostPages', '散页', 16, 34, 43, ['bookWorm', 'bookWorm', 'bookWorm', 'dustkeeper']),
  formation('guardQuad', '典礼方阵', 18, 36, 43, ['wardStatue', 'wardStatue', 'wardStatue', 'wardStatue']),
  formation('forkDuet', '音叉双鸣', 17, 36, 43, ['tuningFork', 'tuningFork']),
  formation('candleSwarm', '烛火群', 17, 36, 43, ['candleSpirit', 'candleSpirit', 'candleSpirit']),
  formation('archiveTitan', '档案巨像', 18, 36, 43, ['archiveColossus']),
  formation('devourLair', '噬书巢穴', 18, 36, 43, ['bookDevourer', 'bookWorm']),
  formation('inkTide', '墨海涨潮', 17, 36, 43, ['inkTideCore', 'bookWorm']),
  formation('mirrorHall', '镜厅', 17, 37, 43, ['oracleOrb', 'galeGolem']),
  formation('scriptorium', '禁阅室', 18, 36, 43, ['censorScribe', 'dustkeeper']),
  formation('ledgerOffice', '账房', 17, 36, 43, ['ledgerImp', 'bookWorm']),
  formation('monitorPost', '监察岗', 18, 36, 43, ['acadMonitor', 'tomeWarden']),
  formation('consecration', '受戒仪仗', 18, 37, 43, ['riteAltar', 'galeGolem', 'shieldBearer']),
  formation('phalanxWall', '方阵阻击', 18, 36, 43, ['repeaterBallista', 'shieldBearer']),
  formation('binderVault', '装订库', 18, 36, 43, ['binderPython', 'tomeWarden']),
  formation('guardPhalanx', '受戒典礼', 18, 37, 43, ['wardStatue', 'wardStatue', 'wardStatue', 'wardStatue', 'shieldBearer']),
  // 精英押队限第二章，第三章庄园主有专属编成。
  { id: 'eliteSolo', name: '精英独战', minFloor: 4, maxFloor: 43, elite: true, slots: [{ elite: true }] },
  { id: 'elitePair', name: '精英押队', minFloor: 12, maxFloor: 21, elite: true, slots: [{ elite: true }, {}] },
  { ...formation('manorBanquet', '庄园主设宴', 15, 23, 32, ['manorLord', 'windRaccoon']), elite: true },
  { ...formation('manorWatch', '门前石卫', 16, 23, 32, ['gargoyle', 'manorLord']), elite: true },
  { ...formation('lastFerry', '末班船', 16, 23, 32, ['ferryKeeper', 'wellBell']), elite: true },
];

// 前三章各抽一位首领。终章按章内楼层固定四场，遭遇预览与实战共用描述符。
const FINAL_TRIALS = {
  8: ['redGeneral', 'jadeGeneral', 'frostGeneral'],
  9: ['weirdRemi'],
  10: ['divineShell'],
  13: ['masterEcho'],
};
const BOSS_POOL_OF_CHAPTER = Object.freeze([
  ['pyro', 'kardas', 'mefm1', 'pangolinKing', 'corruptSource'],
  ['knightCommander', 'candleWarden', 'bishopMarchand', ['oracleYes', 'oracleNo']],
  ['gluttonLord', 'intactDrone', 'greenhouseQueen', 'essenceEater', 'lastSentinel'],
  Object.values(FINAL_TRIALS).flat(),
]);
const BOSS_IDS = new Set(BOSS_POOL_OF_CHAPTER.flat(2));

// 当层可用敌人（通配池 / 精英池）：band 区间命中 + 非 Boss + 精英标志匹配。
// **按 id 排序**：取材池的顺序决定 rng.pick 的落点，排序后
// 生成流与内容文件组织方式彻底解耦（拆分/挪动不改遭遇分布）。
// difficulty 缺失视为不可生成（防御）。
function eligiblePool(band, elite = false) {
  return allEnemies().filter(def =>
    !BOSS_IDS.has(def.id)
    && Boolean(def.difficulty?.elite) === elite
    && eligibleAtFloor(def, band)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function eligibleAtFloor(def, band) {
  const d = def.difficulty;
  return Boolean(d) && band >= d.floorMin && band <= d.floorMax;
}

// 槽位取材池：钉死位 = 该敌人自身；精英槽 = 当层精英池；通配位 = 当层普通池。
// slot.exclude：通配位排除指定敌 id（血牛互斥——双龟/龟+像会把战斗拖成马拉松）。
function slotPool(slot, band) {
  if (slot.fixed) return [getEnemyDefinition(slot.fixed)];
  if (slot.oneOf) return slot.oneOf.map(getEnemyDefinition); // 择一槽（蛊惑"刺客或保安"）
  const pool = eligiblePool(band, slot.elite === true);
  return slot.exclude?.length ? pool.filter(def => !slot.exclude.includes(def.id)) : pool;
}

// 槽位代表难度：钉死位取自身 base；通配位取当层池 base 的「众数低值」
// （池面常见档——通配位是变量，模板难度只作锚，实际由取材时的就近原则贴线）。
function slotBase(slot, band) {
  const pool = slotPool(slot, band);
  if (pool.length === 0) return null;
  if (slot.fixed) return pool[0].difficulty.base;
  // 池面 base 的最小值作代表（通配位倾向取低，与「先凑基础再抬升」的取材直觉一致）
  return Math.min(...pool.map(x => x.difficulty.base));
}

// 模板编成难度：显式 cost 优先（章1 主题战 = 设计卡标定的遭遇难度），否则各槽代表
// 难度之和。任一槽无可用取材 → 模板不可用（返回 null）。
function templateCost(tpl, band) {
  if (tpl.cost != null) {
    return tpl.slots.some(s => slotPool(s, band).length === 0) ? null : tpl.cost;
  }
  let sum = 0;
  for (const slot of tpl.slots) {
    const b = slotBase(slot, band);
    if (b == null) return null;
    sum += b;
  }
  return sum;
}

// 漂移窗：编成难度允许偏离楼层预算 ±2。
const DRIFT = 2;

// 模板可用性（不含难度窗）：band 命中 + 精英标志 + once 未用过 + 互斥组无人用过。
function templateUsable(tpl, band, eliteDay, usedOnce) {
  if (Boolean(tpl.elite) !== eliteDay) return false;
  if (band < tpl.minFloor || band > tpl.maxFloor) return false;
  if (tpl.once && usedOnce.has(tpl.id)) return false;
  if (tpl.excl?.some(id => usedOnce.has(id))) return false;
  return true;
}

// 选模板（纯函数：同 band/rng/usedOnce/opts 恒定同结果——历史重放依赖这一点）。
// 难度窗是硬门槛：编成难度与当层预算差超过 ±DRIFT 的战斗
// **永不生成**——含兜底路径（通用模板常驻各层难度窗内，窗空即数据配错，直接抛错
// 比静默破窗好）。权重随难度差衰减：diff 0/1/2 → 4/2/1。
// opts.difficulty = 显式预算（章1 战斗序列口径）；opts.maxCost = 编成难度硬上限
//（章1 前 3 场 ≤5）——超上限模板连兜底路径也不进池。
function pickTemplateInner(band, eliteDay, rng, usedOnce = new Set(), opts = {}) {
  const D = opts.difficulty ?? floorDifficulty(band);
  const maxCost = opts.maxCost ?? Infinity;
  const costs = new Map(TEMPLATES.map(t => [t, templateCost(t, band)]));
  const usable = TEMPLATES.filter(t => templateUsable(t, band, eliteDay, usedOnce)
    && costs.get(t) != null && costs.get(t) <= maxCost);
  // 优先往低随机（全局规则）：常规池 =
  // [D−DRIFT, D]，只往小随不往大随；池子空了（本局 once 模板耗尽等）才逐级上浮
  // D+1、D+2 **补位**——上浮是兜底不是平级选项。死亡集中在编成难度
  // 越过本层预算的「上漂尖峰」，压制上尾即可，D 本身不动。
  for (const driftUp of [0, 1, 2]) {
    const candidates = usable.filter(t => costs.get(t) - D <= driftUp && D - costs.get(t) <= DRIFT);
    if (candidates.length === 0) continue;
    const weighted = [];
    for (const t of candidates) {
      const weight = Math.max(1, 4 - 2 * Math.abs(costs.get(t) - D));
      for (let i = 0; i < weight; i++) weighted.push(t);
    }
    return rng.pick(weighted);
  }
  throw new Error(`band ${band}（塔层难度 D=${D}）漂移窗内无可用战斗模板`);
}

// 池内 base 就近取材（并列多只随机）：挑战支线与通配槽共用。
function pickNearestByBase(pool, target, rng) {
  const nearest = Math.min(...pool.map(x => Math.abs(x.difficulty.base - target)));
  return rng.pick(pool.filter(x => Math.abs(x.difficulty.base - target) === nearest));
}

/**
 * 生成一层遭遇：返回**可序列化描述符**数组（run.encounter 落此，存档/回放安全）：
 *   { defId, maxHp, attack, difficulty }——maxHp/attack 为该敌固定数值，
 *   difficulty 仅为展示/调试（该敌 base）。合战首领按整队抽取；精英层走精英模板
 * （池空回落普通）；普通层走模板 + 漂移加权。
 * kind 缺省读 kind 表（塔层 → band 坐标，见文件头）；非战斗层显式炸（防误用）。
 */
export function generateEncounter(run, kind = null) {
  const floor = Math.min(Math.max(1, run.floor), TOWER_TOTAL_FLOORS);
  const k = kind ?? roomOf(run, floor);
  if (k !== 'battle' && k !== 'elite' && k !== 'boss') {
    throw new Error(`第 ${floor} 层不是战斗层（kind=${k}），不能生成遭遇`);
  }
  const band = Math.round(bandFloor(floor));   // band 取整消费（模板/池的楼层门是整数带）
  const rng = createRng(deriveBattleSeed(run.seed, floor) ^ 0x5EED);
  if (k === 'boss') {
    const ch = chapterOf(floor);
    if (ch === 3) {
      const ids = FINAL_TRIALS[floorInChapter(floor)];
      return ids.map(id => descriptorOf(id, BOSS_DIFFICULTY[ch] / ids.length));
    }
    const bossId = rng.pick(BOSS_POOL_OF_CHAPTER[ch]);
    if (Array.isArray(bossId)) return bossId.map(id => descriptorOf(id, BOSS_DIFFICULTY[ch] / bossId.length));
    const bossDef = getEnemyDefinition(bossId);
    // 难度仅作展示/调试（取当章 Boss 难度，封顶 def.base 以兼容
    // 候选池里 base 不齐的旧定义；数值恒用授权面板）。
    const d = Math.min(BOSS_DIFFICULTY[ch], bossDef.difficulty.base);
    return [descriptorOf(bossId, d)];
  }

  const eliteDay = k === 'elite' && eligiblePool(band, true).length > 0;
  const isChapter1 = chapterOf(floor) === 0;
  // 章1 **固定战斗**：预算按固定序号；事件层掷出的战斗不占序号，走 band 表；
  // 精英层不占序号，同样走 band 表。
  const fixedBattle = kindStaticOf(floor) === 'battle';
  const mainOpts = isChapter1 && k === 'battle' && fixedBattle ? chapter1BattleOpts(floor) : {};

  // once/互斥历史：确定性重放 1..floor-1 的普通战斗层模板选择（每层独立派生 rng，
  // 与真实生成同分布——重放只做模板选择这一步 rng 消耗，与真实生成的后续槽位
  // 取材互不干扰）。只有普通战斗层消费 once 模板（精英/Boss/房间层不掷）。
  const usedOnce = new Set();
  for (let f = 1; f < floor; f++) {
    if (roomOf(run, f) !== 'battle') continue;
    const fRng = createRng(deriveBattleSeed(run.seed, f) ^ 0x5EED);
    const fOpts = chapterOf(f) === 0 && kindStaticOf(f) === 'battle' ? chapter1BattleOpts(f) : {};
    const tpl = pickTemplateInner(Math.round(bandFloor(f)), false, fRng, usedOnce, fOpts);
    if (tpl.once) usedOnce.add(tpl.id);
  }
  const picked = pickTemplateInner(band, eliteDay, rng, usedOnce, mainOpts);
  return postprocessHp(fillTemplate(picked, band, rng), rng);
}

/**
 * 挑战事件的支线遭遇（三选一中的「精英战/普通战」）。
 * 与正战的差异：**不走 once 模板**——挑战是否开打取决于玩家选择，确定性重放推不到
 * 它，消费 once 模板会让重放与真实历史分叉；直接按 D 就近取材组队。
 * 精英支线不受漂移窗约束（挑战精英本就该强过本层预算）；当层 band 低于本章精英池
 * 下沿时钳到下沿（章1 挑战位 rel5 → band3.25 < 精英 floorMin4）；精英池空（章4
 * 无精英段）回落普通编成。
 */
export function generateSideBattle(run, { elite = false } = {}) {
  const floor = Math.min(Math.max(1, run.floor), TOWER_TOTAL_FLOORS);
  const band = Math.round(bandFloor(floor));   // band 取整消费（同 generateEncounter）
  const rng = createRng(deriveBattleSeed(run.seed, floor) ^ 0x51DE);
  if (elite) {
    const eBand = challengeEliteBand(band);
    const pool = eligiblePool(eBand, true);
    if (pool.length > 0) {
      const D = floorDifficulty(eBand);
      const lead = pickNearestByBase(pool, D + 3, rng);
      const out = [descriptorOf(lead.id, lead.difficulty.base)];
      // 章2+ 偶带押队（精英 + 通配伴飞，伴飞贴剩余预算）
      if (eBand >= 12 && rng.next() < 0.5) {
        const wild = eligiblePool(eBand, false);
        if (wild.length) {
          const wing = pickNearestByBase(wild, Math.max(1, D * 2 - lead.difficulty.base), rng);
          out.push(descriptorOf(wing.id, wing.difficulty.base));
        }
      }
      return postprocessHp(out, rng);
    }
  }
  // 普通支线：2 只（章2+ 偶发 3 只）通配位按 D 均摊就近取材
  const D = floorDifficulty(band);
  const n = band >= 12 ? 2 + (rng.next() < 0.4 ? 1 : 0) : 2;
  const pool = eligiblePool(band, false);
  if (!pool.length) throw new Error(`band ${band} 无可用普通敌人（数据配错）`);
  const out = [];
  for (let i = 0; i < n; i++) {
    const def = pickNearestByBase(pool, D / n, rng);
    out.push(descriptorOf(def.id, def.difficulty.base));
  }
  return postprocessHp(out, rng);
}

// 挑战精英位的 band 钳制：当层精英池空时抬到本章精英池下沿。
function challengeEliteBand(band) {
  if (eligiblePool(band, true).length > 0) return band;
  const lo = BAND_START[bandChapterOf(band)], hi = lo + 10;
  const mins = allEnemies()
    .filter(d => d.difficulty?.elite && d.difficulty.floorMin >= lo && d.difficulty.floorMin <= hi)
    .map(d => d.difficulty.floorMin);
  return mins.length ? Math.min(...mins) : band;
}

// 槽位取材（模板 → 描述符）：钉死位直接用；通配位从池里按 base 就近取材
//（优先贴槽位代表难度）。
function fillTemplate(picked, band, rng) {
  const slots = picked.slots.map((slot) => {
    // 择一槽（蛊惑）：由种子确定性取一（同层重打同配置）
    if (slot.oneOf) {
      const def = rng.pick(slot.oneOf.map(getEnemyDefinition));
      return { defId: def.id, d: def.difficulty.base };
    }
    // 固定槽难度取该敌 base；模板专属变体（如根须B）无难度元数据 → 0（仅展示/调试用）
    if (slot.fixed) return { defId: slot.fixed, d: getEnemyDefinition(slot.fixed).difficulty?.base ?? 0 };
    const def = pickNearestByBase(slotPool(slot, band), slotBase(slot, band), rng);
    return { defId: def.id, d: def.difficulty.base };
  });
  return slots.map(s => descriptorOf(s.defId, s.d));
}

// ---- 编成后处理（正战与支线共用）----
function postprocessHp(out, rng) {
  // 静电毛球：21–38 血随机（ENEMIES_1.md §6.4；描述符落 maxHp，spawnEnemy 按此定血）
  // staticPuffB 固定 17 血——精确 id 匹配不覆盖 B 变体
  for (let i = 0; i < out.length; i++) {
    if (out[i].defId === 'staticPuff') out[i] = { ...out[i], maxHp: rng.int(21, 38) };
  }
  // 刺刺草：17–22 血随机（ENEMIES_1.md；B 变体同档）
  for (let i = 0; i < out.length; i++) {
    if (out[i].defId === 'thornWeed' || out[i].defId === 'thornWeedB') {
      out[i] = { ...out[i], maxHp: rng.int(17, 22) };
    }
  }
  // 章2 血量随机档（ENEMIES_2.md"X-Y 血随机"单位；B 变体同档，burnBotB 的减半血在
  // 定义内固定、不经此表）
  const RANDOM_HP = {
    buzzbugA: [22, 27], buzzbugB: [22, 27],
    corpGuard: [42, 48], corpGuardB: [42, 48],
    recruitGunner: [42, 48], recruitGunnerB: [42, 48], recruitGunnerC: [42, 48],
    channeler: [53, 58],
    apprentice: [38, 45], apprenticeB: [38, 45], apprenticeC: [38, 45],
    legionnaire: [55, 64], legionnaireB: [55, 64],
    nymph: [21, 29],
  };
  for (let i = 0; i < out.length; i++) {
    const r = RANDOM_HP[out[i].defId];
    if (r) out[i] = { ...out[i], maxHp: rng.int(r[0], r[1]) };
  }
  // 音叉群：第二只起 wakeDelay=1（两台大振恒错拍）
  const forks = out.map((s, i) => (s.defId === 'tuningFork' ? i : -1)).filter(i => i >= 0);
  if (forks.length > 1) {
    for (const i of forks.slice(1)) {
      out[i] = descriptorOf('tuningFork', out[i].difficulty, { wakeDelay: 1 });
    }
  }
  return out;
}

/** 描述符 = defId + 固定数值（unit 即用授权面板）。extra 供变体参数。 */
function descriptorOf(defId, difficulty, extra = {}) {
  const def = getEnemyDefinition(defId);
  const unit = def.createUnit();
  return { defId, maxHp: unit.maxHp, attack: unit.attack, difficulty, ...extra };
}

/** 描述符/裸 id → 敌人实例（战斗装配用；裸 id 兼容测试直塞 ['slime'] 的写法）。 */
export function spawnEnemy(entry) {
  if (typeof entry === 'string') return getEnemyDefinition(entry).createUnit();
  const unit = getEnemyDefinition(entry.defId).createUnit();
  unit.maxHp = entry.maxHp ?? unit.maxHp;
  unit.hp = unit.maxHp;
  if (entry.attack != null) unit.attack = entry.attack;
  if (entry.wakeDelay != null) unit.wakeDelay = entry.wakeDelay;
  if (entry.wakeStrength != null) unit.wakeStrength = entry.wakeStrength;
  return unit;
}
