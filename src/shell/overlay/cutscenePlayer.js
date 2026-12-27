import { reactive } from 'vue';
import mitt from 'mitt';
import { isBossFloor } from '../../core/run/runFlow.js';
import { CUTSCENE_SCRIPTS } from './scripts.js';
import { AnimationSequencer } from '../../core/anim/sequencer.js';
import { createSceneWipe, SCENE_TRANSITION_MS } from './sceneWipe.js';
import { getScript } from '../../stage/fx/scripts/index.js';

// CutscenePlayer（Shell 层）：cutscene 分步时间轴播放器。
// 剧本 step 编译为 sequencer 指令（默认严格串行），与房间/塔楼演出共用 run 级
// 同一时钟——跨层定序无需额外协调。
// 由游戏流程手动驱动（runController 在进出战斗等节点显式调用），不自动订阅 run 事件。
//
// **切幕器与内容播放器分离**：
//   黑幕（wipe）不画在本播放器的 overlay 里，而由独立的 `sceneWipe` 状态机 +
//   `SceneWipeOverlay.vue` 渲染（自占一层，z 压过内容层）。原因：黑幕的**目的地可以是
//   任何东西**——3D 舞台，也可以是一段 cutscene 内容；同层时"切到 cutscene"会退化成
//   "黑幕播完 → 内容才挂上（突然蹦出来）"。
//   wipe step 在**全黑中点**调用下一步的 `preStage()`（内容层在黑幕之下就位），
//   于是揭幕揭开的就是目的地本身：切幕开始 → 目的地就位 → 切幕结束。
//
// step 词汇表（可组合，可继续扩展新类型；每类 = 一种指令编译方式）：
//   { type:'fade', to:0|1, ms }        全屏颜色层渐变（to=1 渐黑 / to=0 渐亮）——定时指令
//   { type:'wipe', coverMs, revealMs, holdMs?,
//     direction?, atCover? }           幕间切幕：黑幕扫过，全黑中点执行 atCover——
//                                      atCover 可返回 Promise（战场预载）：黑幕保持到
//                                      兑现才 reveal；holdMs = 揭幕前的额外黑幕停留。
//                                      同时把**下一步的内容**就位（见上）——wipe 后面
//                                      跟的内容会被"揭开"而不是"事后蹦出"
//   { type:'image', src, fadeInMs?,
//     holdMs?, fadeOutMs? }            CG/插图：淡入 → 停留 → 淡出——定时指令
//   { type:'dialogue', pages }         对话：人工闸门指令（点击翻页，末页回执开闸）
//                                      page 可带 `choices: [{ id, label, hint?, disabled? }]`
//                                      ——该页不靠点击推进，必须 `choose(id)`（见下）
//   { type:'call', fn }                瞬时回调（换舞台/改流程状态等副作用）——自完结指令
//   { type:'fx', script, args?,
//     fireAndForget? }                 fx 剧本（fx/scripts 注册表 id）：在当前活动舞台的
//                                      fxServices 上跑协程（3D 走位/运镜/道具交互）——
//                                      默认阻塞（剧本收尾才推进）；fireAndForget 起播即推进。
//                                      未知 id / 无活动舞台 → 告警并即收（前向兼容铁律）
//
// **带选项的对话**：
//   step = { type:'dialogue', pages:[{ speaker, text, choices }], onChoice?(id) }
//   · 有 choices 的页：overlay 渲染按钮，点按钮 → player.choose(id)（点背板无效）
//   · 选完 → 回执开闸（与翻页共用同一道闸门），选择同时写进 state.lastChoice
//   · 调用方 await player.play({ steps:[…] }) 后经 onChoice / 闭包变量读结果
//   · 选项内容由**调用方按可用内容动态拼**（如"没有可粉碎的卡就不给卡牌选项"）——
//     层里不做游戏判定，只负责"把选项摆出来并把人选的那个交回去"
//
// 阻塞语义：mode !== 'idle' 期间 CutsceneOverlay 全屏吸收一切交互；切幕期间由
// SceneWipeOverlay 吸收（z 更高）。阻塞流程 = 流程侧 await play()/sceneTransition()
// 后再发下一个 run intent。
export { SCENE_TRANSITION_MS };

// 完成回执协议：与 bridge 层同事件名（sequencer 构造注入的 run 级实例已用同名）
const FINISH_EVENT = 'animation-instruction-finished';

