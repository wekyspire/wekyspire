// playSession 引擎：replay 式会话状态机 + 动作解释器（exec）。
//
// 会话 = tmp/playtests/<名>.json { seed, actions: [] }。每次调用把全部动作确定性
// 重放一遍（战斗种子由 run 种子派生、奖励走 run rng，同种子同动作序列必同局），
// 新动作成功后才入档——中途战斗状态无需序列化。
//
// 本模块是**引擎**（无 CLI 副作用），三个消费者共用同一份 exec/render，输出不漂移：
//   tools/headlessPlay.mjs —— 一次性 CLI（一个动作一个进程，agent 用）
//   tools/broadcast.mjs    —— 直播守护进程（内存态常驻 + 只对新动作开流）
//   tmp/*.mjs              —— 试玩辅助脚本
//
// 子模块：format.mjs（中文文本）/ addressing.mjs（编号+卡名寻址）/ render.mjs（状态渲染）/
// files.mjs（会话文件）。动作解释器按阶段拆成 exec* 小函数，exec 只做分发。
import '../../src/core/content/index.js'; // 内容登记（副作用 import，必须在建 run 之前）
import Player, { PLAYER_BASE_HP, PLAYER_BASE_AP } from '../../src/core/state/player.js';
import { createSkillRuntime } from '../../src/core/state/skillRuntime.js';
import { BODY_STARTER_DECK } from '../../src/core/content/bodySkills.js';
import { createRecordingPresenter } from '../../src/core/presenter.js';
import { canUseSkill, makeSkillCtx, effectiveHandCount, chantActivationLegal, handBreakdown } from '../../src/core/skills/helpers.js';
import { getSkillDefinition, allSkills, hasSkill } from '../../src/core/skills/registry.js';
import { getEffectDefinition } from '../../src/core/effects/registry.js';
import { getAbilityDefinition } from '../../src/core/abilities/registry.js';
import { getRelicDefinition, allRelics } from '../../src/core/relics/registry.js';
import { gatedPromotionTargets } from '../../src/core/run/promotion.js';
import { prepUseRelic, equipRelic, unequipRelic, grantRelic } from '../../src/core/run/prep.js';
import {
  startBattle, playerUseSkill, playerEndTurn, playerDumpCards, isBattleFinished, respondInput,
} from '../../src/core/flow/battle.js';
import { swapCostOf } from '../../src/core/state/battleState.js';
import {
  createRun, enterBattle, createRunBattle, finishBattle, completeRewards, completeRoom, isBossFloor,
  enterRoomFromPrep, roomOf,
} from '../../src/core/run/runFlow.js';
import { isRoomKind, roomOfKind } from '../../src/core/run/towerLayout.js';
import { restoreRunFromSave } from '../../src/core/run/saveRestore.js';
import { chooseSkillReward, chooseRewardPack, PACKS } from '../../src/core/run/rewards.js';
import {
  chooseAscension, chooseAscensionAbility,
  ASCENSION_PLACEHOLDER, FIRST_ASCENSION_GRANT,
} from '../../src/core/run/ascension.js';
import { trainUpgrade, trainUpgradeStart, trainDrawChoices, trainDraw, beginTraining } from '../../src/core/run/rooms/training.js';
import { campRest, campRecoverRemi, CAMP_PLACEHOLDER, campLocked } from '../../src/core/run/rooms/camp.js';
import { playEvent, eventView } from '../../src/core/run/rooms/event.js';
import {
  spinSlot, takeSlotPrize, declineSlotPrize, slotUpgrade, devourSlot,
  slotGiftDue, takeSlotGift,
} from '../../src/core/run/rooms/slotMachine.js';
import { buyShopItem, takeShopCard, takeShopRelic } from '../../src/core/run/rooms/shop.js';
import {
  bankDeposit, bankWithdraw, bankOverdraft, chooseDemonDebuff, bankUpgrade, bankBurn,
} from '../../src/core/run/rooms/bank.js';
import {
  ensureGurpasStock, gurpasView, buyGurpas, takeGurpasCard, sellGurpasRelic, removeCardAtGurpas,
} from '../../src/core/run/rooms/gurpas.js';

import { defOf, plain, cardDefLine, slotResultText, slotOutcomeText, eventResultText, intentText } from './format.mjs';
import {
  num, idxOk, isIdxArg, nameMatches, resolveHandStrict, resolveHandArg, pickHandCard,
  resolveChoiceArg, resolveChoiceStrict,
} from './addressing.mjs';

// ---------- 会话状态机（replay 解释器） ----------
/**
 * @param seed 局种子
 * @param opts.makePresenter (S) => presenter —— 缺省 recording（CLI 日志用）；
 *        直播守护进程传「recording + wire 转发」的复合 presenter。
 * @param opts.onBattle (S, battle) => void —— 战斗装配完成、startBattle 之前回调
 *        （直播端在此发 battle:begin 并挂流式 tap）
 */
export function freshState(seed, { makePresenter = null, onBattle = null, route = 'body' } = {}) {
  const run = createRun({ seed, player: new Player({ maxHp: PLAYER_BASE_HP, maxMana: 3, maxActionPoints: PLAYER_BASE_AP }), route });
  // 路线授予已铺好起始牌组与体系能力（2026-09-21 D2）；route=null 的裸开局回退旧体修牌组
  if (!run.player.deck.length) run.player.deck = BODY_STARTER_DECK.map(id => createSkillRuntime(id));
  const S = { run, battle: null, lastOutcome: '', presenter: null, onBattle };
  S.presenter = makePresenter ? makePresenter(S) : createRecordingPresenter();
  return S;
}

/**
 * 从**存档快照**建局（debug 造档 / 面板导出的档通用）：与浏览器读档共用同一份 core 原语
 * （core/run/saveRestore.js），所以 headless 里看到的层数/卡组/遗物/能力/房内现场
 * 与 `?debug=1&save=<名>` 起跑完全一致。
 * @param save snapshotRun 形状的存档对象（tools/saveForge.mjs 产出 / 面板「导出存档」）
 */
export function freshStateFromSave(save, { makePresenter = null, onBattle = null } = {}) {
  const run = createRun({
    seed: save.seed,
    player: new Player({ maxHp: PLAYER_BASE_HP, maxMana: 3, maxActionPoints: PLAYER_BASE_AP }),
    route: null,   // 读档恢复现场（restore 负责 route 字段），不重复结算路线授予
  });
  run.debugMode = save.debugMode ?? false; // 存档自身的调试标记：dev 动作/存档槽语义与浏览器一致
  run.storyMode = save.storyMode ?? false;
  restoreRunFromSave(run, save);
  const S = { run, battle: null, lastOutcome: '', presenter: null, onBattle, saveName: save.name ?? null };
  S.presenter = makePresenter ? makePresenter(S) : createRecordingPresenter();
  return S;
}

/** 战斗动作直达：prep 阶段先自动开战（免 fight；房间层显式报错指路），再幂等装配本场战斗。 */
export function ensureBattle(S) {
  if (S.run.gameStage === 'prep') {
    // 塔楼改制：prep 是楼层统一入口——房间类层没有遭遇，fight/auto 在此指路进房
    if (!S.run.encounter?.length) {
      const kind = roomOf(S.run, S.run.floor) ?? '?';
      throw new Error(`第 ${S.run.floor} 层是房间层（${kind}）——用 next 进房交互；fight/auto 只用于战斗层`);
    }
    enterBattle(S.run);
  }
  if (S.run.gameStage !== 'battle') throw new Error(`当前不在战斗阶段（${stageCn(S.run.gameStage)}）`);
  if (!S.battle) {
    S.presenter.clear(); // 战斗日志按场清零
    S.battle = createRunBattle(S.run, { presenter: S.presenter });
    S.onBattle?.(S, S.battle);
    startBattle(S.battle);
    if (isBattleFinished(S.battle)) settleBattle(S);
  }
  return S.battle;
}

