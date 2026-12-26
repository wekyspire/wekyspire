// 休息阶段面板状态投影：run → 可序列化快照（本次 UI 迁移的**唯一数据下行通道**）。
//
// 为什么是 core 纯函数而不是写在 Shell 的 runController 里：
//   ① 红线——Stage 层不得自行拉取 run 状态；快照由编排器推入（MapStage.setPanel），
//      Stage 只消费纯数据；
//   ② 观战中继（tools/broadcast.mjs）经 tools/playSession.mjs 的 freshState 直驱 Core、
//      **不经过 Shell 的 runController**——投影放 Shell 则中继永远拿不到，只能自行
//      重抄一遍推导，产生第二事实源。放 core 则中继可同源复用。
//
// 本文件不含任何表现字段：播放进度等纯演出状态（老虎机 spin 速度/位置）留在 Stage，
// 只有「影响决策与游戏逻辑流程」的东西才进快照。
//
// 增量约定：面板逐个迁移，每迁一个在此加一个分支；未迁移的 stage 返回 null，
// 宿主据此**不装配** Three 面板（对应 Vue 面板仍在渲染）。

import { getEnemyDefinition } from '../enemies/registry.js';
import { getRelicDefinition } from '../relics/registry.js';
import { getSkillDefinition, hasSkill } from '../skills/registry.js';
import { cardViewFromDef } from '../skills/cardView.js';
import { isBossFloor, roomOf } from './runFlow.js';
import { nextBossFloor } from './towerLayout.js';
import { currentQuestion } from './questions.js';
import { PACKS } from './rewards.js';
import {
  LEINO_DIMENSIONS, ASCENSION_PLACEHOLDER,
} from './ascension.js';
import { campOptions, campLocked } from './rooms/camp.js';
import { trainUpgradeModes } from './rooms/training.js';
import { slotView, devourableRelics, devourableCards, slotGiftDue, SLOT_GIFTS } from './rooms/slotMachine.js';
import { canBuy, shopItemTip } from './rooms/shop.js';
import { bankView, pendingDebuffViews } from './rooms/bank.js';
import { gurpasView } from './rooms/gurpas.js';
import { gatedPromotionTargets, previewPromotionTargets } from './promotion.js';
import { usedSlots } from './prep.js';

/**
 * 当前阶段的面板快照；无可呈现面板时返回 null。
 * @param {object} run runState
 * @param {object} extra 舞台侧瞬态（不属于 run 的表现态），见 roomSnapshot
 * @returns {null | {kind: string, ...}}
 */
export function panelSnapshot(run, extra = {}) {
  if (!run) return null;
  switch (run.gameStage) {
    case 'prep': return prepSnapshot(run);
    case 'reward': return rewardSnapshot(run);
    case 'ascension': return ascensionSnapshot(run);
    case 'room': return roomSnapshot(run, extra);
    default: return null;
  }
}

/** 战前准备（塔楼层）：层数/楼层身份/敌人预告/遗物装卸/进入战斗或房间。 */
export function prepSnapshot(run) {
  const p = run.player;
  const nextBoss = nextBossFloor(run.floor);
  const equipped = new Set(p.equippedRelics);
  return {
    kind: 'prep',
    title: '战前准备',
    floor: run.floor,
    totalFloors: run.totalFloors,
    // 楼层身份（towerLayout kind；事件层掷取后的真实 kind）：预告/主按钮据此分岔
    floorKind: roomOf(run, run.floor) ?? null,
    cardRemoval: cardRemovalSnapshot(run),
    toBoss: nextBoss - run.floor,
    atBossFloor: isBossFloor(run.floor),
    // 名字在此解析（注册表反查是 core 纯读），Stage 拿到的直接是可绘文本
    encounter: (run.encounter ?? []).map((e) => {
      const id = e?.defId ?? e;
      return { defId: id, name: getEnemyDefinition(id)?.name ?? id };
    }),
    // 槽位是**权重和**口径（Σcost ≤ relicSlots）：0 槽可白装；非槽位式不进装卸界面
    relicSlots: { used: usedSlots(run), total: p.relicSlots },
    relics: p.relics.map((id) => {
      const def = getRelicDefinition(id);
      const isEquipped = equipped.has(id);
      const usesLeft = def?.uses != null ? (run.relicUses?.[id] ?? 0) : null;
      const cost = def?.nonSlot ? 0 : (def?.cost ?? 1);
      const nonSlot = !!def?.nonSlot;
      return {
        id,
        name: def?.name ?? id,
        icon: def?.icon ?? null,   // 无立绘时的特征字回落（遗物装卸区图标烘焙用）
        rarity: def?.rarity ?? null,
        cost,
        nonSlot,
        equipped: isEquipped,
        // 主动遗物的可用性在此判定（Stage 不判断"能不能用"）
        canUse: !!def?.prepUse && isEquipped && (usesLeft == null || usesLeft > 0),
        usesLeft,
        // 非槽位式恒生效、不可装备；其余按"Σcost 是否放得下"判定
        canEquip: !nonSlot && !isEquipped
          && usedSlots(run) + cost <= p.relicSlots,
      };
    }),
  };
}