// 剧本触发规则表：供流程侧查询"此刻该播什么"（手动播放的判定依据）。
// 正式剧本按此扩展；played flag 保证每条只播一次。
// 故事模式专属：现有剧本均含剧情对话；肉鸽模式不命中任何触发（战斗内瑞米机制不受影响）。
export const CUTSCENE_TRIGGERS = Object.freeze([
  { id: 'opening', when: ({ stage, floor, storyMode = true }) => storyMode && stage === 'prep' && floor === 1 },
  { id: 'preBoss', when: ({ stage, floor, storyMode = true }) => storyMode && stage === 'prep' && isBossFloor(floor) },
  { id: 'postBoss', when: ({ stage, floor, storyMode = true }) => storyMode && stage === 'reward' && isBossFloor(floor) },
]);

/**
 * @param {object} options
 *   sleep: (ms) => Promise（测试注入；缺省 setTimeout）
 *   sequencer: run 级共享指令队列（缺省自建独立实例——单测/独立使用）
 *   wipe: 幕间切幕器（`createSceneWipe()`；缺省自建——独立使用时也自洽）。
 *         宿主（runController）传共享实例，overlay 才能渲染到同一份状态。
 *   getFxServices: () => fxServices|null（'fx' step 的舞台服务来源——宿主传
 *         「当前活动舞台的 fxServices()」；null = 无活动舞台，fx step 告警即收）
 */