// 战斗结算日志（presenter 调用 → 中文行；取尾部 N 条）
export function battleLogText(S, tail = 10) {
  const lines = [];
  // presenter 的 effect 载荷里 stacks 是「变化后的总层数」而非增量——逐条重放算出增量，
  // 否则减层（虚弱 2→1）会打印成「获得虚弱1」，读着像新增负面（试玩实报）。
  const lastStacks = new Map();
  for (const { method, args } of S.presenter?.calls ?? []) {
    const p = args?.[0] ?? {};
    switch (method) {
      case 'damage': {
        if ((p.dealt ?? 0) <= 0 && (p.shieldAbsorbed ?? 0) <= 0 && (p.defenseBlocked ?? 0) <= 0) break;
        const src = p.source?.name ?? (p.pierce ? '持续伤害' : '环境'); // 燃烧/中毒等无来源穿透伤
        const via = p.skillDefId ? `[${getSkillDefinition(p.skillDefId)?.name ?? p.skillDefId}]` : '';
        // PRE 侧净减伤（甲壳减半/伤残/虚弱等不吃盾不占防，0929 三路试玩都在此对不上账：
        // 预演所见即所得、落地也真减，但日志行不归因——「15 怎么变 8」成了悬案）
        const preCut = (p.gross ?? (p.dealt ?? 0) + (p.shieldAbsorbed ?? 0) + (p.defenseBlocked ?? 0))
          - (p.dealt ?? 0) - (p.shieldAbsorbed ?? 0) - (p.defenseBlocked ?? 0);
        lines.push(`${src}${via} → ${p.target?.name}: ${p.dealt}伤`
          + `${preCut > 0 ? `（减${preCut}·甲壳/伤残/虚弱类）` : ''}`
          + `${p.pierce ? '（穿透）' : ''}${p.shieldAbsorbed ? `（盾挡${p.shieldAbsorbed}）` : ''}`
          + `${p.defenseBlocked ? `（防挡${p.defenseBlocked}）` : ''}`);
        break;
      }
      case 'heal': if ((p.healed ?? 0) > 0) lines.push(`${p.target?.name} 恢复 ${p.healed}`); break;
      case 'shield': if ((p.gained ?? 0) > 0) lines.push(`${p.target?.name} 护盾+${p.gained}`); break;
      case 'effect': {
        const name = getEffectDefinition(p.effectId)?.name ?? p.effectId;
        const key = `${p.target?.uniqueID}:${p.effectId}`;
        const prev = lastStacks.get(key) ?? 0;
        const now = p.stacks ?? 0;
        lastStacks.set(key, now);
        const d = now - prev;
        if (d > 0) lines.push(`${p.target?.name} 获得${name}${d}（现${now}层）`);
        else if (now === 0) lines.push(`${p.target?.name} ${name}消散`);
        else if (d < 0) lines.push(`${p.target?.name} ${name}-${-d}（剩${now}层）`);
        break;
      }
      case 'unitDeath': lines.push(`${p.unit?.name} 被击败！`); break;
      case 'unitSpawned': lines.push(`${p.unit?.name} 现身！`); break;
      case 'cardTransformed':
        lines.push(`⚡卡牌变化: ${getSkillDefinition(p.fromDefId)?.name ?? p.fromDefId} → ${getSkillDefinition(p.toDefId)?.name ?? p.toDefId}`);
        break;
      case 'cardDiscarded': lines.push(`弃 ${p.card ? defOf(p.card).name : '?'}`); break;
      case 'cardBurnt': lines.push(`焚毁 ${p.card ? defOf(p.card).name : '?'}`); break;
      case 'cardAdded':
        lines.push(`洗入 ${p.card ? defOf(p.card).name : '?'}（${p.toZone === 'hand' ? '入手' : '入库'}）`);
        break;
      case 'cardMoved':
        lines.push(`${p.card ? defOf(p.card).name : '?'} → ${{ hand: '手牌', deck: '牌库', burnt: '焚毁区', pending: '结算区' }[p.toZone] ?? p.toZone}`);
        break;
      default: break; // 抽牌/展示/资源等由手牌与资源条直接可见，降噪省略
    }
  }
  return lines.slice(-tail);
}

export function settleBattle(S) {
  const verdict = S.battle.ctx.kernel.verdict;
  // 终局复盘快照（report-r1-A 缺陷#9）：死时手牌 + 敌人剩余。必须在 S.battle 置空前取。
  {
    const bs = S.battle.battleState;
    S.lastBattleTail = {
      hand: bs.zones.hand.map((c) => defOf(c).name),
      enemies: bs.enemies.map((e) => ({
        name: e.name, hp: Math.max(0, e.hp), maxHp: e.maxHp, dead: e.isDead(),
      })),
    };
  }
  finishBattle(S.run, verdict, S.battle);
  S.battle = null;
  if (verdict === 'victory') {
    S.lastOutcome = isBossFloor(S.run.floor)
      ? '⚔ Boss 击破！HP 回满，进入奖励'
      : `⚔ 战斗胜利！HP ${S.run.player.hp}/${S.run.player.maxHp}，进入奖励`;
  } else {
    S.lastOutcome = '💀 战斗失败……';
  }
}

export const stageCn = (s) => ({
  prep: '战前准备', battle: '战斗', reward: '战后奖励', room: '奖励房',
  ascension: '进阶事件', end: '终局',
}[s] ?? s);

// 升级门禁预检（gatedPromotionTargets 同源）：给出可读的拒绝理由
function upgradeGateError(run, card) {
  const targets = gatedPromotionTargets(run, defOf(card));
  if (targets.length) return null;
  return defOf(card).promotesTo
    ? `「${defOf(card).name}」的晋升目标等阶未解锁（卡包等级门禁），暂不可升级`
    : `「${defOf(card).name}」已是链尾，无可升级目标`;
}

// 老虎机产出候选定位：编号 → 候选 id；名字 → 候选 id（唯一时）；已是 id 则原样返回
function resolveSlotClaimArg(pending, raw) {
  if (raw == null) return null;
  const list = pending.choices?.length ? pending.choices
    : pending.relicChoices?.length ? pending.relicChoices : null;
  if (!list) return raw;
  if (isIdxArg(raw)) return list[idxOk(num(raw), list.length, '产出候选')].id;
  const byId = list.find(e => e.id === raw);
  if (byId) return byId.id;
  return resolveChoiceArg(list, raw, undefined, '产出候选', e => e.name).id;
}

// ---------- 动作解释器 ----------
// 批处理护栏：一行混入多条动作时，早先只执行第一条、其余 token 被当成参数解析或静默吞掉
// （试玩实报：「play 斩 1 play 斩 1」→ 目标 token 是 'play' → 敌人编号越界：NaN；
// 「take 2 精准一击 next」→ next 被静默吞掉，玩家以为已经前进）。显式拒绝并点名。
// 注意 act 的子命令词表与顶层动作重叠（act take / act play / act remove 皆合法），
// 对 act 只拦第二个 act；note/dev 与无参查询命令不扫。
const ACTION_WORDS = new Set([
  'fight', 'play', 'swap', 'dump', 'end', 'in', 'auto', 'why',
  'pack', 'take', 'skip', 'act', 'remove',
  'dim', 'ability', 'preview', 'relic', 'next',
  'state', 'deck', 'terms', 'help',
]);

export function exec(S, raw) {
  const r = execInner(S, raw);
  trackIntentDelta(S);
  return r;
}

// ---- 意图活体对账（2026-10-28：R12 手操实录死因——喂暴怒后「9×3（共27）」实际打成
// 9×4/×5，真 UI 意图动态更新而 headless 文本快照骗人）----
// 每次 exec 后对账存活敌人的意图文本：**同一回合内**（turn 未推进）意图被出牌改写
// （喂暴怒/叠力量/晕眩打断/机制触发）时记进 S.intentDelta，render 显式报警「旧→新」。
// 跨回合的意图轮换是正常刷新，不报。按 uniqueID 对账（同名敌人死亡/复活不误报）。
function trackIntentDelta(S) {
  const bs = S.battle?.battleState;
  if (!bs) { S._intentSnap = null; S.intentDelta = null; return; }
  const now = new Map();
  for (const e of bs.enemies) if (!e.isDead()) now.set(e.uniqueID, { name: e.name, text: intentText(e) });
  const prev = S._intentSnap;
  S._intentSnap = { turn: bs.turn.count, map: now };
  if (!prev || prev.turn !== bs.turn.count) { S.intentDelta = null; return; }   // 新回合：正常轮换
  const lines = [];
  for (const [uid, cur] of now) {
    const old = prev.map.get(uid);
    if (old && old.text !== cur.text) lines.push(`${cur.name}: ${old.text} → ${cur.text}`);
  }
  S.intentDelta = lines.length ? lines : null;
}

function execInner(S, raw) {
  const t = raw.trim().split(/\s+/);
  const cmd = t[0];
  if (!['note', 'dev', 'state', 'deck', 'terms', 'help'].includes(cmd)) {
    const words = cmd === 'act' ? new Set(['act']) : ACTION_WORDS;
    const extra = t.slice(1).find(x => words.has(x));
    if (extra) {
      throw new Error(`一次只执行一个动作——这一行混进了第二个动作「${extra}」，请分次发送（本条整体未执行）`);
    }
  }
  switch (cmd) {
    case 'note': S.lastOutcome = `记事: ${t.slice(1).join(' ')}`; return;
    case 'state': case 'deck': case 'terms': case 'help': S.lastOutcome = ''; return;
    case 'fight': case 'play': case 'swap': case 'dump': case 'end': case 'in': case 'auto': case 'why':
      return execBattle(S, cmd, t);
    case 'pack': case 'take': case 'skip': return execReward(S, cmd, t);
    case 'act': return execRoom(S, t);
    case 'remove': return execRemove(S, t);
    case 'dim': case 'ability': return execAscension(S, cmd, t);
    case 'preview': return execPreview(S, t);
    case 'dev': return execDev(S, t);
    case 'relic': return execRelic(S, t);
    case 'next': return execNext(S);
    default: throw new Error(`未知动作：${cmd}（help 查看动作表）`);
  }
}

// ---- Boss 奖励删卡（pendingCardRemoval 的 headless 出口；Shell 侧 = runMachines.bossRemoveCard）----
function execRemove(S, t) {
  const run = S.run;
  if (!(run.pendingCardRemoval > 0)) throw new Error('当前没有可用的删卡机会（Boss 奖励 / 跳过进阶反哺）');
  if (run.gameStage === 'battle') throw new Error('战斗中不能删卡');
  const card = run.player.deck[resolveHandStrict(run.player.deck, t[1], t[2], '构筑卡')];
  const name = removeCardAtGurpas(run, card.uniqueID);
  run.pendingCardRemoval -= 1;
  S.lastOutcome = `删卡：「${name}」已从牌库彻底抹掉（剩余删卡机会 ${run.pendingCardRemoval}）`;
}