/**
 * 战后奖励（房间层·模态面板）：金币入账 + 卡包选择 + 包内三选一。
 * 卡面视图在 core 侧解析（`describe` 的 ctx 传当前 player，应用前口径），
 * 使快照保持纯数据——Stage 只负责烘焙与摆位。
 * 卡包已自动开好（单包时 spawnRewards 直接开包）→ packId 非空、skillChoices 已填。
 */
export function rewardSnapshot(run) {
  const rw = run.rewards;
  if (!rw) return null;
  const packMeta = (id) => {
    const p = PACKS[id] ?? { id, name: id, desc: '' };
    return { id, name: p.name ?? id, desc: p.desc ?? '' };
  };
  return {
    kind: 'reward',
    title: '战后奖励',
    cardRemoval: cardRemovalSnapshot(run),
    money: rw.money ?? 0,
    packs: (rw.packs ?? []).map(packMeta),
    packId: rw.packId ?? null,
    packName: rw.packId ? packMeta(rw.packId).name : null,
    skillChoices: (rw.skillChoices ?? []).map(id => ({
      defId: id,
      view: cardViewFromDef(getSkillDefinition(id), { player: run.player }),
    })),
  };
}

/**
 * 进阶事件（房间层·模态面板）：选一条主维度突破（维度顺序与等级取自 core）。
 * 首次 0→1 的获赠宣告在进阶幕间的结果页（runCutsceneFlows.ascensionResultPage），
 * 面板不再承担。
 */
export function ascensionSnapshot(run) {
  const p = run.player;
  return {
    kind: 'ascension',
    title: '进阶事件',
    dims: LEINO_DIMENSIONS.map(id => ({ id, level: p.leino?.[id] ?? 0 })),
    ascensionCount: p.ascensionCount ?? 0,
    maxAscensions: ASCENSION_PLACEHOLDER.maxAscensions,
    healAmount: ASCENSION_PLACEHOLDER.healAmount,
    manaGain: ASCENSION_PLACEHOLDER.manaGain,
  };
}

/**
 * 奖励房（房间层·模态面板）：训练场 / 营地 / 老虎机 / 事件房。
 *
 * `extra` 是**舞台侧瞬态**（不属于 run）：`{ slot: { lastSpin, spinning } }`。
 * 它由 Shell 的 runController 持有（lastSpin = 揭示横幅；spinning = 转轮指令在播的
 * 队列派生布尔），核心拿不到——
 * 但本函数仍是纯函数（只由入参决定输出，无副作用）。四房共用同一快照外壳：
 * `room` 决定形态，`training` / `camp` / `slot` 各带自己的载荷（事件房走幕间，无快照载荷）。
 */
