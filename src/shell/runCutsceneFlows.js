// 「幕间流」域——随机事件幕间 + 进阶幕间，
// 都是「切幕 → 对话 + 选项 → 同步结算 → 结果页 → 切幕出场」的同构流。
// 故事模式将来的章节剧情/古尔帕斯初见对话等新幕间也落在这里。
//
// 由 runController 构造（`createRunCutsceneFlows(ctx)`），ctx 里的引用一律**晚绑定**
// （与 runShowcase/runMachines 同律）：notify()/setRoomScenePending() 以及 lifecycle 里的
// 生命周期动作在构造之后才初始化（swapRoomToMap/exitSceneAfterCutscene 定义在下方），
// 箭头闭包捕获词法绑定，运行期才取值，初始化顺序安全。
// lifecycle 是 runController 注入的房间/舞台生命周期动作（黑幕中点的阶段迁移与换台）。
// 模块内的 core 调用（eventView/resolveEvent/chooseAscension/chooseAscensionAbility）见下方 import。

import { eventView, resolveEvent, defaultEventChoice } from '../core/run/rooms/event.js';
import {
  chooseAscension, LEINO_DIMENSIONS, ASCENSION_PLACEHOLDER, FIRST_ASCENSION_GRANT,
  chooseAscensionAbility,
} from '../core/run/ascension.js';
import { getAbilityDefinition } from '../core/abilities/registry.js';
import { getSkillDefinition } from '../core/skills/registry.js';
import { DIM_META } from '../stage/panels/index.js';
import { eventArtUrlNamed } from './overlay/eventArt.js';
import { duckWind } from './audio.js';
import { enqueueFlowInstruction } from './flowInstruction.js';

