// 交易在柜台下沿完成。存款、取款共用一排，三档透支另列，避免把风险藏在金额后面。
const note = text => ({ kind: 'sub', align: 'center', text });
const row = (items, width = 198) => ({ kind: 'tiles', items, tileHeight: 60, tileWidth: width });

export function buildSlotPanel(snap) {
  if (snap.bank?.pendingRoll) return [];
  const s = snap.slot ?? {};
  const free = s.freeRolls > 0;
  const cost = free ? 0 : s.cost;
  const actions = [{ pickId: 'slot:spin', name: '拉杆', coinCost: cost, affordable: s.money >= cost,
    enabled: !!s.canSpin && !s.spinning, action: { action: 'spin' } }];
  if (s.devour?.ready && !s.spinning) {
    actions.push({ pickId: 'slot:devour', name: '选择吞噬物', action: { action: 'requestDevour' } });
  }
  return [row(actions, 256)];
}

export function buildBankPanel(snap) {
  const b = snap.bank;
  if (!b || b.pendingRoll) return [];
  const rates = b.deposit > 0 ? `存款 ${b.deposit}   ·   下一层利息 +${b.nextInterest}`
    : `每存 ${b.ratePer} 金币，过一层得 ${b.rateYield} 金币利息`;
  const w = [note(rates)];
  const items = [];
  for (const [key, frac] of [[33, 0.33], [66, 0.66], ['all', 1]]) {
    const amount = Math.floor(b.money * frac);
    if (amount <= 0 || items.some(i => i.action.amount === amount)) continue;
    items.push({ pickId: 'bank:deposit:' + key, name: key === 'all' ? `全存 ${amount}` : `存入 ${amount}`,
      action: { action: 'bankDeposit', amount } });
  }
  if (b.deposit > 0) {
    items.push({ pickId: 'bank:withdraw', name: `取出 ${b.deposit}`, action: { action: 'bankWithdraw' } });
  }
  if (items.length) w.push(row(items));
  if (b.canOverdraft) {
    w.push({ kind: 'gap' }, note('透支要接受一项诅咒'));
    w.push(row(b.tiers.map(t => ({ pickId: 'bank:overdraft:' + t.id, name: `透支 +${t.gold}`,
      action: { action: 'bankOverdraft', tier: t.id } }))));
  }
  return w;
}
