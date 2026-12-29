// 常态防御在入场时确定。守势只跟踪破防进度，不参与伤害计算。
export const PLAYER_TURN_SHIELD = 3;

// 无人战体有独立的过热打断规则。爆囊引信走效果时钟，晕眩挡不住。
const UNGUARDED = new Set(['intactDrone', 'blastPod', 'blastPodB']);

export function initGuard(unit, storyMode) {
  unit.normalDefense ??= 0;
  unit.guard = null;
  if (storyMode || unit.guardThreshold === 0 || unit.maxHp < 18 || UNGUARDED.has(unit.defId)) return;
  // 先按原曲线取整再翻倍，连最低值和首领上限一起提高。47 血史莱姆需损失 30 生命。
  const hp = unit.maxHp;
  unit.normalDefense += hp >= 80 ? 2 : 1;
  // 怪异瑞米仍保留较低上限，灵态会将约一半的攻击压到 1。
  const cap = unit.defId === 'weirdRemi' ? 30 : 40;
  const threshold = unit.guardThreshold ?? 2 * Math.max(8, Math.min(cap, Math.round(hp <= 60 ? hp * 0.32 : 10 + hp * 0.17)));
  unit.guard = { threshold, lost: 0, broken: false };
}

// 换回合只清未完成的进度。已破防者要等到自己的行动拍才能恢复。
export function resetGuards(enemies) {
  for (const { guard } of enemies) {
    if (guard && !guard.broken) guard.lost = 0;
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
