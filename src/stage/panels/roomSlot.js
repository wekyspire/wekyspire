// 老虎机 / 银行机面板：商店房里点机器单开的 dock 面板。

import { roomHeader } from './shared.js';

/** 老虎机本体的 widget（无表头、无离开——场景式房间点机器单开；表头由 buildSlotPanel 的 roomHeader 出）。 */
export function slotWidgets(w, snap) {
  // 恶魔 roll 进行中：词条在老虎机上的三张卡片里选（悬停转轮出 tooltip），面板一个字的
  // 指引都不留，规则由首遇与例行对话讲（runMachines.maybeNarrateDemonRoll）
  if (snap.bank?.pendingRoll) return w;
  const s = snap.slot ?? {};

  // 领奖/选奖/放弃全部走获得演出与全屏 overlay，指引信息机器身上的计数器已经讲了：
  // 面板只留拉杆一枚按钮（价格在按钮上，免费显示免费）
  w.push({
    kind: 'button', id: 'slot:spin', width: 260, size: 'main',
    label: s.spinning ? '转动中…'
      : (s.freeRolls > 0 ? `拉杆！（免费${s.freeRolls > 1 ? ` ×${s.freeRolls}` : ''}）` : `拉杆！（${s.cost} 金币）`),
    enabled: !!s.canSpin && !s.spinning,
    action: { action: 'spin' },
  });
  // 吞噬的入口是机器投料口热区与首满教学对话框，离房安慰奖是点「继续前进」时机器自己凑上来的
  // 演出（machines/slotMachine.js 的 _playGift），两者都不进面板。
  return w;
}

/** 银行机的 widget（同上）。标题由 roomHeader 出（面板自带「银行机」标题）。 */
export function bankWidgets(w, snap) {
  const bk = snap.bank;
  if (!bk) return;
  w.push({ kind: 'gap' });
  w.push({
    kind: 'sub', align: 'center', tint: '#9aa3b8',
    text: `每 ${bk.ratePer} 金币生产 ${bk.rateYield} 金币，连续 ${bk.combo} 层未存取款`,
  });
  if (bk.deposit > 0) {
    w.push({ kind: 'sub', align: 'center', tint: '#77809a', text: `再攒一层可多拿 +${bk.nextInterest} 金币` });
  }
  // 恶魔 roll 进行中：词条在老虎机上的三张卡片里选，面板不留操作
  if (!bk.pendingRoll) {
    if (bk.money > 0) {
      // 存款三档（33% / 66% / 全部）——按持有金币取整；钱太少时
      // 低档位取整为 0 的按钮直接隐藏（core.bankDeposit 本就收任意金额，缺省=全部）。
      for (const { key, frac, label } of [
        { key: 33, frac: 0.33, label: '存入 33%' },
        { key: 66, frac: 0.66, label: '存入 66%' },
        { key: 'all', frac: 1, label: '存入全部' },
      ]) {
        const n = Math.floor(bk.money * frac);
        if (n <= 0) continue;
        w.push({
          kind: 'button', id: `bank:deposit:${key}`, width: 300, size: 'sub',
          label: `${label}（${n} 金币）`,
          action: { action: 'bankDeposit', amount: n },
        });
      }
    }
    if (bk.deposit > 0) {
      w.push({
        kind: 'button', id: 'bank:withdraw', width: 340, size: 'sub',
        label: `全部提现！`,
        action: { action: 'bankWithdraw' },
      });
    }
    if (bk.canOverdraft) {
      w.push({ kind: 'sub', align: 'center', tint: '#ff8a80', text: '承受诅咒，获取更多金币！' });
      for (const t of bk.tiers) {
        w.push({
          kind: 'button', id: `bank:overdraft:${t.id}`, width: 240, size: 'sub',
          label: `${t.gold} 金币`,
          action: { action: 'bankOverdraft', tier: t.id },
        });
      }
    }
  }
  // 词条附赠（upgrade/burn offer）**不摆按钮**：获得演出链尾自动开全屏选卡界面
  // （返回/关闭 = 放弃，runShowcase 的 openBankOfferPicker 以 onSkip 定向应答弃置）——
  // 与训练/老虎机「面板不留操作按钮、一切 overlay 化」同口径。
}

/** **老虎机面板**（场景式商店房：点机身 → 开这一份）。 */
export function buildSlotPanel(snap) {
  const w = [];
  roomHeader(w, snap, '🎰 老虎机');
  slotWidgets(w, snap);
  return w;
}

/** **银行机面板**（场景式商店房：点银行机 → 开这一份）。 */
export function buildBankPanel(snap) {
  const w = [];
  roomHeader(w, snap, '🏦 银行机');
  bankWidgets(w, snap);
  return w;
}