// ---- 战斗动作 ----
// 打不出的原因逐项排查（why 指令与 play 失败报错共用同一实现，两处不得漂移）——
// 第 7 轮 P0 试玩：萌新拿到「无法打出（费用/条件不满足）」完全不知道是哪一项失败，
// 而冷却类失败本来就有具体文案；条件类失败（完美/顽固/咏唱压力）必须同样点名。
function unusableReasons(S, rt) {
  const bs = S.battle.battleState;
  const hand = bs.zones.hand;
  const def = defOf(rt);
  const pl = S.run.player;
  const freeToggle = def.cardMode === 'chant' && rt.isActivated;
  const manaCost = def.cost?.mana ?? 0;
  const apCost = def.cost?.actionPoint ?? 0;
  const reasons = [];
  if (rt.remainingUses <= 0) reasons.push('充能耗尽（冷却中）');
  if (def.cardMode === 'chant' && rt.isActivated && def.keywords?.includes('anchored')) reasons.push('锁定：不可主动解除');
  if (def.cardMode === 'chant' && !rt.isActivated && !chantActivationLegal(S.battle.ctx, rt, def)) {
    reasons.push(`激活后手牌压力超限（加权会变成 >${pl.maxHandSize}）`);
  }
  if (def.canUse && !def.canUse(makeSkillCtx(S.battle.ctx, rt))) {
    let whyCustom = '卡面自定义条件不满足（卡面「不可用」条件）';
    if (def.canUse.isPerfectCondition) {
      // 完美条件：点名左侧第一张不可打出的压位卡（否则玩家只能从手牌顺序反推）
      const selfI = hand.findIndex(c => c.uniqueID === rt.uniqueID);
      const blockerI = hand.slice(0, selfI).findIndex(c => !canUseSkill(S.battle.ctx, c));
      if (blockerI >= 0) whyCustom = `完美条件不满足：左侧第 ${blockerI + 1} 张〈${defOf(hand[blockerI]).name}〉不可打出`;
    }
    reasons.push(whyCustom);
  }
  if (!freeToggle && manaCost !== 'X' && pl.mana < manaCost) reasons.push(`魏启不足（需 ${manaCost}，有 ${pl.mana}）`);
  if (!freeToggle && apCost !== 'X' && pl.actionPoints < apCost) reasons.push(`AP 不足（需 ${apCost}，有 ${pl.actionPoints}）`);
  if (def.targetMode === 'enemy' && !bs.enemies.some(e => !e.isDead())) reasons.push('需要敌方目标，但场上无存活敌人');
  return reasons;
}

function execBattle(S, cmd, t) {
  const run = S.run;
  const stage = run.gameStage;
  const [, a, b] = t;
  switch (cmd) {
    case 'why': { // 只读：逐项定位「这张牌为什么打不出」（第 3 轮试玩：只能逐张试，失败一次浪费一个动作）
      if (stage !== 'battle' || !S.battle) throw new Error('why 仅在战斗内可用（看手牌为什么打不出）');
      const bs = S.battle.battleState;
      const hand = bs.zones.hand;
      if (!hand.length) throw new Error('手牌为空');
      const rt = hand[resolveHandArg(hand, a, isIdxArg(a) ? b : undefined)];
      const def = defOf(rt);
      const pl = run.player;
      const freeToggle = def.cardMode === 'chant' && rt.isActivated;
      const manaCost = def.cost?.mana ?? 0;
      const apCost = def.cost?.actionPoint ?? 0;
      const ok = canUseSkill(S.battle.ctx, rt);
      const L = [`【为什么】${def.name}（${def.tier ?? '?'}阶，${ok ? '可用 ✓' : '不可用 ✗'}）`];
      L.push(`  费用: 魏启 ${manaCost === 'X' ? 'X(全部)' : manaCost}（有 ${pl.mana}）`
        + `｜AP ${apCost === 'X' ? 'X(全部)' : apCost}（有 ${pl.actionPoints}）`
        + (freeToggle ? '｜已激活咏唱：本次免费' : ''));
      // 冷却只在「充能耗尽」时才是阻塞原因（满充能卡预置的计时是无意义残留，不展示，免误导）
      L.push(`  充能: ${Number.isFinite(rt.remainingUses) ? `剩余 ${rt.remainingUses}` : '无限制'}`
        + (rt.remainingUses <= 0 && rt.currentCooldown > 0
          ? `，冷却剩 ${rt.currentCooldown} 拍（每回合开始推进 1 拍`
            + `${def.cooldownOnEnterDeck ? '；此卡入库时再推进 1 拍' : ''}）` : ''));
      if (def.cardMode === 'chant') {
        const _bd = handBreakdown(bs);
        const _cap = pl.chantCapacity ?? 1;
        L.push(`  咏唱: ${rt.isActivated ? '已激活' : '未激活'}｜手牌占用 ${_bd.normal + Math.max(0, _bd.chantW - _cap)} / 上限 ${pl.maxHandSize}`
          + `（普通${_bd.normal} + 咏唱溢出${Math.max(0, _bd.chantW - _cap)}）｜咏唱容量 ${Math.min(_bd.chantW, _cap)}/${_cap}`);
      }
      const reasons = unusableReasons(S, rt);
      L.push(reasons.length ? `  → 原因: ${reasons.join('；')}`
        : (ok ? '  → 逐项检查都通过，可以直接打出' : '  → 常见原因都不成立：可能是能力/已激活咏唱卡的放行钩子未覆盖'));
      S.lastOutcome = L.join('\n');
      return;
    }
    case 'fight':
      // prep（战斗层）→ 开战；已在 battle（挑战事件 outcome 切入）且未装配 → 补装配。
      // 只装配不出牌（出牌用 play/auto）——牌组脚本按手牌顺序自定义出牌序的基石。
      if (stage !== 'prep' && !(stage === 'battle' && !S.battle)) {
        throw new Error('只能在战前准备(prep)阶段开战（或挑战事件切入后未开打的 battle）');
      }
      ensureBattle(S);
      S.lastOutcome = '⚔ 战斗开始';
      return;
    case 'play': {
      const battle = ensureBattle(S);
      if (battle.battleState.pendingInput) throw new Error('有待应答的输入请求（先用 in <候选#> <卡名>）');
      const hand = battle.battleState.zones.hand;
      const byIndex = isIdxArg(a);
      const { skill, note } = pickHandCard(hand, a, b, byIndex);
      const name = defOf(skill).name; // 先取名字：结算内斩等转化会就地改写 defId
      const targetArg = byIndex ? t[3] : b; // 只给卡名的写法里，第二个参数就是目标
      // 非目标卡带数字是高频误输（C/D 两组试玩双报）：旧行为把数字当敌人编号解析，
      // 越界报错让玩家以为语法错了——先按卡面 targetMode 拦下，给出正确写法
      if (targetArg != null && defOf(skill).targetMode !== 'enemy') {
        const bare = [a, byIndex ? b : null].filter(x => x != null).join(' ');
        throw new Error(`「${name}」不吃目标参数（此卡无需指定敌方目标）——直接 play ${bare} 即可`);
      }
      const target = targetArg != null
        ? battle.battleState.enemies[idxOk(num(targetArg), battle.battleState.enemies.length, '敌人')] : null;
      // 指定目标已死：引擎会回落到首个存活敌人（cardKit.enemyTarget）——静默改打很坑，明确告知
      const deadTargetNote = target?.isDead() ? `（指定目标「${target.name}」已死，实际打向首个存活敌人）` : '';
      // 离手副作用回执（V5/D 实报：飞刀弃两侧牌在 headless 里静默——误弃主力件
      // 直到下个状态渲染才发现）：打出前快照手牌，结算后 diff 出「被打出的卡顺带
      // 弄丢的牌」并点名去向（牌库底/焚毁）。GUI 有动画可见，文本界面必须给回执。
      const handBefore = new Map(hand.map(s => [s.uniqueID, defOf(s).name]));
      if (!playerUseSkill(battle, skill.uniqueID, target?.uniqueID ?? null)) {
        const rs = unusableReasons(S, skill);
        throw new Error(rs.length ? `无法打出：${rs.join('；')}`
          : '无法打出（费用/条件不满足；用 why <卡名> 逐项排查）');
      }
      const bs2 = battle.battleState;
      const stillHand = new Set(bs2.zones.hand.map(s => s.uniqueID));
      const inDeck = new Set(bs2.zones.deck.map(s => s.uniqueID));
      const inBurnt = new Set(bs2.zones.burnt.map(s => s.uniqueID));
      const sideLoss = [...handBefore.entries()]
        .filter(([uid]) => uid !== skill.uniqueID && !stillHand.has(uid))
        .map(([uid, nm]) => `${nm}→${inBurnt.has(uid) ? '焚毁' : inDeck.has(uid) ? '牌库底' : '离场'}`);
      // 目标回执（0929 试玩实报：显式指定目标同样看不出打的是谁——敌人同名扎堆时
      // 无法对账；默认目标与指定目标统一点名）
      const targetNote = defOf(skill).targetMode === 'enemy'
        ? `（目标：${target?.name ?? battle.battleState.enemies.find(e => !e.isDead())?.name ?? '?'}）` : '';
      S.lastOutcome = `打出 ${name}${note}${targetNote}${deadTargetNote}`
        + (sideLoss.length ? `\n  顺带离手：${sideLoss.join('、')}` : '');
      if (isBattleFinished(battle)) settleBattle(S);
      return;
    }
    case 'swap': // 旧会话兼容（改制前单张换牌 → 一键全弃）
    case 'dump': {
      // 弃牌（2026-09-21 D3 一键全弃）：付一次阶梯费（swapCostOf）弃掉**全部自由牌**。
      // 与 UI 同口径（激活咏唱不可弃）：headless 旧实现把全量 uniqueID 直接塞给 core，
      // 手上一有点亮咏唱就被整体拒绝、报错还误指 AP/行动窗——0929 试玩实报
      // 「dump 三局一次都没成功」的根因
      const battle = ensureBattle(S);
      const hand = battle.battleState.zones.hand;
      if (!hand.length) throw new Error('手牌为空，无法弃牌');
      const free = hand.filter(s => !s.isActivated);
      if (!free.length) throw new Error('手牌只有已激活的咏唱卡，没有可弃的自由牌');
      const ids = free.map(s => s.uniqueID);
      const handCount = hand.length; // 执行后 hand 会被搬空，消息先快照
      const cost = swapCostOf(battle.battleState);
      if (battle.ctx.player.actionPoints < cost) {
        throw new Error(`无法弃牌（阶梯费 ${cost}AP，当前 ${battle.ctx.player.actionPoints}AP）`);
      }
      if (!playerDumpCards(battle, ids)) throw new Error('无法弃牌（当前不在你的自由行动窗）');
      S.lastOutcome = `弃牌（付 ${cost}AP 弃 ${ids.length}/${handCount} 张自由牌`
        + `${handCount !== ids.length ? '，激活咏唱保留' : ''}）`;
      return;
    }
    case 'end': {
      const battle = ensureBattle(S);
      if (!playerEndTurn(battle)) throw new Error('无法结束回合');
      S.lastOutcome = '结束回合';
      if (isBattleFinished(battle)) settleBattle(S);
      return;
    }
    case 'in': {
      const battle = ensureBattle(S);
      const pending = battle.battleState.pendingInput;
      if (!pending) throw new Error('当前没有输入请求');
      const { request } = pending;
      if (request.kind === 'confirm') {
        if (t.length > 1) throw new Error('confirm 类输入无需参数');
        respondInput(battle, true);
      } else {
        const cands = request.candidates ?? [];
        const min = request.min ?? request.count ?? 1;
        const max = request.max ?? request.count ?? 1;
        // 卡牌集里的卡可能来自任何区（手牌/牌库/焚毁…）：建 uniqueID → runtime 表用于卡名双重确认
        const byId = new Map();
        for (const z of ['hand', 'deck', 'burnt', 'pending']) {
          for (const c of battle.battleState.zones[z]) byId.set(c.uniqueID, c);
        }
        const rest = t.slice(1);
        // 支持两种写法：重复的「编号 卡名」对（推荐）或纯编号列表（in 1 3 5）
        const picks = [];
        for (let k = 0; k < rest.length; k++) {
          if (!isIdxArg(rest[k])) throw new Error('候选只能用编号：in <候选#> [卡名] ...（候选名见待输入列表）');
          const next = rest[k + 1];
          const hasName = next != null && !isIdxArg(next);
          picks.push({ idxArg: rest[k], nameArg: hasName ? next : undefined });
          if (hasName) k += 1;
        }
        if (picks.length < min || picks.length > max) {
          throw new Error(`本次要选 ${min === max ? `${min}` : `${min}~${max}`} 张，你给了 ${picks.length} 张`);
        }
        const ids = picks.map(({ idxArg, nameArg }) => {
          const i = idxOk(num(idxArg), cands.length, '候选');
          const id = cands[i];
          if (nameArg != null) {
            // 候选可能是区内 runtime（uniqueID）或纯 defId（发现池新卡）——名字校验按同一
            // 解析链取中文名（0927 实录：应答只能敲 fireControlDisturb 这类裸 id）
            const card = byId.get(id);
            const def = card ? defOf(card) : getSkillDefinition(id);
            const actual = def?.name ?? id;
            if (!nameMatches(nameArg, actual) && !nameMatches(nameArg, id)) {
              throw new Error(`候选第${idxArg}个是「${actual}」，不是「${nameArg}」——请对照待输入列表重试`);
            }
          }
          return id;
        });
        if (new Set(ids).size !== ids.length) throw new Error('同一张候选不能选两次');
        respondInput(battle, ids);
      }
      S.lastOutcome = '已应答输入';
      if (isBattleFinished(battle)) settleBattle(S);
      return;
    }
    case 'auto': {
      const battle = ensureBattle(S);   // prep（战斗层）→ battle + 装配（房间层在此报错指路 next）
      let steps = 0;
      while (!isBattleFinished(battle)) {
        if (++steps > 600) throw new Error('auto 战斗超步数，疑似卡死');
        const pi = battle.battleState.pendingInput;
        if (pi) {
          const r = pi.request;
          respondInput(battle, r.kind === 'confirm' ? true
            : (r.candidates ?? []).slice(0, Math.min(r.count ?? 1, (r.candidates ?? []).length)));
          continue;
        }
        const pick = battle.battleState.zones.hand.find(s => canUseSkill(battle.ctx, s));
        if (pick) playerUseSkill(battle, pick.uniqueID);
        else playerEndTurn(battle);
      }
      // 摘要：auto 之前只打印整屏新状态，看不出打了多久、打成什么样（report-r1-A 缺陷#4）
      const rounds = battle.battleState.turn.count;
      const foeLeft = battle.battleState.enemies.filter(e => !e.isDead());
      const hp0 = S.run.player.hp;
      const hpMax = S.run.player.maxHp;
      settleBattle(S);
      S.lastOutcome = (S.lastOutcome ?? '') + ` ｜ auto：${rounds} 回合，结束 HP ${hp0}/${hpMax}`
        + (foeLeft.length ? `，残留敌人 ${foeLeft.map(e => `${e.name}(${e.hp}血)`).join(' ')}` : '，已清场');
      return;
    }
  }
}

