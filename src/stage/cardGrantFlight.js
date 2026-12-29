// 「择卡得卡」演出（公共组件）：三选一类界面确认得卡后的统一表演。
//
// 背景：战后奖励三选一选完卡毫无反馈——面板直接消失进切幕，
// 卡静悄悄进牌组。本组件给出统一的两拍语言：
//   ① 选中脉冲：**只放缩**（「就是这张」的一拍；不打金色闪光——金闪与升级特效
//      撞语言，闪光类语言专属升级/power 变化）；
//   ② 收编飞行：贝塞尔弧线飞向收编锚点 + 途中缩小 + 尾段淡出 + 中段微倾
//      （同 BattleStage._cardFlight/_addCardBeat 的飞行语言），落位销毁。
// 整段作为**一条指令挂上 animation sequencer**（宿主注入，可空 = 直接播），与后续的
// 场景切换/清层动画天然串行（同一队列定序，见 runController 的节拍链）。
// 宿主在 onDone 里上行意图——**状态变更发生在演出之后**（卡先落袋，面板再重建）。
//
// 使用面：战后奖励三选一（BattleStage 模态面板）、老虎机卡多选一（RoomStage 操纵条）、
// 古尔帕斯卡包（MapStage 模态面板）、训练抓牌（RoomStage 操纵条）、商店卡包
// （stagePickerKit 全屏选卡界面）。事件给卡是直接入组（走通用获得特写），多选确认类
// 语义不同——都不走这里。

import { cardFlight, collect } from './cardFlight.js';

export const CARD_GRANT_TIMING = Object.freeze({ pulseMs: 300, flyMs: 540 });

export function playCardGrantFlight(options) {
  if (!options.target) {
    options.card?.dispose();
    options.onDone?.();
    return false;
  }
  return cardFlight(options, 'grant', CARD_GRANT_TIMING, (tl, opts, timing) => {
    const { card, sound } = opts;
    const scale = card.scale.x * 1.18;
    tl.call(() => {
      sound?.('draw', { pan: card.position.x / 110, rate: 1.08 });
      card.paper?.play();
    });
    tl.to(card.scale, { x: scale, y: scale, duration: timing.pulseMs / 1000, ease: 'back.out(2)' });
    collect(tl, opts, timing);
  });
}

// 面板和全屏选牌各自负责摘牌；摘出后所有权转交飞行层。
export function grantCardFlight({ entry, add, onBusy, onDone, ...opts }) {
  const card = entry?.object ?? entry?.obj ?? entry ?? null;
  if (card) { onBusy?.(true); add?.(card); }
  return playCardGrantFlight({
    ...opts, card,
    onDone: () => { onBusy?.(false); onDone?.(); },
    onCancel: () => onBusy?.(false),
  });
}
