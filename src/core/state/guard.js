// 守势只存在于肉鸽战斗。与可消耗的护盾池、效果提供的防御分开，
// 破防时暂时压制减伤，不删原有效果，避免破坏首领转阶段和效果订阅。
export const PLAYER_TURN_SHIELD = 3;

// 无人战体有独立的过热打断规则。爆囊引信走效果时钟，晕眩挡不住。
const UNGUARDED = new Set(['intactDrone', 'blastPod', 'blastPodB']);

export function initGuard(unit, storyMode) {
  unit.guard = null;
  if (storyMode || unit.maxHp < 18 || UNGUARDED.has(unit.defId)) return;
  // 小型目标约三分之一血，重型目标压低比例。起始史莱姆 47 血，三拳正好破防。
  const hp = unit.maxHp;
  const reduction = hp >= 80 ? 2 : 1;
  // 终章仍能用一次蓄力打断。怪异瑞米的灵态会将约一半的攻击压到 1，单独下调。
  const cap = unit.defId === 'weirdRemi' ? 30 : 40;
  const threshold = Math.max(8, Math.min(cap, Math.round(hp <= 60 ? hp * 0.32 : 10 + hp * 0.17)));
  unit.guard = { reduction, threshold, lost: 0, broken: false };
}

// 破防只压制当前玩家回合。额外回合没有敌方开场，故两种回合都重置。
export function resetGuards(enemies) {
  for (const { guard } of enemies) {
    if (!guard) continue;
    guard.lost = 0;
    guard.broken = false;
  }
}

// 判据是本回合累计实际损失的生命。治疗不倒扣，友军误伤、自伤和致死一击不触发。
export function recordGuardLoss(turn, target, source, lost) {
  const g = target.guard;
  if (!g || g.broken || turn.side !== 'player' || !turn.count || source?.side === 'enemy'
    || lost <= 0 || target.isDead()) return false;
  g.lost = Math.min(g.threshold, g.lost + lost);
  g.broken = g.lost === g.threshold;
  return g.broken;
}