export function roomSnapshot(run, extra = {}) {
  const room = run.currentRoom;
  const p = run.player;
  // duty = 待答问句种类（questions.js 单一事实源）：场景端义务门（继续键压暗/拦截提示）
  // 的统一判据——机器模块不再各自枚举 pending 字段，新增问句种类自动进门。
  const snap = { kind: 'room', room, money: p.money, relicUses: undefined, duty: currentQuestion(run)?.kind ?? null };

  // 售货机 + 老虎机 + 银行机（商店房 = room === 'shop'，三机同房——塔楼改制后老虎机
  // 不再独立成房）：货架 + 卡包开出的三选一挂起时优先呈现
  if (room === 'shop' && run.shop) {
    snap.shop = {
      floor: run.shop.floor,
      discount: run.shop.discount,
      broken: !!run.shop.broken, // 故事模式：瑞米被打跑 → 货架不完整（附道歉文案）
      items: run.shop.items.map((it, index) => ({
        index, kind: it.kind,
        name: it.name ?? it.label,          // 短名（货架 billboard 的面板名）
        label: it.label, sub: it.sub ?? '',
        effect: it.effect ?? it.sub ?? '',  // 获得演出的"具体作用"行
        relicId: it.relicId ?? null, // 遗物货：供 hover 效果预览
        // 非遗物货的 hover 文本说明（药水/苹果/卡包）：core 侧算好纯文本，Stage 只负责弹
        tip: it.relicId ? null : shopItemTip(run, it),
        price: it.price, sold: !!it.sold, affordable: canBuy(run, index),
      })),
      pending: run.shopPending ? (run.shopPending.kind === 'relic' ? {
        kind: 'relic',
        rarity: run.shopPending.rarity,
        // 遗物包三选一：picker 条目与老虎机吞噬同构（{id,name,rarity}，RelicScrollPicker 直吃）
        relics: (run.shopPending.choices ?? []).map(id => ({
          id,
          name: getRelicDefinition(id)?.name ?? id,
          rarity: getRelicDefinition(id)?.rarity ?? 'C',
        })),
      } : {
        kind: 'pack',
        packId: run.shopPending.packId,
        packName: PACKS[run.shopPending.packId]?.name ?? run.shopPending.packId, // 显示名（不裸露 id）
        cards: (run.shopPending.choices ?? []).map(id => ({
          defId: id,
          view: cardViewFromDef(getSkillDefinition(id), { player: p }),
        })),
      }) : null,
    };
  } else {
    snap.shop = null;
  }
  const upgradeCards = deckUpgradeCards(run);
  snap.cardRemoval = cardRemovalSnapshot(run);

  // 训练部分：'training'（旧单房，兼容保留）与 'campTraining'（营地&训练场合并房）共用
  if (room === 'training' || room === 'campTraining') {
    const choices = run.roomData?.drawChoices ?? null;
    const pending = run.roomData?.pendingUpgrade;   // {mode, remaining}
    const modes = trainUpgradeModes(run);
    snap.training = {
      started: !!run.roomData?.trained,  // 训练已开始（升阶已记；合并房里篝火门看它）
      optionalDone: !!run.roomData?.optionalDone, // 可选段已收束（领过或放弃，不再给抓牌入口）
      pendingUpgrade: !!pending,                    // 抓卡后的尾款升级 → 不给跳过出口
      upgradeMode: typeof pending === 'object' ? pending.mode : null,   // 已选模式（null = 待选模式）
      upgradeRemaining: typeof pending === 'object' ? pending.remaining : 0,
      // 两模式实况（面板按钮门禁与文案同源）：张数够才亮
      upgradeModes: { twoC: modes.twoC.length, oneB: modes.oneB.length },
      choices,                            // 候选 defId 列表；null = 还没掷（可选段未开局/已收束）
      choicesCards: (choices ?? []).map(id => ({
        defId: id,
        view: cardViewFromDef(getSkillDefinition(id), { player: p }),
      })),
      // 选卡界面的候选：模式选定后只列该等阶（twoC→C、oneB→B）；未选模式时给空（先选模式）
      upgradeCards: (typeof pending === 'object' && pending.mode)
        ? upgradeCards.filter(c => getSkillDefinition(c.defId)?.tier === (pending.mode === 'twoC' ? 'C' : 'B') && c.enabled)
        : [],
    };
    if (room === 'training') return snap;
  }

  // 营地部分：'camp'（旧单房，兼容保留）/ 合并房 / 休息事件的 campRest 共用
  // 营地不再能升级卡——不下发 upgradeCards
  if (room === 'camp' || room === 'campTraining' || room === 'campRest') {
    snap.camp = {
      options: campOptions(run),
      used: !!run.roomData?.campUsed,     // 本房营地动作已用过（合并房各自一次）
      locked: campLocked(run),            // 训练未做/尾款未清 → 篝火不可用（先训练后篝火）
    };
    return snap;
  }

  if (room === 'gurpas') {
    const v = gurpasView(run);
    snap.gurpas = {
      ...v,
      pendingPackCards: (v.pendingPack?.choices ?? []).map(id => ({
        defId: id,
        view: cardViewFromDef(getSkillDefinition(id), { player: p }),
      })),
      // 删卡服务候选：整副牌组（删卡不限等阶）
      removeCards: run.player.deck.map(rt => ({
        uniqueID: rt.uniqueID, defId: rt.defId,
        view: cardViewFromDef(getSkillDefinition(rt.defId), { player: p }),
      })),
    };
    return snap;
  }

  if (room === 'shop') {
    // 老虎机 + 银行机（与售货机同房）：状态、利率、超额取款档位与待选词条一并下发；
    // 词条附赠的「升级/焚毁一张」走同一份选卡快照（Stage 只认数据，不拉 run 状态）
    snap.bank = {
      ...bankView(run),
      pendingDebuffs: pendingDebuffViews(run),
      upgradeCards: deckUpgradeCards(run).filter(c => c.enabled),
      // 焚毁候选：整副牌组去掉 S 级（词条口径「不会焚 S 级卡」）
      burnCards: deckUpgradeCards(run).filter(c => getSkillDefinition(c.defId)?.tier !== 'S'),
    };
    const lastSpin = extra.slot?.lastSpin ?? null;
    const view = slotView(run);
    const pending = run.slotPending;
    snap.slot = {
      cost: view.cost,
      money: p.money,
      rolls: view.rolls,
      pulls: view.pulls,
      freeRolls: view.freeRolls,
      canSpin: view.canSpin && !pending,
      majorChance: view.majorChance,
      minorChance: view.minorChance,
      devour: { progress: view.devourProgress, every: view.devourEvery, ready: view.devourReady },
      // 离房安慰奖（拉了 ≥2 次杆且没中奖）：**只下发"欠着"与可选项的文本**，
      // 领不领、什么时候领由流程侧决定（点「继续前进」时才进演出）
      gift: slotGiftDue(run) ? Object.values(SLOT_GIFTS).map(g => ({
        id: g.id, name: g.name, desc: g.desc, effect: g.effect, tint: g.tint,
      })) : null,
      // 转轮在播（布尔）：事实源 = dedicatedSequencer 里还挂着 room:slot-spin 演出指令
      // （panelExtras 的队列类型化查询）；Stage 播转轮不再读快照——编排器直调宿主
      // playSlotSpin，落定回执走 sequencer。消费面只剩「转动中」置灰（面板/拉杆热区）。
      spinning: extra.slot?.spinning || null,
      lastSpin,
      // 待处理产出：原始载荷原样带上，表现文案由 Stage 侧翻译（与战后奖励同一分工）
      pending: pending ? {
        tier: pending.tier, kind: pending.kind,
        money: pending.money ?? null,
        healPct: pending.healPct ?? null,   // 漏投影会让文案回落到裸 kind「heal」
        special: pending.special ?? null,
        relicId: pending.relicId ?? null,
        upgradeCopyId: pending.upgradeCopyId ?? null,
        fullRestore: !!pending.fullRestore,
        upgrade: pending.upgrade ?? null,
        choices: (pending.choices ?? []).map(c => ({
          defId: c.id,
          view: cardViewFromDef(getSkillDefinition(c.id), { player: p }),
        })),
        // 遗物三选一（relicA 大奖）：补全 rarity/desc——全屏选遗物界面（RelicScrollPicker）
        // 与吞噬/遗物包的条目同构（领奖统一 overlay，不走面板按钮墙）
        relicChoices: (pending.relicChoices ?? null)?.map(r => {
          const def = getRelicDefinition(r.id);
          return {
            id: r.id, name: r.name,
            rarity: def?.rarity ?? 'C',
            desc: def?.description ?? '',
          };
        }),
      } : null,
      // 大奖「免费指定升级」挂起时：复用全屏选卡界面（与营地/训练场同一套）
      needsCardPick: !!run.slotUpgradePending,
      upgradeCards: run.slotUpgradePending ? upgradeCards : [],
      // 吞噬（进度满了才给清单）
      devourables: view.devourReady ? {
        relics: devourableRelics(run),
        cards: devourableCards(run),
      } : null,
    };
    return snap;
  }

  // 事件房无面板载荷：Shell 播幕间（cutscene），内容与效果都在 core（core/events + runEffects）
  return snap;
}

