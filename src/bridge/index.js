import mitt from 'mitt';
import { createBattle, startBattle, isBattleFinished } from '../core/flow/battle.js';
import AnimationSequencer from '../core/anim/sequencer.js';
import { createBridgePresenter } from './presenter.js';
import { createStateSync } from './stateSync.js';
import { projectBattle, projectCardFull, projectHandCard } from './projection.js';
import { createIntents } from './intents.js';
import { createInteractionHandler } from './interactionHandler.js';
import { EventNames } from './events.js';

// Bridge 装配：把 Core 战斗接到协议事件流上。
//   const bridge = createBridge({ runState, enemies, seed, config });
//   bridge.backendBus.on(EventNames.STATE_DIRTY, render);
//   bridge.frontendBus.on(EventNames.ANIM_DAMAGE, playDamageTween);
//   bridge.start();
// 组成：两条总线 + 动画队列 + presenter 翻译层 + 状态投影（标脏+拉取）
//      + 意图层 + 结算期输入仲裁。
// frontendBus/sequencer 可注入：Shell 传入战斗专用的实例；缺省自建（headless/测试）。
export function createBridge({
  runState, enemies = [], allies = [], seed = 1, config = {},
  frontendBus: injectedFrontendBus = null, sequencer: injectedSequencer = null,
} = {}) {
  const backendBus = mitt();
  const frontendBus = injectedFrontendBus ?? mitt();
  const sequencer = injectedSequencer
    ?? new AnimationSequencer({ bus: frontendBus, finishedEvent: EventNames.ANIMATION_INSTRUCTION_FINISHED });

  let dirty = true;
  let cachedProjection = null;
  // 显示状态兜底（调度器见 stateSync.js，与直播守护进程共用同一份）：
  // 每次标脏都记下来，队列排空时（或 tick 末）补一次 syncState——Core 存在不经
  // presenter 的变更（意图/应答/轮转变更），保证前端显示状态在动画队列排空时必定
  // 追上后端，不会滞留。前向引用：presenter 在本文件下方装配。
  let presenter = null;
  const stateSync = createStateSync({
    sequencer,
    getPresenter: () => presenter,
    onDirty: () => {
      dirty = true;
      backendBus.emit(EventNames.STATE_DIRTY);
    },
  });
  const { markDirty, syncIfIdle } = stateSync;

  // 状态投影：标脏后重算，否则走缓存（前端按需拉取，不订阅 Core）。
  // seq = 显示时刻序号：投影每次重算都是一个新时刻（单调递增）。消费端
  // （BattleStage）据此丢弃"早于已应用时刻"的历史快照——幕间预载已把显示
  // 状态推到现在时，队列随后重放的更早 sync 节拍不得把显示状态倒回去。
  let snapshotSeq = 0;
  const getProjection = () => {
    interaction.sync();
    if (dirty) {
      cachedProjection = projectBattle(battle);
      cachedProjection.seq = ++snapshotSeq;
      dirty = false;
    }
    return cachedProjection;
  };

  // 前向引用：presenter 的 requestInput 要打到 interactionHandler，
  // 而 interactionHandler 需要 battle——用壳函数解环。
  const interactionRef = { current: null };
  presenter = createBridgePresenter({
    sequencer, frontendBus, backendBus, markDirty,
    getSnapshot: () => { // sync 节拍入队时拉取最新投影作快照；一次快照覆盖此前全部变更
      stateSync.clearDirty();
      return getProjection();
    },
    onRequestInput: (request) => interactionRef.current?.handleRequest(request),
    // 造牌入库演出的牌面视图：造出的卡尚不在任何显示区，Stage 无法经投影反查，
    // 由 presenter 代为投影（battle 为同作用域 const，调用时已初始化）
    projectCard: (rt) => projectCardFull(battle, rt),
  });

  const battle = createBattle({ runState, enemies, allies, seed, config, presenter });
  const interaction = createInteractionHandler({ battle });
  interactionRef.current = interaction;
  const intents = createIntents(battle);

  // 投影缓存兜底：Core 存在不经 presenter 的状态迁移（如 UseSkill 收尾的 zone 迁移），
  // presenter 的 markDirty 覆盖不到。意图/应答是全部变更的统一入口，
  // 每次调用返回后强制标脏，保证下一次 getProjection 重算（中途标脏仍靠 presenter）。
  const rawIntents = intents;
  for (const key of Object.keys(rawIntents)) {
    if (typeof rawIntents[key] !== 'function' || key.startsWith('can')) continue;
    const fn = rawIntents[key];
    rawIntents[key] = (...args) => {
      const r = fn(...args);
      // 终局后不再补同步：此刻 battleEnd 的最终 sync 已入队，再标脏只会在
      // 战后某条指令 finish 时追加一条 straggler sync——战败路径战场舞台已被
      // 结算屏拆掉，无人回执，只能被保险丝强杀并污染 timeoutCount
      if (isBattleFinished(battle)) return r;
      markDirty();
      syncIfIdle(); // 无节拍覆盖的意图变更（队列空闲时）立即追上显示状态
      return r;
    };
  }
  const rawRespond = interaction.respond.bind(interaction);
  interaction.respond = (...args) => {
    const r = rawRespond(...args);
    if (!isBattleFinished(battle)) {
      markDirty();
      syncIfIdle();
    }
    return r;
  };

  // 注入的总线会跨战斗复用。只退订本桥的排空检查，调度器的回执仍归宿主管理。
  frontendBus.on(EventNames.ANIMATION_INSTRUCTION_FINISHED, syncIfIdle);
  return {
    battle,
    backendBus,
    frontendBus,
    sequencer,
    intents,
    interaction,
    // 标脏/补同步（暴露：调试面板在战斗内改 run 级字段后，投影需要
    // 一次显式补同步——run 级 notify 触不到战斗侧的脏标记链）
    markDirty,
    syncIfIdle,
    dispose() {
      frontendBus.off(EventNames.ANIMATION_INSTRUCTION_FINISHED, syncIfIdle);
      stateSync.dispose();
    },

    start() {
      startBattle(battle);
      markDirty();
    },

    isFinished: () => isBattleFinished(battle),

    getProjection,

    // 单张手牌按指定目标重投影（瞄准/拖牌掠过敌人时的卡面预览）：只读干跑，
    // 不改战斗状态、不标脏。卡不在手牌或目标不在场 → null
    previewCard: (uniqueID, targetUniqueID = null) => {
      const { zones, enemies, allies } = battle.battleState;
      const rt = zones.hand.find(c => c.uniqueID === uniqueID);
      if (!rt) return null;
      const target = targetUniqueID == null ? null
        : [...enemies, ...allies].find(u => u.uniqueID === targetUniqueID) ?? null;
      return projectHandCard(battle, rt, target);
    },
  };
}

export { EventNames };