// ---- 战后奖励 ----
function execReward(S, cmd, t) {
  const run = S.run;
  const [, a, b] = t;
  if (run.gameStage !== 'reward') throw new Error('当前不在奖励阶段');
  if (cmd === 'pack') {
    const packs = run.rewards.packs;
    const PACK_ALIAS = { 基础: 'body', 体修: 'body', 火: 'fire', 火灵脉: 'fire', 通用: 'common' };
    const key = PACK_ALIAS[a] ?? a;
    const id = /^-?\d+$/.test(key ?? '')
      ? packs[idxOk(num(key), packs.length, '卡包')]
      : (packs.includes(key) ? key : (() => { throw new Error(`卡包不可选：${a}（${packs.join('/')}）`); })());
    chooseRewardPack(run, id);
    S.lastOutcome = `开包 ${PACKS[id]?.name ?? id}`;
    return;
  }
  if (cmd === 'take') {
    const choices = run.rewards.skillChoices;
    const defId = resolveChoiceArg(choices, a, b, '候选',
      id => getSkillDefinition(id)?.name ?? id);
    chooseSkillReward(run, defId);
    S.lastOutcome = `获得卡牌：${getSkillDefinition(defId).name}`;
    return;
  }
  chooseSkillReward(run, null);
  S.lastOutcome = '跳过奖励';
}

// ---- 奖励房（房间类型分流到各自子解释器；商店房 = 三机同房，售货机/老虎机/银行机动作并存）----
// 塔楼改制：老虎机+银行机并入商店房——slot/bank 系动词在 shop 房里照常可用
const SLOT_VERBS = new Set(['spin', 'claim', 'drop', 'upgrade', 'devour', 'bank', 'gift']);
function execRoom(S, t) {
  const run = S.run;
  if (run.gameStage !== 'room') throw new Error('当前不在奖励房');
  const [, a] = t;
  // 售货机与房间**并存**：不消耗房间行动，也不受"房间动作已完成"限制
  if (a === 'shop') return execRoomShop(S, t);
  const room = run.currentRoom;
  const merged = room === 'campTraining';
  const campUsed = merged ? !!run.roomData?.campUsed : !!S.roomDone;
  // 合并房按**动作名**分流（营地动作 / 训练动作各一套），避免落到对方的报错分支
  const goCamp = room === 'camp' || room === 'campRest'
    || (merged && ['rest', 'remi', 'upgrade'].includes(a));
  const goTraining = room === 'training' || (merged && ['train', 'up', 'upmode', 'draw', 'take', 'skipdraw'].includes(a));
  if (S.roomDone && !merged) throw new Error('本房间动作已完成，用 next 离开');
  if (goCamp) return execRoomCamp(S, t, campUsed);
  if (goTraining) return execRoomTraining(S, t);
  if (merged) {
    throw new Error('合并房动作（训练，必做先行）：act train 开局'
      + '｜（训练）：act draw | act take <#> <卡名> | act skipdraw | act upmode c|b → act up <构筑#> <卡名>'
      + '｜（营地，训练收尾后）：act rest | act remi'
      + '｜离开：next');
  }
  if (room === 'gurpas') return execRoomGurpas(S, t);
  if (room === 'slot' || (room === 'shop' && SLOT_VERBS.has(a))) return execRoomSlot(S, t);
  if (room === 'event') return execRoomEvent(S, t);
  // 商店房：房间本体无动作，全部交互在三台机器（X2 巡检实报：兜底「未知房间类型：shop」
  // 泄露内部枚举名且误导——shop 是合法房型，只是没有「act 房间动作」）
  if (room === 'shop') {
    throw new Error(`商店房没有「act ${a}」——货架在售货机：act shop buy <#> 购买`
      + '｜act shop claim <#> 三选一｜老虎机：act spin ｜银行机：act bank deposit/withdraw｜离开：next');
  }
  throw new Error(`未知房间类型：${room}`);
}

