// 存档快照 → run 的恢复原语（core 层，环境无关）：
//   浏览器读档（shell/runController）与 headless 工具（tools/session/engine）共用同一份，
//   两边的读档语义不会漂移。
//
// 正式档只在层首和终局落盘。已结束的局只回看战绩。调试档还可从房间现场接着跑。
import { advanceFloor, buildRoomTable, ensureEncounter } from './runFlow.js';
import { cloneModifiers } from '../skills/cardModifiers.js';

export function restoreRunFromSave(run, save) {
  // 已经结束的局只供回看战绩。保留旧版通关时的塔高，避免误判成半途收剑。
  const ended = save.gameStage === 'end' && ['victory', 'defeat'].includes(save.result);
  if (ended && Number.isInteger(save.totalFloors) && save.totalFloors > 0) {
    run.totalFloors = Math.min(run.totalFloors, save.totalFloors);
  }
  // 首章旧档只记录了前 18 层。保留已掷出的房型，其余按同一派生流续上。
  run.roomTable = buildRoomTable(run.seed, run.totalFloors);
  if (save.roomTable) {
    for (let i = 1; i < Math.min(save.roomTable.length, run.roomTable.length); i++) {
      if (save.roomTable[i]) run.roomTable[i] = save.roomTable[i];
    }
  }
  run.storyMode = save.storyMode ?? run.storyMode;
  const floor = Math.max(1, Math.min(Number(save.floor) || 1, run.totalFloors));
  if (run.floor === floor) ensureEncounter(run);
  while (run.floor < floor) advanceFloor(run);
  // rng 状态直存直取：回放 advanceFloor 不消耗 run.rng（遭遇用派生种子），
  // 若不恢复状态，读档后的房间派发会偏离活局时间线（旧档无此字段=维持回放语义）
  if (save.rngState != null) run.rng.setState(save.rngState);
  if (save.route) run.route = save.route; // 开局路线（旧档无此字段 → 'body'：旧局全是体修开局）
  else run.route = run.route ?? 'body';
  const p = run.player;
  const sp = save.player;
  p.hp = sp.hp; p.maxHp = sp.maxHp;
  p.mana = sp.mana; p.maxMana = sp.maxMana;
  p.maxActionPoints = sp.maxActionPoints; p.actionPoints = sp.maxActionPoints;
  p.money = sp.money;
  // modifiers 深拷贝：恢复的 run 与存档快照不得共享引用（挂/摘会互相污染）
  p.deck = sp.deck.map(rt => ({ ...rt, modifiers: cloneModifiers(rt.modifiers) }));
  p.abilities = [...sp.abilities];
  p.relics = [...sp.relics];
  p.equippedRelics = [...sp.equippedRelics];
  p.relicSlots = sp.relicSlots;
  p.leino = { ...sp.leino };
  p.trainingCount = sp.trainingCount;
  p.ascensionCount = sp.ascensionCount;
  p.bodyLevel = sp.bodyLevel ?? 0; // 旧档无此字段：隐藏体修等级从 0 起
  p.maxHandSize = sp.maxHandSize ?? 5; // 旧档无此字段：兜底默认
  // 旧档无 baseStats：以当前值为基准兜底；随后 refreshRunModifiers 会把遗物修正重算回去
  p.baseStats = sp.baseStats ? { ...sp.baseStats } : {
    maxHp: p.maxHp, maxMana: p.maxMana, maxActionPoints: p.maxActionPoints,
    attack: p.attack, defense: p.normalDefense, maxHandSize: p.maxHandSize,
  };
  Object.assign(run.remi, save.remi);
  run.pendingCardRemoval = 0;   // 删卡机会不随档留存（读档复活一个没有入口的机会只会变成幽灵计数）
  run.eventFlags = { ...(save.eventFlags ?? {}) }; // 旧档无此字段 → 空旗标
  run.relicUses = { ...save.relicUses };
  run.shop = save.shop ? { ...save.shop, items: save.shop.items.map(it => ({ ...it })) } : null;
  run.shopPending = save.shopPending ? { ...save.shopPending, choices: [...save.shopPending.choices] } : null;
  run.shopAppleBought = !!save.shopAppleBought;
  run.slot = save.slot ? { ...save.slot } : null;
  run.slotPending = save.slotPending ? { ...save.slotPending } : null;
  run.slotUpgradePending = !!save.slotUpgradePending;
  run.slotDevour = save.slotDevour ?? 0;
  run.slotFreeRolls = save.slotFreeRolls ?? 0;
  run.slotApples = save.slotApples ?? 0;
  // 银行机状态与跨战斗恶魔词条（旧档无此字段 → 视为未访问过银行机 / 无词条）
  run.bank = save.bank ? {
    ...save.bank,
    blackCleared: [...(save.bank.blackCleared ?? [])],
    offers: [...(save.bank.offers ?? [])],
    pendingRoll: save.bank.pendingRoll
      ? { ...save.bank.pendingRoll, options: [...(save.bank.pendingRoll.options ?? [])] } : null,
  } : null;
  run.pendingDebuffs = (save.pendingDebuffs ?? []).map(d => ({ ...d }));
  run.pendingManaBonus = save.pendingManaBonus ?? 0;
  // 战绩统计：旧档无此字段 → 保留 createRunState 的零值（runStats.ensureStats 兜底）
  if (save.stats) run.stats = { kills: { ...save.stats.kills }, goldEarned: save.stats.goldEarned ?? 0 };
  // 战斗本身不入档。未结局的普通存档回到本层准备，调试档另支持房间现场。
  if (ended) {
    run.floor = floor;
    run.gameStage = 'end';
    run.result = save.result;
    run.encounter = null;
  } else if (save.debugMode) {
    run.floor = floor;
    run.encounter = save.encounter ? [...save.encounter] : run.encounter;
    if (save.gameStage === 'room' && save.currentRoom) {
      run.gameStage = 'room';
      run.currentRoom = save.currentRoom;
      run.roomData = save.roomData ? JSON.parse(JSON.stringify(save.roomData)) : null;
      // 楼层表是 kind 语义（进房现场由表 + currentRoom 共同表达）；
      // 表不向房内现场对齐（currentRoom ≠ kind，覆写会写坏表）。
    } else {
      run.gameStage = 'prep';
      run.currentRoom = null;
      run.roomData = null;
      run.result = save.result ?? null;
    }
  }
  return run;
}
