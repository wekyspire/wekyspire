import { getRelicDefinition } from '../../relics/registry.js';
import { activeRelics } from '../prep.js';
import { createRunContext } from '../runContext.js';

// 营地（RUN_DESIGN §4.3）：Boss 前保底由楼层表编排（towerLayout.js 的 kind 表，rest 层 → 'campTraining'）。
// 选项随 run 状态动态可见：找回瑞米（仅被打跑时）、休整。
// 合并房中篝火和训练各自记账，顺序自由。
// 营地不能升级卡（升级全部收进训练房）——只保留回血/找回瑞米。

export const CAMP_PLACEHOLDER = {
  restHealRatio: 0.35, // 休整恢复最大生命比例（§4.3）
};

export function campOptions(run) {
  const opts = [];
  if (run.remi.drivenOff) opts.push('recoverRemi');
  opts.push('rest');
  return opts;
}

// 休整：玩家 35% 生命 + 全部魏启 + 瑞米全部状态（占位：瑞米每场战斗按满血出战）
// 每房一次的营地动作守卫（合并房里训练部分有自己的计时，互不干扰）
function markCampUsed(run) {
  if (run.roomData?.campUsed) throw new Error('本房的营地动作已经用过了');
  run.roomData = { ...(run.roomData ?? {}), campUsed: true };
}

const baseHeal = p => Math.ceil(p.maxHp * CAMP_PLACEHOLDER.restHealRatio);

/** 休息按钮只读预览。山泉壶的额外治疗仍由遗物回调结算。 */
export function campHealAmount(run) {
  const p = run.player;
  const bonus = activeRelics(run).reduce((n, id) => n + (getRelicDefinition(id).campHealBonus ?? 0), 0);
  return Math.max(0, Math.min(p.maxHp - p.hp, baseHeal(p) + bonus));
}

export function campRest(run) {
  markCampUsed(run);
  const p = run.player;
  p.hp = Math.min(p.maxHp, p.hp + baseHeal(p));
  p.mana = p.maxMana;
  run.remi.drivenOff = false;
  // 非槽位式遗物的营地钩子（如山泉壶「休息时额外回血」）——已激活的才算；
  // 钩子拿 run 级上下文（效果原语记账/表现出口），内容不直改 run 字段
  const ctx = createRunContext(run);
  for (const id of activeRelics(run)) getRelicDefinition(id).onCampRest?.(run, ctx);
  return run;
}

// 找回瑞米（仅被打跑时可选）
export function campRecoverRemi(run) {
  if (!run.remi.drivenOff) throw new Error('瑞米未被打跑，无需找回');
  markCampUsed(run);
  run.remi.drivenOff = false;
  return run;
}