// 售货机（与任何房间并存，不消耗房间行动）：buy <#> 购买 / claim <#|id> 卡包或遗物包三选一
// 购买回执的人话化（X1 巡检实报：原样 JSON.stringify(res) 泄漏原始结构）
function buyOutcomeText(res) {
  switch (res?.kind) {
    case 'potion': return res.healedText ?? '生命恢复 25% 上限';
    case 'apple': return '苹果到手（瑞米的最爱）';
    case 'pack': return '卡包到手——三选一';
    case 'relicPack': return '遗物包到手——三选一';
    case 'relic': return `遗物到手${res.relicId ? `：【${getRelicDefinition(res.relicId)?.name ?? res.relicId}】` : ''}`;
    default: return res?.kind ?? '成交';
  }
}
function execRoomShop(S, t) {
  const run = S.run;
  const [, , b] = t;
  if (!run.shop) throw new Error('本层没有售货机（只在 4/8、15/19、25/29、36/40 层出现）');
  if (b === 'buy') {
    // 货位编号 1 起（与 claim/待输入/训练候选全线同口径——R10-A/D 实报：
    // buy 0 基、claim 1 基并存在同一屏，按 0 基输入拿错货）
    const idx = idxOk(num(t[3]), run.shop.items.length, '货位');
    const it = run.shop.items[idx];
    // 药剂买前/买后血量对照（待办池「药剂假回执」：满血买药 20 金白花却只回一句成功）
    const hpBefore = run.player.hp;
    const res = buyShopItem(run, idx);
    if (res.kind === 'potion') {
      const healed = run.player.hp - hpBefore;
      res.healedText = healed > 0
        ? `生命恢复 +${healed}（现 ${run.player.hp}/${run.player.maxHp}）`
        : `⚠ 已满血（${run.player.hp}/${run.player.maxHp}），回复全部溢出——${it.price} 金花了没有收益`;
    }
    if (res.kind === 'relicPack') {
      // 遗物包三选一（2026-09-13 用户定：替代旧的随机单件遗物）
      const lines = run.shopPending.choices.map((id, i) => {
        const rdef = getRelicDefinition(id);
        return `  ${i + 1}｜【${rdef?.name ?? id}】（${rdef?.rarity ?? 'C'} 级，`
          + `${rdef?.nonSlot ? '非槽位式' : `占 ${rdef?.cost ?? 0} 槽`}）${rdef?.description ?? ''}`;
      });
      S.lastOutcome = `购买「${it.label}」(-${it.price}金币)：遗物包到手，三件中挑一件（可放弃）\n`
        + lines.join('\n')
        + '\n（用 act shop claim <#> 选择 / act shop claim -1 放弃）';
    } else {
      S.lastOutcome = `购买「${it.label}」(-${it.price}金币)：${buyOutcomeText(res)}`
        + (res.kind === 'pack' ? '（用 act shop claim <#> 选卡，候选见状态）' : '');
    }
    return;
  }
  if (b === 'claim') {
    if (!run.shopPending) {
      // 反向指路（与 act claim 的互指成对）：最常见的错位 = 老虎机产出误敲 shop claim
      if (run.slotPending) throw new Error('这不是售货机待选——是**老虎机**的待领取产出。用 act claim <#|id> / act drop 放弃');
      if (gurpasView(run).pendingPack) throw new Error('这不是售货机待选——是**古尔帕斯之店**的卡包。用 act gurpas claim <#>');
      throw new Error('当前没有待选的卡包/遗物包');
    }
    const raw = t[3];
    if (run.shopPending.kind === 'relic') {
      // 遗物包三选一：claim <#> 选 / claim -1 放弃（钱已花，选择权在你）
      const relicId = (raw === '-1' || raw === 'skip') ? null
        : run.shopPending.choices.includes(raw) ? raw // 兼容历史 id 记法（可全量重放）
          : isIdxArg(raw)
            ? run.shopPending.choices[idxOk(num(raw), run.shopPending.choices.length, '遗物候选')]
            : resolveChoiceArg(run.shopPending.choices, raw, t[4], '遗物候选',
              id => getRelicDefinition(id)?.name ?? id);
      takeShopRelic(run, relicId);
      S.lastOutcome = relicId
        ? `遗物包开封：【${getRelicDefinition(relicId)?.name ?? relicId}】已收入囊中`
        : '放弃了这个遗物包（钱已花，货不补）';
      return;
    }
    // 卡包三选一：候选表刚生成、期间不会漂移：给编号即选；也可用卡名（唯一时）定位；
    // claim -1 = 放弃这个卡包（钱已花，与遗物包同口径——R10-D 实报卡包缺放弃出口）
    if (raw === '-1' || raw === 'skip') {
      takeShopCard(run, null);
      S.lastOutcome = '放弃了这个卡包（钱已花，货不补）';
      return;
    }
    const defId = run.shopPending.choices.includes(raw) ? raw // 兼容历史 defId 记法（可全量重放）
      : isIdxArg(raw)
        ? run.shopPending.choices[idxOk(num(raw), run.shopPending.choices.length, '卡包候选')]
        : resolveChoiceArg(run.shopPending.choices, raw, t[4], '卡包候选',
          id => getSkillDefinition(id)?.name ?? id);
    takeShopCard(run, defId);
    S.lastOutcome = `卡包开封：${getSkillDefinition(defId)?.name ?? defId} 已入组`;
    return;
  }
  throw new Error('售货机动作：act shop buy <#> / act shop claim <#|id|-1> [名字]（离开用 next）');
}

// 营地（非合并房的 camp，或合并房的营地部分）
function execRoomCamp(S, t, campUsed) {
  const run = S.run;
  const [, a, b] = t;
  if (campUsed) throw new Error('本房的营地动作已经用过了（合并房里训练部分仍可用）');
  if (a === 'rest') {
    const before = run.player.hp;
    campRest(run);
    S.roomDone = true;
    S.lastOutcome = `休整：恢复${run.player.hp - before}生命（${Math.round(CAMP_PLACEHOLDER.restHealRatio * 100)}%最大生命），魏启回满`;
    return;
  }
  if (a === 'remi') { campRecoverRemi(run); S.roomDone = true; S.lastOutcome = '找回瑞米'; return; }
  throw new Error('营地动作：act rest | act remi（2026-09-21 D4：营地不再能升级卡——升级走训练房尾款）');
}

// 训练场（非合并房的 training，或合并房的训练部分）
// 2026-09-18 改版：训练必做且先于篝火——act train 开局（升阶，达标当场切进阶，
// 用 dim/ability 解完自动回房）→ 可选段 act draw / act take（四选一抓卡，
// 抓了欠一次升级）→ act up 清尾款。开局后的动作合法性由 core 守卫兜（旧版
// 「trained=已完成」的总闸已废——trained 现在只表示"已开局"）。
function execRoomTraining(S, t) {
  const run = S.run;
  const [, a, b] = t;
  if (a === 'train') {
    const due = beginTraining(run);
    S.lastOutcome = due
      ? '开始训练（训练次数+1）——修行达标，进阶事件当场引动！'
        + '（当前已在进阶：dim 火|跳过 → ability <#>|skip，解完自动回房）'
      : `开始训练（训练次数+1，累计 ${run.player.trainingCount}）——可选段：act draw 看四选一候选，不抓就处理营地/next 离开`;
    return;
  }
  if (a === 'draw') {
    trainDrawChoices(run);
    // 候选直接列出（此前只回执"已生成"，玩家只能盲选编号、靠报错反推）
    const names = run.roomData.drawChoices
      .map((id, i) => `${i + 1}.${getSkillDefinition(id)?.name ?? id}`).join(' ');
    S.lastOutcome = `训练抓牌候选（可选·抓了欠一次升级）：${names}`;
    return;
  }
  if (a === 'take') {
    const choices = run.roomData?.drawChoices ?? [];
    const defId = resolveChoiceStrict(choices, b, t[3], '抓牌候选',
      id => getSkillDefinition(id)?.name ?? id);
    trainDraw(run, defId);
    S.lastOutcome = run.roomData?.pendingUpgrade
      ? `训练抓牌：${getSkillDefinition(defId).name}——抓了卡欠升级：act upmode c|b 选模式，再 act up <构筑#> <卡名>`
      : `训练抓牌：${getSkillDefinition(defId).name}（牌组升无可升，尾款免除）`;
    return;
  }
  if (a === 'skipdraw') {
    trainDraw(run, null);
    S.lastOutcome = '放弃本次抓牌（可选段作罢）';
    return;
  }
  if (a === 'upmode') {
    // 尾款第一拍（2026-09-21 新制）：act upmode c（升 2 张 C→B）| b（升 1 张 B→A）
    const mode = b === 'c' ? 'twoC' : b === 'b' ? 'oneB' : null;
    if (!mode) throw new Error('用法：act upmode c（升 2 张 C→B）| act upmode b（升 1 张 B→A）');
    trainUpgradeStart(run, mode);
    const p = run.roomData.pendingUpgrade;
    S.lastOutcome = `尾款模式选定：${mode === 'twoC' ? '升 2 张 C→B' : '升 1 张 B→A'}`
      + `——act up <构筑#> <卡名>（还需 ${p.remaining} 张，只收 ${mode === 'twoC' ? 'C' : 'B'} 阶）`;
    return;
  }
  if (a === 'up') {
    const card = run.player.deck[resolveHandStrict(run.player.deck, b, t[3], '构筑卡')];
    const gateErr = upgradeGateError(run, card);
    if (gateErr) throw new Error(gateErr);
    const before = defOf(card).name;
    trainUpgrade(run, card.uniqueID);
    const p = run.roomData?.pendingUpgrade;
    S.lastOutcome = `尾款升级：${before} → ${defOf(card).name}`
      + (p ? `（还需 ${p.remaining} 张）` : '（训练收束）');
    return;
  }
  throw new Error('训练动作：act train（必做开局）｜act draw | act take <#> <卡名> | act skipdraw'
    + '｜act upmode c|b（选尾款模式）→ act up <构筑#> <卡名>（逐张晋升）');
}