export function createCutscenePlayer({ sleep = null, sequencer = null, wipe = null, getFxServices = null } = {}) {
  const wait = sleep || ((ms) => new Promise(r => setTimeout(r, ms)));
  const seq = sequencer || new AnimationSequencer({ bus: mitt(), finishedEvent: FINISH_EVENT });
  const wipeCtl = wipe ?? createSceneWipe();
  const state = reactive({
    mode: 'idle',      // idle | playing
    script: null,      // 正在播放的剧本 { id?, steps }
    step: null,        // 当前 step（overlay 据此渲染）
    pageIndex: 0,      // dialogue step 页码
    phase: null,       // 多阶段 step 的子阶段：wipe=enter|cover|reveal；image=fadeIn|hold|fadeOut
    lastChoice: null,  // 最近一次带选项对话的选择 id（调用方也可走 step.onChoice 读）
    flags: {},         // 剧情 flag 状态机（played 标记；未来分支状态扩展位）
  });
  const scripts = new Map(CUTSCENE_SCRIPTS.map(s => [s.id, s]));
  let gate = null;         // dialogue 闸门：{ id, emit }（advance 末页时回执开闸）
  let activeScripts = 0;   // 在播/在排的剧本数（mode 语义只看 cutscene 自己，与队列中
                           // 其他层指令无关——共享队列后按 pendingCount 判断会被战斗
                           // 指令卡住，mode 永不回 idle 导致 overlay 常驻阻塞交互）

  // 最近一次"有画面"的 step（fade/image/dialogue）——**退出切幕**要带着它一起盖：
  // 黑幕没盖满之前，屏幕上必须留着上一拍的画面（否则事件结果页播完会先露出背后
  // 的塔楼、然后才起幕）。由 `sceneTransition` 一次性取走（见 takeLastContent）。
  // 保鲜期只到所属剧本落幕的那个任务结束（尾闸里 setTimeout(0) 失效化）：紧随的转场
  // 在同一微任务链里取走它；玩家中途操作过别的界面后，旧内容不许再被当 hold 摆回屏上。
  // `play()` 开头也会清掉，保证一部新剧本不会继承上一部的残留。
  let lastContent = null;   // { script, step }——script 引用必须随行：转场 hold 接手时
  // 原样恢复 state.script，否则 .box 的 key（state.script）变 null → 对话框整体重挂，
  // 入场动画重放 = 事件末页"第二次出现"
  const beginStep = (script, step) => {
    state.script = script; state.step = step; state.phase = null;
    if (step?.type !== 'wipe') lastContent = { script, step };
  };
  /** 取走"刚播完、还没被转场接走"的那一拍内容（取走即清）。 */
  const takeLastContent = () => { const s = lastContent; lastContent = null; return s; };

  function clearStep() {
    state.mode = 'idle';
    state.script = null;
    state.step = null;
    state.phase = null;
  }

  // 宿主 cancelAll 会直接移除剧本尾闸，不能再靠它回 idle。还在等计时器或素材的
  // 旧步骤也不能在新剧本上落幕、改阶段或切舞台。保留本局已读标记。
  let generation = 0;
  function resetAfterCancel() {
    generation++;
    activeScripts = 0;
    gate = lastContent = null;
    wipeCtl.end();
    clearStep();
  }

  // ---- step → 指令编译（时长型走 wait 分段 + 回执；dialogue 等人工闸门） ----
  // nextBox: 一个可变盒子，最终装着**下一步的编译结果**（play() 编译完才填）。
  // 只有 wipe 用它——见 'wipe' 分支的"目的地就位"。
  //
  // 每个内容类 step 都可给 `preStage()`：**在黑幕之下把这一步先摆出来**（不推进时间轴、
  // 不开闸），于是揭幕揭开的就是这一步的画面。与 start 的差异：preStage 不做"落位一帧
  // 再起过渡/开闸"这类只该发生一次的事——它是幂等的"摆好姿势"。
  function compileStep(script, step, nextBox = null) {
    const current = generation;
    const cancelled = () => current !== generation;
    switch (step.type) {
      case 'fade':
        return {
          durationMs: (step.ms ?? 0) + 2000, // 保险丝（前端不回执时兜底推进）
          preStage() { beginStep(script, step); },
          async start({ id, emit }) {
            beginStep(script, step);
            await wait(step.ms ?? 0);
            emit(FINISH_EVENT, { id });
          },
        };
      case 'wipe': {
        const coverMs = step.coverMs ?? SCENE_TRANSITION_MS.cover;
        const revealMs = step.revealMs ?? SCENE_TRANSITION_MS.reveal;
        const holdMs = step.holdMs ?? 0;
        return {
          // 保险丝覆盖预载等待（atCover Promise 最长约 6s 兜底）+ 揭幕
          durationMs: coverMs + revealMs + holdMs + 8000,
          async start({ id, emit }) {
            // ★ 黑幕盖满之前**留着上一拍的画面**：`hold` 是本幕要一起盖住的内容
            //   （`sceneTransition` 从刚播完的剧本里取来的）；没有就什么都不显示（面板路径、
            //   战斗→塔楼）。撤内容/换内容的时机在**全黑中点**——玩家看不到这次切换。
            //   一上来就 beginStep 会让内容先消失、露出背景，黑幕之后才盖上来（节拍错位）。
            if (step.hold) {
              // 接手即原样复辟（含 script 引用）：key 不变 = Vue 不重挂、入场动画不重放
              state.script = step.hold.script ?? null;
              state.step = step.hold.step;
              state.phase = null;
            }
            wipeCtl.begin({ coverMs, revealMs });   // 黑幕由独立切幕层渲染（不在本 overlay 里）
            await wait(16);         // 让屏外初始 transform 渲染一帧，再起过渡
            if (cancelled()) return;
            wipeCtl.toCover();
            await wait(coverMs);
            if (cancelled()) return;
            beginStep(script, step);   // 全黑：现在才把这一拍摆上台面（内容在黑幕之下切换）
            // ★ 全黑中点：换景/预载/目的地就位。
            //   · atCover 可返回 Promise（战场预载就绪信号）——黑幕保持到兑现才揭幕；
            //   · 下一步的内容在这里**就位**（内容层在黑幕之下渲染），于是揭幕揭开的
            //     就是目的地本身——"切幕开始 → 目的地就位 → 切幕结束"。
            await step.atCover?.();
            if (cancelled()) return;
            nextBox?.c?.preStage?.();
            if (holdMs > 0) await wait(holdMs); // 揭幕前的额外黑幕停留
            if (cancelled()) return;
            wipeCtl.reveal();
            await wait(revealMs);
            // 幕布移出屏外后留一帧余量再卸层（CSS 过渡在合成器上可能比定时器晚一拍，
            // 早卸会看到黑幕被"切断"）；这点延迟不影响任何节拍
            await wait(80);
            if (cancelled()) return;
            wipeCtl.end();
            emit(FINISH_EVENT, { id });
          },
        };
      }
      case 'image': {
        const fadeInMs = step.fadeInMs ?? 400;
        const holdMs = step.holdMs ?? 1200;
        const fadeOutMs = step.fadeOutMs ?? 400;
        return {
          durationMs: fadeInMs + holdMs + fadeOutMs + 2000,
          // 幕后就位：以 opacity 0 落位（揭幕揭开的是黑，随后自己淡入——不会闪一下再淡出）
          preStage() { beginStep(script, step); state.phase = 'enter'; },
          async start({ id, emit }) {
            beginStep(script, step);
            state.phase = 'enter';  // 先以 opacity 0 落位一帧，再起淡入过渡
            await wait(16);
            if (cancelled()) return;
            state.phase = 'fadeIn';
            await wait(fadeInMs);
            if (cancelled()) return;
            state.phase = 'hold';
            await wait(holdMs);
            if (cancelled()) return;
            state.phase = 'fadeOut';
            await wait(fadeOutMs);
            emit(FINISH_EVENT, { id });
          },
        };
      }
      case 'dialogue':
        return {
          durationMs: Infinity, // 人工闸门：只由点击推进，无超时强杀
          // 幕后就位：对话框直接可读（揭幕揭开的就是这一页）。不开闸——闸门只在
          // start 时开，所以揭幕期间点它不会误翻页（gate 为 null）。
          preStage() { beginStep(script, step); state.pageIndex = 0; },
          start({ id, emit }) {
            beginStep(script, step);
            state.pageIndex = 0;
            gate = { id, emit };
          },
        };
      case 'call':
        return {
          durationMs: 0,
          start({ id, emit }) {
            step.fn?.();
            emit(FINISH_EVENT, { id }); // 瞬时副作用即回执（同步泵起下一步）
          },
        };
      case 'fx':
        return {
          // 保险丝：与 ANIM_SCRIPT 同量级（15000）+ 余量；fireAndForget 不需要长保险丝
          durationMs: step.fireAndForget ? 2000 : (step.timeoutMs ?? 15000) + 2000,
          async start({ id, emit }) {
            const fn = getScript(step.script);
            const services = getFxServices?.() ?? null;
            if (!fn || !services) {
              console.warn(`[cutscene/fx] 剧本不执行（静默收拍）：${step.script}（${!fn ? '未知 id' : '无活动舞台'}）`);
              emit(FINISH_EVENT, { id });
              return;
            }
            // 剧本签名与 ANIM_SCRIPT 节拍同构：{ ctx, args, ...fxServices }——
            // cast/camera/notify/particles 等服务由活动舞台门面供给
            const h = services.runScript((ctx) => fn({ ctx, args: step.args ?? {}, ...services }));
            if (step.fireAndForget) { emit(FINISH_EVENT, { id }); return; }
            await h.promise; // runScript 承诺必达（正常完/被杀/异常吞进 error）
            emit(FINISH_EVENT, { id });
          },
        };
      case 'unit':
        return {
          durationMs: 20000, // 单位跳跳移动的多跳串联上限（保险丝）
          async start({ id, emit }) {
            const services = getFxServices?.() ?? null;
            const cmds = Array.isArray(step.cmds) ? step.cmds : (step.cmd ? [step.cmd] : []);
            if (!services?.unitCommand || !cmds.length) {
              if (cmds.length) console.warn(`[cutscene/unit] 无活动房间舞台或无指令，静默收拍（${JSON.stringify(cmds[0]).slice(0, 60)}）`);
              emit(FINISH_EVENT, { id });
              return;
            }
            try {
              for (const cmd of cmds) {
                if (cancelled()) return;
                const p = services.unitCommand(cmd);
                if (!step.fireAndForget) await p;   // moveTo 等到达（描述符承诺必达，打断也 resolve）
              }
            } catch { /* 演出异常不拦剧本流 */ }
            emit(FINISH_EVENT, { id });
          },
        };
      default:
        return null; // 未知 step 类型静默跳过（前向兼容：先写剧本、后补执行器也不崩）
    }
  }

  /** 手动播放一条剧本（id 或内联 { steps }；幂等：已播过直接 resolve）。返回 Promise，播完 resolve。 */
  function play(scriptOrId) {
    const id = typeof scriptOrId === 'string' ? scriptOrId : null;
    if (id && state.flags[`played:${id}`]) return Promise.resolve();
    if (id) state.flags[`played:${id}`] = true;
    const script = id ? scripts.get(scriptOrId) : scriptOrId;
    if (!script) return Promise.resolve(); // 未知剧本 id：静默 resolve

    lastContent = null;   // 新剧本不继承上一部的内容残留（转场已在 sceneTransition 里取走）
    if (state.mode === 'idle') state.mode = 'playing';
    activeScripts += 1;
    return new Promise(resolve => {
      // 先整表编译再链接（wipe 需要拿到"下一步"的编译结果做幕后就位）
      const boxes = script.steps.map(() => ({ c: null }));
      const compiled = script.steps.map((step, i) => compileStep(script, step, boxes[i + 1] ?? null));
      compiled.forEach((c, i) => { boxes[i].c = c; });
      for (const c of compiled) {
        if (c) seq.enqueueInstruction(c);
      }
      // 尾闸：剧本收尾——resolve + 最后一个剧本结束才回 idle（自完结，同步泵起后续指令）
      seq.enqueueInstruction({
        meta: { event: 'cutscene:script-end', scriptId: script.id ?? null },
        durationMs: 0,
        start: ({ id: tailId }) => {
          seq.finish(tailId); // 自完结：同步泵起后续剧本指令（若有）
          activeScripts -= 1;
          // 回 idle 的清理推迟到微任务：advance() 调用栈内 state.step 仍可同步读
          // （翻页循环的读取契约）；期间又有新剧本 play() 则不清（activeScripts > 0）
          Promise.resolve().then(() => {
            if (activeScripts === 0 && state.mode !== 'idle') clearStep();
            // lastContent 保鲜期只到本任务结束：紧随其后的转场在同一微任务链里就把它
            // 取走；留到以后的皆是历史——玩家若先操作过别的界面（选卡/特写/面板），
            // 离房切幕会把早已收掉的旧对话当 hold 摆回屏上。
            if (activeScripts === 0 && lastContent) {
              const stale = lastContent;
              setTimeout(() => { if (lastContent === stale) lastContent = null; }, 0);
            }
          });
          resolve();
        },
      });
    });
  }

  /** 对话翻页；末页 → 回执开闸推进时间轴下一步 */
  function advance() {
    if (state.step?.type !== 'dialogue' || !gate) return;
    // 带选项的页不翻页：必须点某个选项（否则会出现"点一下跳过选择"的坑）
    if (state.step.pages[state.pageIndex]?.choices?.length) return;
    if (state.pageIndex < state.step.pages.length - 1) { state.pageIndex += 1; return; }
    const g = gate;
    gate = null;
    g.emit(FINISH_EVENT, { id: g.id });
  }

  /** 选中当前页的某个选项（带 choices 的对话页专用）：回执开闸 + 记下选择。
   *  返回 false = 该选项不存在/被禁用（overlay 据此不关闸）。 */
  function choose(id) {
    if (state.step?.type !== 'dialogue' || !gate) return false;
    const page = state.step.pages[state.pageIndex];
    const opt = page?.choices?.find((c) => c.id === id);
    if (!opt || opt.disabled) return false;
    const g = gate;
    gate = null;
    state.lastChoice = id;
    state.step.onChoice?.(id);
    g.emit(FINISH_EVENT, { id: g.id });
    return true;
  }

  /**
   * 便捷入口：标准幕间转场（wipe step），swap 在全黑中点执行。返回 Promise，reveal 结束 resolve。
   * **唯一调用方是 transitionStage**（runController）：转场串行由队列 'transition' 家族
   * 标签互等担保，本函数不自带单飞——并发直调即两段 wipe 交错，属调用方违约。
   * `hold` = 刚播完的那一拍内容（若本转场是"某段 cutscene 的退出"）：黑幕会**带着它一起盖下来**，
   * 盖满后才撤——否则会先露出背景（塔楼/战场）再起幕（节拍错位）。
   */
  function sceneTransition(swap = null, { coverMs, revealMs, holdMs } = {}) {
    const hold = takeLastContent();
    return play({
      id: '__transition__', // 内联剧本，不入触发规则；played flag 不拦匿名转场
      steps: [{ type: 'wipe', hold, atCover: swap ?? undefined, ...(coverMs != null ? { coverMs } : {}), ...(revealMs != null ? { revealMs } : {}), ...(holdMs != null ? { holdMs } : {}) }],
    });
  }

  /** 触发规则查询：返回命中且未播过的剧本 id 列表（流程侧手动 play 的依据）。 */
  function pendingTriggers(ctx) {
    return CUTSCENE_TRIGGERS
      .filter(t => t.when(ctx) && !state.flags[`played:${t.id}`])
      .map(t => t.id);
  }

  // wipe：切幕器状态机（宿主把它交给 SceneWipeOverlay 渲染；独立使用时也在这里读到）
  return { state, play, advance, choose, sceneTransition, pendingTriggers, resetAfterCancel, wipe: wipeCtl };
}