/**
 * 「牌组全部卡 + 各自升级目标」：全屏选卡界面用（营地/训练场升级、老虎机大奖的免费指定升级）。
 * 不可升级的 enabled=false（界面置灰不可选）；tipDefId = 升级后的卡 id（hover 预览用它）。
 * 注意：gatedPromotionTargets 返回的是**目标 defId 字符串**，不是定义对象。
 */
/**
 * Boss 奖励的删卡机会（§2.1）：原先只有计数器、没有落地流程；现在与古尔帕斯的删卡服务
 * 共用同一套选卡界面（候选 = 整副牌组，不限等阶）。三个面板（prep/reward/room）共用。
 */
export function cardRemovalSnapshot(run) {
  if (!(run.pendingCardRemoval > 0)) return null;
  const p = run.player;
  return {
    count: run.pendingCardRemoval,
    removeCards: run.player.deck.map(rt => ({
      uniqueID: rt.uniqueID, defId: rt.defId,
      view: cardViewFromDef(getSkillDefinition(rt.defId), { player: p }),
    })),
  };
}

/**
 * 卡组 build 视图条目（「卡组」按钮的全屏画廊）：run 牌组原样平铺，array order 即展示序。
 * 视图 = 应用前口径（cardViewFromDef），战斗内克隆的临时状态（冷却/威力/激活/局内转化）
 * 一律不进——那些属于战斗牌库查看器（bridge 投影 zones.deck），两者是不同语义的视图。
 * promotes = 本卡的升级方向（previewPromotionTargets——**预览口径不过等阶门禁**：
 * 未解锁等阶的目标照示，玩家规划「怎么升级最赚」要看全链；无目标（S/Z/路线外填充卡）
 * = 空数组）。行动侧（训练升级候选）仍走 deckUpgradeCards 的 gatedPromotionTargets。
 */