// 古尔帕斯之店（35 层固定房）：buy/claim/sell/remove
function execRoomGurpas(S, t) {
  const run = S.run;
  // t = ['act','gurpas','buy',...]——子命令在第 3 位（R8-D 实报：旧取第 2 位恒为 'gurpas'，
  // 35 层商店在 headless 完全不可交互）
  const [, , b] = t;
  if (b === 'buy') {
    const idx = idxOk(num(t[3]), ensureGurpasStock(run).items.length, '货位'); // 1 起，同上
    const it = ensureGurpasStock(run).items[idx];
    if (!it) throw new Error(`货架上没有这一件：${t[3]}`);
    const res = buyGurpas(run, idx);
    S.lastOutcome = `购买「${it.label}」(-${it.price}金)：${buyOutcomeText(res)}`
      + (res.kind === 'pack' ? '（用 act gurpas claim <#> 选卡）' : '');
    return;
  }
  if (b === 'claim') {
    const v = gurpasView(run);
    if (!v.pendingPack) throw new Error('当前没有待选的卡包');
    // 候选刚生成、不会漂移：给编号即选（与 act shop claim 同口径）；也可用卡名定位
    const raw = t[3];
    const defId = isIdxArg(raw)
      ? v.pendingPack.choices[idxOk(num(raw), v.pendingPack.choices.length, '卡包候选')]
      : resolveChoiceArg(v.pendingPack.choices, raw, t[4], '卡包候选',
        id => getSkillDefinition(id)?.name ?? id);
    takeGurpasCard(run, defId);
    S.lastOutcome = `卡包开封：${getSkillDefinition(defId)?.name ?? defId} 已入组`;
    return;
  }
  if (b === 'sell') {
    const out = sellGurpasRelic(run, t[3]);
    S.lastOutcome = `她收下了「${out.name}」(+${out.price}金) → 持有 ${run.player.money}`;
    return;
  }
  if (b === 'remove') {
    const card = run.player.deck[resolveHandStrict(run.player.deck, t[3], t[4], '构筑卡')];
    const name = removeCardAtGurpas(run, card.uniqueID);
    S.lastOutcome = `删卡服务：${name} 已从牌库彻底抹掉`;
    return;
  }
  throw new Error('古尔帕斯之店动作：act gurpas buy <#> | claim <#|defId> [卡名]'
    + ' | sell <遗物id> | remove <构筑#> <卡名>（离开用 next）');
}

// 老虎机 + 银行机（成对出现）
function execRoomSlot(S, t) {
  const run = S.run;
  const [, a, b] = t;
  // 拉一次杆：产出会挂起（文档：产出总是可以放弃）→ 需 claim/drop 处理
  if (a === 'spin') {
    const prize = spinSlot(run);
    // 免费拉杆显示「免费」而非扣费额——0927 试玩实录：免费抽显示 (-5金币) 误导血亏排查
    const costTag = prize.free ? '（免费）' : `(-${prize.cost}金币)`;
    S.lastOutcome = `老虎机${costTag}：${prize.tier === 'none' ? '未中奖（无产出，可直接再 act spin）' : slotResultText(prize)}`
      + (prize.tier === 'none' ? '' : '（用 act claim <#|id> 领取 / act drop 放弃）');
    return;
  }
  if (a === 'claim') {
    // 三轮试玩实报「claim 序号与显示不符」的根源：老虎机/售货机/古尔帕斯三套 claim 并存，
    // 对着售货机待选列表敲 act claim 得到「未中奖无需处理」的**假成功**（还入了档）。
    // 无老虎机产出时不再静默成功，而是指路到真正的待选出口。
    if (!run.slotPending) {
      if (run.shopPending) {
        throw new Error(`这不是老虎机产出——是**售货机**的待选（${run.shopPending.kind === 'relic' ? '遗物包' : '卡包'}）。用 act shop claim <#>（-1 放弃）`);
      }
      if (gurpasView(run).pendingPack) {
        throw new Error('这不是老虎机产出——是**古尔帕斯之店**的待选卡包。用 act gurpas claim <#>');
      }
      S.lastOutcome = '本次未中奖，没有待领取的产出（无需处理）';
      return;
    }
    const out = takeSlotPrize(run, resolveSlotClaimArg(run.slotPending ?? {}, b ?? null));
    S.lastOutcome = `领取产出：${slotOutcomeText(out)}`
      + (out.needsCardPick ? '（用 act upgrade <构筑#> <卡名> 指定要升级的卡）' : '');
    return;
  }
  if (a === 'drop') {
    if (!run.slotPending) { S.lastOutcome = '本次未中奖，没有待放弃的产出（无需处理）'; return; }
    declineSlotPrize(run); S.lastOutcome = '放弃产出'; return;
  }
  if (a === 'upgrade') {
    // 大奖「免费指定升级」的落地（与营地/训练场同一套 <构筑#> <卡名> 记法）
    const card = run.player.deck[resolveHandStrict(run.player.deck, b, t[3], '构筑卡')];
    const before = defOf(card).name;
    const out = slotUpgrade(run, card.uniqueID);
    S.lastOutcome = `免费指定升级：${before} → ${out.defId}`;
    return;
  }
  if (a === 'devour') {
    const arg = t[3] ?? null;
    // 卡牌分支先把构筑行号/卡名解析成运行时卡（devourSlot 按 uniqueID 匹配，
    // 直接传行号永远找不到——与上方 upgrade 分支同一套记法）
    const res = devourSlot(run, b === 'relic'
      ? { kind: 'relic', relicId: arg }
      : { kind: 'card', uniqueID: run.player.deck[resolveHandStrict(run.player.deck, arg, t[4], '构筑卡')]?.uniqueID });
    S.lastOutcome = `吞噬${b}：+${res.gold}金币${res.freeRoll ? '（下次 roll 免费）' : ''}`;
    return;
  }
  if (a === 'bank') {
    // 银行机（与老虎机成对出现）：deposit [n] / withdraw / overdraft <档> / pick <词条id>
    // / upgrade <构筑#> <卡名>（词条的立即升级）/ burn <构筑#> <卡名>（词条的自选焚毁）
    if (b === 'deposit') {
      const amt = t[3] != null ? num(t[3]) : null;
      const v = bankDeposit(run, amt);
      S.lastOutcome = `存款 ${amt ?? '（全部）'} → 存款 ${v.deposit} 金（连击 ${v.combo}）`;
      return;
    }
    if (b === 'withdraw') {
      const { gold, view } = bankWithdraw(run);
      S.lastOutcome = `取款 +${gold} 金 → 持有 ${view.money}（连击清零）`;
      return;
    }
    if (b === 'overdraft') {
      const v = bankOverdraft(run, t[3]);
      S.lastOutcome = `超额取款(${t[3]}) 到手 ${v.pendingRoll.gold} 金｜候选词条：`
        + v.pendingRoll.options.map(o => `${o.name}[${o.id}]`).join(' / ') + '（用 act bank pick <id> 选一个）';
      return;
    }
    if (b === 'pick') {
      const out = chooseDemonDebuff(run, t[3]);
      S.lastOutcome = `承受恶魔词条「${out.name}」`
        + (out.battle ? `（未来 ${out.battle.battles} 场战斗生效）` : '（立即生效）');
      return;
    }
    if (b === 'upgrade') {
      const card = run.player.deck[resolveHandStrict(run.player.deck, t[3], t[4], '构筑卡')];
      const before = defOf(card).name;
      bankUpgrade(run, card.uniqueID);
      S.lastOutcome = `词条附赠升级：${before} → ${defOf(card).name}`;
      return;
    }
    if (b === 'burn') {
      const card = run.player.deck[resolveHandStrict(run.player.deck, t[3], t[4], '构筑卡')];
      const name = bankBurn(run, card.uniqueID);
      S.lastOutcome = `词条附赠焚毁：${name} 已移出牌库`;
      return;
    }
    throw new Error('银行机动作：act bank deposit [金额] | withdraw | overdraft <yellow|red|black>'
      + ' | pick <词条id> | upgrade <构筑#> <卡名> | burn <构筑#> <卡名>');
  }
  if (a === 'gift') {
    // 离房安慰奖（真游戏里点「继续前进」被吞去强制二选一，不能跳过）：headless 显式领取
    const out = takeSlotGift(run, b);
    if (!out) throw new Error('当前没有待领取的安慰奖（本房拉满次数且全程未中奖才欠）');
    S.lastOutcome = `安慰奖「${out.gift.name}」：+${out.healed} 生命`
      + (out.maxHp ? '、最大生命 +1' : '')
      + (out.manaBonus ? `、下场战斗额外 +${out.manaBonus} 魏启` : '');
    return;
  }
  if (a === 'skip') { // 不拉杆直接走：老虎机期望为负时这是最高频操作，不该逼玩家换用 next
    // 安慰奖欠着时不许直接走（对齐真游戏：继续前进每次都被吞去演二选一）
    if (slotGiftDue(run)) throw new Error('老虎机的安慰奖还没领取：act gift <cola|chicken>');
    completeRoom(run); S.roomDone = false;
    S.lastOutcome = '跳过老虎机（未拉杆）离开房间';
    return;
  }
  throw new Error('老虎机动作：act spin / act claim <#|id> / act drop / act devour relic <遗物id>'
    + ' / act devour card <构筑#> / act gift <cola|chicken>｜不拉杆离开用 act skip（或 next）');
}

