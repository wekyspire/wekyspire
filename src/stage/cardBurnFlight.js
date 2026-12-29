// 「卡牌焚毁」演出（公共组件）：run 层失去类烧卡的统一表演——恶魔词条·忘却/忘记
// 的随机焚毁、银行 offer 的自选焚毁。视觉与战斗同源（CardObject.startBurn：C0 uBurn
// 自底向上吞蚀 + 前沿余烬 + 火起颤动——battleBeats._burnOut 的 run 层版本）。
//
// 编排（cardUpgradeFlight 同款骨架）：集中（选中位飞亮相位，已在台上整拍跳过）
// → 亮相停一拍（看清烧的是什么）→ 燃尽（对象终结：燃罢即移除销毁，无落袋飞行
// ——焚毁不回流，与战斗语义一致）。
//
import { cardFlight, gather } from './cardFlight.js';

export const CARD_BURN_FLIGHT_TIMING = Object.freeze({
  gatherMs: 320,   // 集中：从选中位飞到亮相位并放大（近距整拍跳过）
  holdMs: 420,     // 亮相：停一拍让玩家看清烧的是什么
  burnMs: 750,     // 燃尽（与战斗 CARD_BURN_MS 同拍）
});

export function playCardBurnFlight(options = {}) {
  return cardFlight(options, 'burn', CARD_BURN_FLIGHT_TIMING, (tl, opts, timing) => {
    const { card, getPool, sound } = opts;
    gather(tl, opts, timing);
    const flame = { ms: 0 };
    let last = 0;
    tl.to({}, { duration: timing.holdMs / 1000 });
    tl.call(() => {
      sound?.('embers', { rate: 1.26, volume: 0.8 });
      card.startBurn({ durationMs: timing.burnMs, getPool });
    });
    tl.to(flame, {
      ms: timing.burnMs, duration: timing.burnMs / 1000, ease: 'none',
      onUpdate() {
        card.updateBurn((flame.ms - last) / 1000);
        last = flame.ms;
      },
    });
  });
}
