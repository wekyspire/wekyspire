import AIUnit from './aiUnit.js';

// 敌人：AI 驱动单位，side = 'enemy'（战斗装配时指派）。
export default class Enemy extends AIUnit {
  constructor(opts = {}) {
    super(opts);
    this.guardThreshold = opts.guardThreshold ?? null; // null 按血量推算，0 禁用通用破防
  }
}