// 事件房
function execRoomEvent(S, t) {
  const run = S.run;
  const [, a, b] = t;
  if (a === 'play' || a === 'choose') {
    // choose <#|选项id>：指定选项触发。play 不带参数 = 第一个选项（兼容旧会话重放）。
    // （二轮试玩实报：血祭祭坛三选项在 headless 无从选择、act play 永远献血——工具缺口）
    let choice = null;
    if (a === 'choose') {
      const view = eventView(run);
      const n = Number.parseInt(b ?? '', 10);
      const idx = Number.isInteger(n) ? n - 1 : view.choices.findIndex(c => c.id === (b ?? ''));
      const picked = view.choices[idx] ?? null;
      if (!picked) {
        throw new Error(`没有这个选项：${b ?? '(空)'}（可选 ${
          view.choices.map((c, i) => `${i + 1}:${c.label}`).join(' / ') || '无'}）`);
      }
      choice = picked.id;
    }
    const r = playEvent(run, { choice });
    S.roomDone = true;
    // resolve 结果页的叙述文本必须带上（0929 试玩实报：拆无可拆/彩头滚落等无效果
    // 日志的分支，只给效果摘要会显示成「无事发生」，玩家以为选项坏了）
    const narr = r?.pages?.at(-1)?.text;
    S.lastOutcome = `事件：${eventResultText(r)}${narr ? `\n  ${plain(narr)}` : ''}`;
    return;
  }
  if (a === 'skip') { // 不想触发事件时直接离开（与老虎机同口径）
    completeRoom(run); S.roomDone = false;
    S.lastOutcome = '跳过事件（未触发）离开房间';
    return;
  }
  throw new Error('事件动作：act choose <#> 选定选项触发 ｜ act play = 直接选 [1] ｜ act skip 不触发离开');
}

// ---- 进阶 ----
function execAscension(S, cmd, t) {
  const run = S.run;
  const a = t[1];
  if (cmd === 'dim') {
    if (run.gameStage !== 'ascension') throw new Error('当前不在进阶事件');
    // 维度别名表（与 PACK_ALIAS 同款本地化层；当前可进阶维度只有火）
    const DIM_ALIAS = { 火: 'fire', fire: 'fire' };
    const DIM_LABEL = { fire: '火灵脉' };
    if (a === '跳过' || a === 'skip') { chooseAscension(run, null); S.lastOutcome = `跳过进阶（体修等阶+1，生命上限+3，删卡机会+1——remove <构筑#> [卡名] 使用，不用则保留；不回血不提魏启）`; }
    else if (DIM_ALIAS[a]) {
      const dim = DIM_ALIAS[a];
      const first = (run.player.leino[dim] ?? 0) === 0;
      chooseAscension(run, dim);
      const grant = first ? FIRST_ASCENSION_GRANT[dim] : null;
      const grantText = grant
        ? `；获赠 ${grant.cards.map(id => getSkillDefinition(id)?.name ?? id).join('+')}`
          + (grant.ability ? `+体系能力「${getAbilityDefinition(grant.ability)?.name}」` : '')
        : '';
      S.lastOutcome = `${DIM_LABEL[dim]} +1（恢复${ASCENSION_PLACEHOLDER.healAmount}点生命，魏启上限+1）${grantText}`;
    }
    else throw new Error('dim 火 | dim 跳过');
    return;
  }
  // ability
  const offer = run.ascensionOffer;
  if (!offer) throw new Error('当前没有能力候选');
  if (a === 'skip' || a === '跳过') {
    chooseAscensionAbility(run, null);
    S.lastOutcome = '跳过能力授予（能力池保留，下次进阶再择）';
  } else {
    const id = offer[idxOk(num(a), offer.length, '能力')];
    chooseAscensionAbility(run, id);
    const def = getAbilityDefinition(id);
    S.lastOutcome = `获得能力：【${def?.grade === 'master' ? '大师' : '精英'}】${def?.name ?? id}「${def?.description ?? ''}」`;
  }
}

// ---- 升级预览（只读，不入档）----
function execPreview(S, t) {
  const run = S.run;
  const [, a, b] = t;
  if (a !== 'up') throw new Error('用法：preview up <构筑#> [卡名]');
  const deck = run.player.deck;
  const i = idxOk(num(b), deck.length, '构筑卡');
  const card = deck[i];
  const actual = defOf(card).name;
  if (t[3] != null && !nameMatches(t[3], actual)) {
    throw new Error(`构筑第${b}张是「${actual}」，不是「${t[3]}」——请对照 deck 编号重试`);
  }
  const targets = gatedPromotionTargets(run, defOf(card));
  if (!targets.length) {
    S.lastOutcome = `【升级预览】${actual}：${upgradeGateError(run, card) ?? '不可升级'}`;
    return;
  }
  const L = [`【升级预览】当前（构筑第${b}张）：${cardDefLine(defOf(card))}`];
  for (const tid of targets) {
    const next = getSkillDefinition(tid);
    L.push(`  升级后 → ${cardDefLine(next)}`);
    const chain = gatedPromotionTargets(run, next);
    if (chain.length) L.push(`    （后续链：${chain.map(x => getSkillDefinition(x).name).join(' → ')}）`);
  }
  L.push('  确认升级：营地 act upgrade <#> <卡名> / 训练场 act up <#> <卡名>');
  S.lastOutcome = L.join('\n');
}

// ---- dev：覆盖局专用（受试内容在早期拿不到时的取样手段）----
// 这些动作**照常入档**，所以重放模型不受影响；但它们绕过正常的获取流程，
// 用它们打的对局必须在报告里标注为「覆盖局」，其平衡感受不可与正常局混同。
function execDev(S, t) {
  const run = S.run;
  const stage = run.gameStage;
  const [, a, b] = t;
  const what = a;
  const battleOk = what === 'money' || what === 'heal'; // 覆盖局保命用，战斗内也放行
  if (!battleOk && stage !== 'prep' && stage !== 'room') {
    throw new Error(`dev ${what ?? ''} 仅在战前准备/奖励房可用（当前：${stageCn(stage)}）；`
      + '战斗内只放行 dev money / dev heal（取物要等下一场才生效）');
  }
  if (battleOk && stage === 'end') throw new Error('本局已终局，dev 无效');
  if (what === 'relic') {
    const id = b;
    if (!getRelicDefinition(id)) throw new Error(`没有这个遗物 id：${id}（dev listed 看全部 id）`);
    if ((run.player.relics ?? []).includes(id)) { S.lastOutcome = `已经拥有 ${id}`; return; }
    grantRelic(run, id);
    const d = getRelicDefinition(id);
    S.lastOutcome = `[dev] 获得遗物 ${d.name}（${d.rarity}${d.nonSlot ? '·非槽位式' : `·${d.cost ?? 1}槽`}）`
      + (d.nonSlot ? '——拾起即生效' : '——需 relic equip 才生效');
    return;
  }
  if (what === 'relics') {
    const ids = String(b ?? '').split(',').map(x => x.trim()).filter(Boolean);
    if (!ids.length) throw new Error('用法：dev relics <id1,id2,...>（dev listed 看全部 id）');
    const bad = ids.filter(id => !getRelicDefinition(id));
    if (bad.length) throw new Error(`不存在的遗物 id：${bad.join(' ')}（dev listed 看全部）`);
    const added = [];
    for (const id of ids) {
      if ((run.player.relics ?? []).includes(id)) continue;
      grantRelic(run, id);
      added.push(getRelicDefinition(id).name);
    }
    S.lastOutcome = `[dev] 获得遗物 ${added.join('、') || '（都已拥有）'}`;
    return;
  }
  if (what === 'listed') {          // dev listed：列出全部遗物 id 与效果（等价 relics 视图 + id）
    const L = ['【dev 遗物 id 名单】按 id 发给自己：dev relic <id> 或 dev relics <id,id,...>'];
    for (const d of allRelics()) {
      const gate = d.requires ? `［需${d.requires.leino ? `灵脉${d.requires.leino}≥${d.requires.min}` : '任意灵脉≥1'}］` : '';
      L.push(`  ${d.id} = ${d.name}（${d.rarity}${d.nonSlot ? '·非槽位式' : `·${d.cost ?? 1}槽`}）${gate} ${plain(d.description ?? '')}`);
    }
    S.lastOutcome = L.join('\n');
    return;
  }
  if (what === 'money') {
    const n = num(b);
    if (!Number.isInteger(n) || n <= 0) throw new Error('用法：dev money <正整数>');
    run.player.money += n;
    S.lastOutcome = `[dev] 金币 +${n} → ${run.player.money}`;
    return;
  }
  if (what === 'heal') {
    run.player.hp = run.player.maxHp;
    run.player.mana = run.player.maxMana;
    S.lastOutcome = `[dev] 生命/魏启回满（HP ${run.player.hp}/${run.player.maxHp}）`;
    return;
  }
  if (what === 'card' || what === 'cards') {
    // dev card <defId|卡名> / dev cards <逗号列表>：把卡直接塞进构筑（覆盖局取样用——
    // 如完美卡 B 阶起步，正常局前期抽不到，见第 6 轮 C 报告）。按 defId 精确、
    // 否则按卡名全等匹配（同名不同 def 视为歧义报错）。
    const tokens = String(b ?? '').split(',').map(x => x.trim()).filter(Boolean);
    if (!tokens.length) throw new Error('用法：dev card <defId|卡名> 或 dev cards <id1,id2,...>');
    const resolveCard = (tok) => {
      if (hasSkill(tok)) return tok; // 注意：注册表 get 未命中直接抛错，判定只能走 has
      const hits = allSkills().filter(d => d.name === tok);
      if (hits.length === 1) return hits[0].id;
      if (hits.length > 1) throw new Error(`卡名「${tok}」有多个 def：${hits.map(d => d.id).join(' ')}——请用 defId`);
      throw new Error(`没有这张卡：${tok}（用 defId 或准确卡名）`);
    };
    const added = [];
    for (const tok of tokens) {
      const defId = resolveCard(tok);
      run.player.deck.push(createSkillRuntime(defId));
      added.push(getSkillDefinition(defId)?.name ?? defId);
    }
    S.lastOutcome = `[dev] 构筑 +${added.length}：${added.join('、')}（现 ${run.player.deck.length} 张）`;
    return;
  }
  throw new Error('dev 子命令：relic <id> | relics <id,id,...> | listed | card <defId|卡名> | cards <列表> | money <n> | heal');
}