export function createRunCutsceneFlows(ctx) {
  const { run, runCtx, runPresenter, cutscene, showcase, lifecycle, dedicatedSequencer } = ctx;
  // ctx.notify() 晚绑定；ctx.setRoomScenePending(v) 晚绑定

  // ---- 随机事件（**不做 3D 场景，也不走 UI 面板**）----
  // 事件 = 对话 + 选项 + 逻辑：进房即播一段**幕间**——背景 CG（占位美术，见 overlay/eventArt.js）
  // + 普通对话 → 摆出选项（`cutscene` 的 dialogue step 原生支持 choices）→ 玩家选 → core 结算
  // → 接着播结果页 → **切幕**回塔楼（事件房没有场景舞台，一直在 MapStage 上）。
  // 进出都是幕间：进 = wipe step 后面的对话被"揭开"（切幕开始 → 事件画面就位 → 切幕结束
  // 才露出）；出 = sceneTransition（黑幕中点做阶段迁移 + 刷新塔楼）。
  // `triggerEvent` 保留为**幂等入口**（面板安全阀/测试可用）：已在播或已结算则什么都不做。
  const eventEntryOk = () => run.gameStage === 'room' && run.currentRoom === 'event'
    && !run.roomData?.eventResolved;
  function playEventScene() {
    return enqueueFlowInstruction(dedicatedSequencer, {
      tag: 'event-flow', meta: { event: 'room:event-flow' },
      entryOk: eventEntryOk,
      play: playEventSceneChain,
    });
  }
  async function playOneEvent() {
    const view = eventView(run, runCtx);      // 确定性抽事件（记进 roomData，重绘不重抽）
    const bg = eventArtUrlNamed(view.art ?? view.id, view.name);
    let res = null;
    await cutscene.play({
      steps: [
        { type: 'wipe' },                     // 幕间切幕：黑幕盖住 → 事件画面在幕后就位 → 揭开
        {
          type: 'dialogue', bg, keepBackdrop: true,
          pages: [
            ...view.pages,
            { speaker: view.name, text: view.prompt ?? '你要怎么做？', choices: view.choices },
          ],
          // 同步结算（选完即落账）：效果由事件内容**主动施加**（core/run/runEffects.js），
          // 这里拿到的只有结果页与一份"发生了什么"的流水——Shell 不解释效果。
          onChoice: (id) => { res = resolveEvent(run, id, runCtx); },
        },
      ],
    });
    ctx.notify();                             // 金币/生命变化先反映到塔楼状态栏
    if (!res) { cutscene.dropBackdrop(); return false; }                   // 没选就退出（异常路径：不结算也不离房）
    if (res.pages.length) await cutscene.play({ steps: [{ type: 'dialogue', bg, keepBackdrop: true, pages: res.pages }] });
    return true;
  }
  async function playEventSceneChain(done) {
    try {
      duckWind(0);   // 事件房不算塔楼层：幕间期间风声压暗（finally 恢复，正常/异常出口同覆盖）
      // 同层可先遇路口再进神龛。沿用一次输入闸与风声包络，切换事件不爬楼。
      const visited = new Set();
      while (eventEntryOk()) {
        if (!await playOneEvent()) return false;
        visited.add(run.roomData.eventId);
        const next = run.roomData.pendingOutcome?.event;
        if (!next) break;
        if (visited.has(next)) throw new Error('同层事件循环：' + next);
        // 纸飞机从本层窗户飞出去。短暂揭幕让地图可见，仍在事件输入闸内，
        // 不提前晋层，也不让随后排队的获得特写挡住飞机。
        const flight = run.roomData.pendingOutcome?.replyFlight;
        if (flight && lifecycle.playReplyFlight) {
          ctx.setRoomScenePending(true);
          await lifecycle.exitSceneAfterCutscene();
          try { await lifecycle.playReplyFlight(flight); }
          catch (err) { console.warn('[event] 回信演出中断', err); }
        }
        lifecycle.completeRoom();
        ctx.notify();
      }
      // 事件结局出口：挑战选打 → 一拍切幕直入战斗（楼层未推进、无爬升拍）；
      // 购物选店 → 换房直切商店房场景。两者都不回塔楼绕圈。
      const outcome = run.roomData?.pendingOutcome ?? null;
      if (outcome?.battle) { lifecycle.enterOutcomeBattle(); return true; }
      if (outcome?.room) { lifecycle.enterOutcomeRoom(() => lifecycle.completeRoom()); return true; }
      // 退出切幕（cutscene 回塔楼本质上和场景切换没区别）：
      // 黑幕盖住 → 阶段迁移 + 塔楼刷新 → 揭幕；获得演出排在揭幕之后（不然会被黑幕吞掉半截）。
      // completeRoom 在此推进楼层 → 揭幕即排相机爬升（事件房不换台，swapRoomToMap 摸不到这里）。
      // notify 由 transitionStage 中点纪律统一补（beforeSwap 内不手放——同拍双发纯冗余）
      await lifecycle.exitSceneAfterCutscene(() => {
        lifecycle.completeRoom();
        lifecycle.arriveMapFloor();
      });
      showcase.flushRunPresentations();          // 揭幕后播"到手那一拍"（内容在选中的那一拍声明的）
      return true;
    } catch (err) {
      // 兜底：幕间出问题也不能把玩家卡在事件房里（用默认选项结算后离房）
      cutscene.dropBackdrop();
      console.warn('[event]', err?.message ?? err);
      try {
        if (!run.roomData?.eventResolved) resolveEvent(run, defaultEventChoice(run), runCtx);
        if (run.gameStage === 'room') lifecycle.completeRoom();
        // 结局出口的兜底同口径：切战斗 / 换商店房（completeRoom 已把阶段翻过去）
        if (run.gameStage === 'battle') lifecycle.enterOutcomeBattle();
        else if (run.gameStage === 'room' && ['shop', 'campRest'].includes(run.currentRoom)) lifecycle.enterOutcomeRoom();
        lifecycle.arriveMapFloor();   // 兜底离房若推进了楼层，同样补爬升（幂等）
      } catch { /* 已经结算过/已离房：忽略 */ }
      runPresenter.clear();                     // 异常路径不补演出
      ctx.notify();
      return false;
    } finally {
      done();
      duckWind(1);   // 出事件房（含切幕出场/兜底离房）即恢复塔楼风声
      ctx.setRoomScenePending(false);
      // 未结算就退出（异常/无选择）→ 事件房还在：把面板（安全阀）还给塔楼层，别让玩家卡死
      if (run.gameStage === 'room' && run.currentRoom === 'event') ctx.notify();
    }
  }
  /** 面板安全阀 / 测试入口（正常路径由进房自动触发）。 */
  function triggerEvent() { void playEventScene(); }
  function leaveEvent() {
    if (run.gameStage !== 'room') return;
    lifecycle.completeRoom();
    ctx.notify();
  }

  // ---- ascension（**进阶 = cutscene + dialogue**）----
  // 形态：训练达标离开营地房 → 与房间迁移**同一段切幕**（黑幕中点迁移 + 换台，揭幕揭开的就是
  // 进阶对话）→ 旁白 + 「择维度」选项（对话选项，非面板）→ 结果页 → （首次 0→1）九选三面板收尾
  // → 结束时切幕回塔楼。美术：占位 CG，真素材丢 `src/assets/images/events/ascension.webp` 自动顶替。

  /** 进阶选项（对话 choices）：所有可选维度 + 跳过（改记 1 点体修等级）。 */
  const ascensionChoices = () => [
    ...LEINO_DIMENSIONS.map((id) => {
      const meta = DIM_META[id] ?? { label: id };
      return {
        id,
        label: meta.label,
        hint: `突破${meta.label}`,
      };
    }),
    { id: 'skip', label: '锻炼身体（生命上限 +3，移除一张卡牌）', hint: '' },
  ];
  /** 选择之后的结果页（一句话确认，数字读实时 run；首次 0→1 顺带宣告获赠内容）。 */
  const ascensionResultPage = (id) => {
    if (id === 'skip') {
      return { speaker: '旁白', text: `（体能锻炼中，你排除了杂念。）` };
    }
    let text = `（${(DIM_META[id] ?? {}).label ?? id} 突破至 ${run.player.leino?.[id] ?? 0} 级：`
      + `生命回复 ${ASCENSION_PLACEHOLDER.healAmount} 点，魏启上限 +${ASCENSION_PLACEHOLDER.manaGain}。`;
    // 首次点亮该维度：宣告体系赠礼（基石卡直入牌组 + 体系能力）
    if (run.player.leino?.[id] === 1) {
      const g = FIRST_ASCENSION_GRANT[id];
      if (g) {
        const names = (g.cards ?? []).map(cid => getSkillDefinition(cid)?.name ?? cid).join('、');
        const abilityName = g.ability ? (getAbilityDefinition(g.ability)?.name ?? g.ability) : null;
        text += `初次点亮——${names} 直入牌组`
          + (abilityName ? `，并获得体系能力「${abilityName}」。` : '。');
      }
    }
    return { speaker: '旁白', text: text + '）' };
  };

  /**
   * 能力授予幕间（精英/大师能力）：进阶结算挂起 ascensionOffer 时播。
   * 选项 = 候选能力（【精英】/【大师】前缀 + 名字与描述）+ 「暂且不取」；
   * 选定即 chooseAscensionAbility 同步结算（null = 跳过，能力池下次进阶还会再出）。
   */
  async function playAbilityOfferScene(bg) {
    if (!run.ascensionOffer?.length) return false;
    let picked = null;
    const options = run.ascensionOffer.map((id) => {
      const def = getAbilityDefinition(id);
      const tag = def.grade === 'master' ? '大师' : '精英';
      return { id, label: `【${tag}】${def.name}——${def.description}`, hint: '' };
    });
    options.push({ id: 'skip', label: '不是现在', hint: '跳过能力获取' });
    await cutscene.play({
      steps: [{
        type: 'dialogue', bg, keepBackdrop: true,
        pages: [
          { speaker: '旁白', text: '选择一项能力', choices: options },
        ],
        onChoice: (id) => { picked = id; },
      }],
    });
    chooseAscensionAbility(run, picked && picked !== 'skip' ? picked : null);
    ctx.notify();
    if (picked && picked !== 'skip') {
      const def = getAbilityDefinition(picked);
      await cutscene.play({
        steps: [{
          type: 'dialogue', bg, keepBackdrop: true,
          pages: [{ speaker: '旁白', text: `（你掌控了 ${def.name}）` }],
        }],
      });
    }
    return true;
  }

  /**
   * 播进阶幕间。
   * @param fromRoom true = 从营地房直接接棒（黑幕中点做 completeRoom + 换台）；
   *                 false = 已在 ascension 阶段（调试/兜底）只做转场。
   */
  function playAscensionScene({ fromRoom = false, strike } = {}) {
    // fromRoom：调用时阶段仍是 'room'（迁移在黑幕中点做）——所以守卫按来源分流
    const entryOk = fromRoom
      ? () => run.gameStage === 'room'
      : () => run.gameStage === 'ascension';
    return enqueueFlowInstruction(dedicatedSequencer, {
      tag: 'ascension-flow', meta: { event: 'room:ascension-flow' },
      entryOk,
      play: async (done) => {
        if (strike) await strike;
        if (!entryOk()) { done(); return; }
        return playAscensionSceneChain(done, { fromRoom });
      },
    });
  }
  async function playAscensionSceneChain(done, { fromRoom = false } = {}) {
    try {
      const bg = eventArtUrlNamed('ascension', '进阶');
      let picked = null;
      await cutscene.play({
        steps: [
          {
            type: 'wipe',
            // 从房间来：全黑中点做阶段迁移 + 换台（房间→塔楼），揭幕揭开的就是进阶对话。
            // 【单一入口豁免（成文）】这是**内容幕间**的 wipe step——对话内容依赖剧本的
            // nextBox 机制在幕后就位，transitionStage（sceneTransition 形状）表达不了；
            // 豁免代价自理：atCover 首拍手动 dismissModals（transitionStage 的中点
            // 清算这里没有）+ notify 由 completeRoomSwapToMap 自带
            atCover: fromRoom ? () => { ctx.dismissModals?.(); lifecycle.completeRoomSwapToMap(); } : undefined,
          },
          {
            type: 'dialogue', bg, keepBackdrop: true,
            pages: [
              { speaker: '旁白', text: '塔层的灵力在此汇聚，你灵脉内的火种轻轻跳动。' },
              { speaker: '旁白', text: '选择一个灵脉进行突破，或者把时间留给体能训练。', choices: ascensionChoices() },
            ],
            onChoice: (id) => {
              picked = id;
              chooseAscension(run, id === 'skip' ? null : id);   // 同步结算（恢复/魏启上限/首解锁赠礼）
              ctx.notify();
            },
          },
        ],
      });
      if (!picked) { cutscene.dropBackdrop(); return false; }                      // 未选择（异常路径）：留在 ascension 阶段
      await ascensionTail(picked);
      return true;
    } finally {
      done();
    }
  }

  /**
   * 进阶结算后的**共享收尾**（场景对话路径与面板应答路径同一段——任何进阶出口的
   * 节拍与美术一致）：结果页 → 能力授予（挂起时）→ 切幕回塔楼（揭幕即相机爬升）→
   * （跳过）删卡反哺：揭幕后就地弹全屏删卡（即时化——放弃即作废，机会不留存）。
   */
  async function ascensionTail(picked) {
    const bg = eventArtUrlNamed('ascension', '进阶');
    await cutscene.play({ steps: [{ type: 'dialogue', bg, keepBackdrop: true, pages: [ascensionResultPage(picked)] }] });
    if (run.ascensionOffer?.length) await playAbilityOfferScene(bg); // 精英/大师能力授予
    // 进阶选择（onChoice）里 advanceFloor 已把楼层推上——退出揭幕即排相机爬升
    await lifecycle.exitSceneAfterCutscene(() => lifecycle.arriveMapFloor());   // 进阶结束 → 切幕回塔楼
    if (picked === 'skip') void ctx.playBossRemoveNow();
  }

  /**
   * 面板应答路径（ascension 阶段的正路应答——维度按钮/跳过，非幕间再入）：core 结算
   * 同拍落账，收尾链 = 'ascension-finish' 流程指令，与场景路径共享 ascensionTail。
   * 退出 'all'：尾段还要往同一队列排 cutscene 步骤与切幕（退出 'self' 会互等死锁）。
   */
  function finishAscension(dimension) {
    if (run.gameStage !== 'ascension') return;
    chooseAscension(run, dimension);
    ctx.notify();
    enqueueFlowInstruction(dedicatedSequencer, {
      tag: 'ascension-finish', meta: { event: 'room:ascension-finish' },
      entryOk: () => run.gameStage !== 'ascension',   // 已结算翻篇（迟到排队的重入自灭）
      play: async (done) => {
        try { await ascensionTail(dimension == null ? 'skip' : dimension); }
        finally { done(); }
      },
    });
  }
  /** 面板兜底路径（正常由 playAscensionScene 的对话选项走）：选了维度后同样走共享收尾。 */
  function chooseAscensionDimension(dimension) {
    finishAscension(dimension);
  }
  // 跳过进阶：不选灵脉，改记 1 点隐藏体修等级（故事模式暗线）
  function skipAscension() {
    finishAscension(null);
  }

  return {
    playEventScene, triggerEvent, leaveEvent,
    playAscensionScene,
    intents: {
      triggerEvent: () => triggerEvent(),
      chooseAscensionDimension: (i) => chooseAscensionDimension(i.dimension),
      skipAscension: () => skipAscension(),
    },
  };
}
