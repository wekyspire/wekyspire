// 浏览器侧战斗动画 fuzz 抽样（测试体系层「动画真实播放」，配 tickScale 加速）。
//
// 用法：node tools/fuzz/battleFuzzBrowser.mjs [--seed 777] [--tick-scale 3] [--battles 1] [--salt 0]
//   前置：dev server 在跑（localhost:5177）；存档 w6fight（或用 --save 覆盖）。
//   同一组参数可复现；换 --salt 换一批战斗种子。
//
// 断言（每场战斗结束后）：
//   ① sequencer.timeoutCount === 0 —— 保险丝烧过一次即动画死锁/丢 finish 链（强断言）；
//   ② 页面零 console error / 零 pageerror；
//   ③ 战斗终局 verdict 合法、战斗演出全部回执、渲染无故障。
// AI：贪心 + 怪招（15% 直接过）——与 node 侧 fuzz 同策略口径；出牌不等演出播完
//   （连续驱动 = 动画积压压力形态，节拍链断不断正是要测的东西）。

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] != null ? args[i + 1] : dflt;
};
const SEED = arg('seed', '777');
const SALT = Number(arg('salt', '0'));
const TICK = Number(arg('tick-scale', 3));
const BATTLES = Number(arg('battles', 1));
const SAVE = arg('save', 'w6fight');
if (!Number.isFinite(TICK) || TICK <= 0 || !Number.isSafeInteger(BATTLES) || BATTLES < 1) {
  throw new Error('检查 --tick-scale 和 --battles，倍速需为正数，场数需为正整数');
}

const { launch } = await import('../../tools/browserHarness.mjs');
const h = await launch({ unlockFps: true });

async function playBattle(i) {
  // 每局从同一调试档起跑。上一局已经处在奖励或终局，不能在原页面再按一次开战。
  await h.goto(`?debug=1&save=${encodeURIComponent(SAVE)}&tickScale=${TICK}`);
  await h.waitStage('prep');
  await h.togglePanel(false);
  await h.waitFor(() => window.__quiescence.sample());
  await h.eval(() => window.__shell.ctrl.value.startBattle());
  await h.waitFor(() => !!window.__shell.ctrl.value.getBattleBridge());
  const result = await h.eval(async ({ seed, tick }) => {
    const c = window.__shell.ctrl.value;
    const manager = window.__shell.stageManager;
    const rand = (() => { let a = seed >>> 0; return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }; })();
    const t0 = performance.now();
    const b = c.getBattleBridge();
    if (!b) return { err: 'no bridge' };
    const seq = b.sequencer;
    let actions = 0, lastCount = -1;
    // 自对弈：终局或墙钟超限退出
    const deadline = performance.now() + 180000 / tick;
    while (!manager.renderFailure && !b.isFinished() && performance.now() < deadline) {
      const proj = b.getProjection();
      const hand = (proj?.hand ?? []).filter(x => b.intents.canPlayCard(x.uniqueID));
      if (hand.length === 0 || rand() < 0.15) {
        await b.intents.endTurn();
      } else {
        const pick = hand[Math.floor(rand() * hand.length)];
        await b.intents.playCard(pick.uniqueID);
        actions++;
      }
      await new Promise(r => setTimeout(r, 60)); // 让结算/演出自然推进（core 是同步结算）
      if (proj?.turn?.count != null && proj.turn.count !== lastCount) lastCount = proj.turn.count;
    }
    // 核心先结算，动画可能还积压数百条。等最后一条战斗回执和战后阶段，
    // 超时必须报失败。墙钟超限只兜底，不能用固定秒数推定演出完成。
    const drainDeadline = performance.now() + Math.max(30000, 180000 / tick);
    while (!manager.renderFailure && b.isFinished() && performance.now() < drainDeadline &&
           (seq.pendingCount || c.getBattleBridge() === b)) {
      await new Promise(r => setTimeout(r, 100));
    }
    const verdict = b.battle.ctx.kernel.verdict;
    const d = manager.getRenderDiagnostics();
    return {
      actions, turns: lastCount, elapsedMs: Math.round(performance.now() - t0),
      verdict, stage: c.run.gameStage,
      timeoutCount: seq.timeoutCount + c.sequencer.timeoutCount,
      queueLeft: seq.pendingCount,
      render: d.kind, gpuErrors: d.gpuErrors, frameErrors: d.frameErrors,
      hp: c.getBattleStage()?._snapshot?.player?.hp,
    };
  }, { seed: SEED.charCodeAt(0) * 1000 + SALT * 100003 + i * 7, tick: TICK });
  console.log(`[battle ${i}]`, JSON.stringify(result));
  if (result.err) throw new Error(result.err);
  if (result.timeoutCount || result.queueLeft || !['victory', 'defeat'].includes(result.verdict)
      || !['reward', 'end'].includes(result.stage)) {
    throw new Error('战斗或演出未正常结束');
  }
  if (result.render !== 'live' || result.gpuErrors || result.frameErrors) {
    throw new Error('渲染异常');
  }
}

try {
  for (let i = 0; i < BATTLES; i++) {
    await playBattle(i);
    if (h.errors.length || h.consoleErrors.length) throw new Error('浏览器报告错误');
  }
  console.log('结果：PASS');
} catch (error) {
  console.error('结果：FAIL', error, h.errors.slice(0, 3), h.consoleErrors.slice(0, 3));
  process.exitCode = 1;
} finally {
  await h.close();
}
