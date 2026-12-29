// 局外晋升：靠拢，原画压出金印，露出新纸面，亮相后飞回牌库。
// 与战斗内转化共用双面纹理的交接，晋升金色不用于普通领牌。
import { cardFlight, gather, collect } from './cardFlight.js';
import { prepareGild } from './fx/cardTransform.js';

export const CARD_UPGRADE_TIMING = Object.freeze({
  gatherMs: 360,   // 集中：从选中位飞到亮相位并放大（已在亮相位则整拍跳过）
  surgeMs: 320,    // 上冲蓄势：金闪 + 放缩冲峰（原卡最后一次完整亮相）
  swapMs: 260,     // 峰值换面后的下落回稳（换面发生在 surge 峰值，被闪光盖住切换瞬间）
  holdMs: 480,     // 新卡亮相：停一拍让玩家看清新卡
  flyMs: 540,      // 收编：飞入牌库锚点 / 原地缩小淡出（同 CARD_GRANT_TIMING.flyMs）
});

export const UPGRADE_GOLD = 0xffd34c;

export function playCardUpgradeFlight(options = {}) {
  if (!options.toCard) {
    options.card?.dispose();
    options.onDone?.();
    return false;
  }
  return cardFlight(options, 'upgrade', CARD_UPGRADE_TIMING, (tl, opts, timing) => {
    const { card, toCard, bakeFace, sound, showcaseScale = 0.95 } = opts;
    gather(tl, opts, timing);
    const duration = (timing.surgeMs + timing.swapMs) / 1000;
    const mark = tl.duration();
    const stamp = { t: 0 };
    let reveal;
    tl.call(() => {
      reveal = prepareGild(card, toCard, bakeFace);
      sound?.('air', { rate: 1.14, volume: 0.74 });
    });
    tl.to(card.scale, { x: showcaseScale * 1.22, y: showcaseScale * 1.22,
      duration: timing.surgeMs / 1000, ease: 'back.out(1.54)' });
    tl.call(() => {
      sound?.('steel', { rate: 1.36, volume: 0.85 });
      card.fx.pulse({ color: UPGRADE_GOLD, durationMs: timing.swapMs + 160, scale: 1.32, mode: 2, intensity: 0.87 });
    });
    tl.to(card.scale, { x: showcaseScale, y: showcaseScale, duration: timing.swapMs / 1000, ease: 'power2.out' });
    tl.to(stamp, {
      t: 1, duration, ease: 'power1.inOut',
      onUpdate: () => reveal?.sample(stamp.t),
      onComplete: () => reveal?.commit(),
    }, mark);
    tl.to({}, { duration: timing.holdMs / 1000 });
    collect(tl, opts, timing);
  });
}