// ---- 遗物：装卸与主动使用（核心 API 见 run/prep.js）----
// 装卸在 prep 与奖励房都允许：奖励房（含商店）仍在下一场战斗之前，买完就能装上，
// 不必等下一层 prep 再回头装（第 2 轮试玩反馈：忘了装 = 整场白买）。主动 use 仍限 prep。
function execRelic(S, t) {
  const run = S.run;
  const stage = run.gameStage;
  const [, sub, id] = t;
  const equipish = sub === 'equip' || sub === 'unequip' || !sub;
  if (!(stage === 'prep' || (stage === 'room' && equipish))) {
    throw new Error(`遗物装卸仅能在战前准备/奖励房阶段（当前：${stageCn(stage)}）；主动使用仅限战前准备`);
  }
  if (!sub || !id) {
    throw new Error(`用法：relic equip|use|unequip <遗物id|遗物名>（背包：${(run.player.relics ?? []).join(' ') || '空'}）`);
  }
  const nameOf = (rid) => getRelicDefinition(rid)?.name ?? rid;
  // id 直给，否则英文 id 模糊（大小写/前缀），再否则按中文名寻址。
  // （P0 实锤：id 拼错一次没装上，1/3 槽位空着进下一战；shop 试玩又实报英文 id
  // 必须全拼——`relic equip horn` 找不到 warHorn。）
  const bag = run.player.relics ?? [];
  const rid = bag.includes(id) ? id : (() => {
    const lower = String(id).toLowerCase();
    const idHits = bag.filter(r => r.toLowerCase() === lower || r.toLowerCase().startsWith(lower));
    const hits = [...new Set([...idHits, ...bag.filter(r => nameMatches(id, nameOf(r)))])];
    if (hits.length === 1) return hits[0];
    throw new Error(hits.length > 1
      ? `背包里有 ${hits.length} 个「${id}」——请用完整 id 指定：${hits.join(' / ')}`
      : `背包里没有「${id}」（背包：${bag.map(r => `${nameOf(r)}(${r})`).join(' / ') || '空'}）`);
  })();
  if (sub === 'equip') {
    equipRelic(run, rid);
    S.lastOutcome = `装备遗物 ${nameOf(rid)}`;
  } else if (sub === 'unequip') {
    unequipRelic(run, rid);
    S.lastOutcome = `卸下遗物 ${nameOf(rid)}`;
  } else if (sub === 'use') {
    const before = run.player.hp;
    prepUseRelic(run, rid);
    S.lastOutcome = `使用遗物 ${nameOf(rid)}（HP ${before}→${run.player.hp}）`;
  } else {
    throw new Error(`未知遗物子命令：${sub}（equip|use|unequip）`);
  }
}

// ---- 阶段推进 ----
function execNext(S) {
  const run = S.run;
  const stage = run.gameStage;
  // 塔楼改制：prep 是楼层统一入口——房间类层用 next 进房（fight/auto 只用于战斗层）
  if (stage === 'prep') {
    const kind = roomOf(run, run.floor) ?? null;
    if (isRoomKind(kind)) {
      enterRoomFromPrep(run);
      S.roomDone = false; S.campNudged = false;
      S.lastOutcome = `进入房间（${kind}）：${roomOfKind(kind) === 'event' ? 'act choose <#> 选选项 ｜ act skip 跳过'
        : 'act <动作> 交互（help 看动作表）'}｜next 离开`;
      return;
    }
    throw new Error(`第 ${run.floor} 层是战斗层（${kind}）——用 fight/auto 开战，next 只用于房间层进房`);
  }
  if (stage === 'reward') { completeRewards(run); S.roomDone = false; S.lastOutcome = '奖励领取完成，前往下一层'; return; }
  if (stage === 'room') {
    // 训练必做且先于篝火（2026-09-18 改版）：没开局 / 尾款未清不许离场（GUI 义务门同口径）
    if (run.currentRoom === 'campTraining' || run.currentRoom === 'training') {
      if (!run.roomData?.trained) throw new Error('训练是必做阶段：act train 开始训练（达标当场进阶），完成后才能离开');
      if (run.roomData?.pendingUpgrade) throw new Error('抓到的卡还欠升级：act upmode c|b 选模式，再 act up <构筑#> <卡名>');
    }
    // 老虎机安慰奖欠着不允许离场（真游戏：点继续前进每次都被吞去强制二选一，不能跳过）
    if (slotGiftDue(run)) throw new Error('老虎机的安慰奖还没领取：act gift <cola|chicken>');
    // 老虎机产出挂着不允许离场（R10-A 实报可直接 next 走掉；GUI 口径：继续前进压暗）
    if (run.slotPending) throw new Error('老虎机的产出还没处理：act claim 领取 / act drop 放弃');
    // 恶魔 roll 词条挂着不允许离房（GUI 同口径守卫）
    if (run.bank?.pendingRoll) throw new Error('恶魔 roll 的词条还没承受：先选一个词条');
    // 售货机卡包/遗物包三选一挂着不允许离场（GUI：点继续前进会被拉回货架）
    if (run.shopPending) throw new Error('卡包/遗物包还没选完：act shop claim <#>（-1 放弃）');
    // 营地休整软提示（对齐前端 campTraining.onContinue：第一次点继续只提示，再点一次才离房；
    // 训练未收尾时篝火锁定，不提示——那是硬门不是软提示）
    // ⚠ 必须作为**成功动作**入档而非抛错：replay 全量重放只重演入档动作——抛错不入档，
    // 重放时「第二次 next」会退化成「第一次」被再拦一次（行为漂移）
    if (run.currentRoom === 'campTraining' && !run.roomData?.campUsed && !campLocked(run) && !S.campNudged) {
      S.campNudged = true;
      S.lastOutcome = '🔥 还没在火边歇过呢（营地休整未用：act rest 恢复约 35% 生命；再 next 一次直接离房）';
      return;
    }
  // 塔楼改制：挑战事件选打 → completeRoom 切战斗；购物事件选店 → 房内换房——
  // 离房动作统一走 completeRoom，按落点改写回执指路
  completeRoom(run); S.roomDone = false; S.campNudged = false;
  if (run.gameStage === 'battle') {
    S.lastOutcome = '⚔ 挑战成立——进入战斗（fight/auto 开打）';
  } else if (run.currentRoom === 'shop') {
    S.roomDone = false;
    S.lastOutcome = '🛒 本层切换为商店房：act shop buy <#> ｜ act spin 拉杆 ｜ act bank 存取 ｜ next 离开';
  } else if (run.currentRoom === 'campRest') {
    S.roomDone = false;
    S.lastOutcome = '🔥 本层切换为篝火营地：act rest 休整（恢复 35% 生命）｜next 直接离开（不能训练）';
  } else {
    S.lastOutcome = '离开房间';
  }
  return;
}
  throw new Error(`当前阶段无需 next（${stageCn(stage)}）`);
}