export function deckViewEntries(run) {
  const p = run.player;
  return p.deck.map(rt => {
    const def = getSkillDefinition(rt.defId);
    const targetIds = def ? previewPromotionTargets(run, def) : [];
    return {
      uniqueID: rt.uniqueID, defId: rt.defId, power: rt.power ?? 0,
      // def 未注册（如大改名前的旧档残留 id）退 null view → 画廊按 defId 占位烘焙，
      // 不拦开界面（与 stagePickerKit 的兜底契约一致）
      view: hasSkill(rt.defId) ? cardViewFromDef(def, { player: p }) : null,
      promotes: {
        name: def?.name ?? rt.defId,
        targets: targetIds.map(id => ({ defId: id, view: cardViewFromDef(getSkillDefinition(id), { player: p }) })),
      },
    };
  });
}

export function deckUpgradeCards(run) {
  const p = run.player;
  return p.deck.map((rt) => {
    const def = getSkillDefinition(rt.defId);
    // 全部分叉目标（过等阶门禁）：升级子面板按它渲染方向选择，hover 按它弹多卡预览；
    // toName/toView/tipDefId 保留第一目标（单分叉口径，向后兼容）
    const targetIds = gatedPromotionTargets(run, def);
    const targetDef = targetIds.length ? getSkillDefinition(targetIds[0]) : null;
    return {
      uniqueID: rt.uniqueID,
      defId: rt.defId,
      view: cardViewFromDef(def, { player: p }),
      enabled: targetIds.length > 0,
      tipDefId: targetIds[0] ?? rt.defId,
      toDefIds: targetIds,
      // 各分叉目标的渲染视图（升级子面板的候选卡面；与 toDefIds 同序）
      toViews: targetIds.map(id => ({ defId: id, view: cardViewFromDef(getSkillDefinition(id), { player: p }) })),
      toName: targetDef?.name ?? null,
      toView: targetDef ? cardViewFromDef(targetDef, { player: p }) : null,
    };
  });
}
