import BattleInstruction from '../kernel/BattleInstruction.js';
import { initGuard } from '../state/guard.js';
import { aliveEnemies, enemySlotCap, lowestFreeEnemySlot } from '../state/battleState.js';

// 单位生命周期指令族：战斗中生成敌人或原位换班。与 combat/effects 等指令族同构：
// 单阶段原子指令、无修饰量（PRE 只可否决不可改写）、POST 经 result 读明细。

// 敌方生成：unit 实例由调用方给出（经敌人注册表 createUnit 产出，保证 defId 可
// 反查行为/立绘）。尾插 enemies：行动顺序排在现存敌人之后——本回合行动循环快照在
// 召唤前已取（aliveEnemies 返回过滤副本），生成单位下回合起参战。
// 敌排固定槽位：默认取最低空槽，成队召唤可优先填对称阵位（占位口径见 battleState.js）。
// 活体已满 maxEnemies 或槽位全占 → 不生成（result.skipped 记因，内容侧意图判定
// 同口径，这里是权威兜底）。presenter.unitSpawned 为入场类节拍（sync 先 anim 后）：
// 显示层先建视图（平躺姿态）再播「立起」演出。可被 PRE 订阅否决（payload 无白名单字段）。
export class UnitSpawnInstruction extends BattleInstruction {
  constructor({ unit, source = null, replaces = null, formationSize = 0 }) {
    super();
    this.unit = unit;         // 敌方 Unit
    this.source = source;     // 召唤者 Unit | null（环境生成无来源，播报/演出寻址用）
    this.replaces = replaces; // 旧值守者 | null。原位换班是一次原子操作，场上不会短暂清空。
    this.formationSize = formationSize; // 成队时含首领在内的满编人数，只影响空位优先级。
  }

  execute(ctx) {
    const bs = ctx.battleState;
    const old = this.replaces;
    if (old && (old.isDead() || !bs.enemies.includes(old) || old.slot == null || old === this.unit)) {
      this.result = { skipped: 'no-incumbent', unit: this.unit, source: this.source };
      return true;
    }
    if (!old && aliveEnemies(bs).length >= enemySlotCap(bs)) {
      this.result = { skipped: 'enemy-cap', unit: this.unit, source: this.source };
      return true;
    }
    const slot = old?.slot ?? lowestFreeEnemySlot(bs, this.formationSize);
    if (slot == null) {
      this.result = { skipped: 'enemy-slots-full', unit: this.unit, source: this.source };
      return true;
    }
    this.unit.side = 'enemy';
    initGuard(this.unit, ctx.runState.storyMode);
    this.unit.slot = slot;
    // 年久失修自行垮塌，不算玩家的一次攻击，不触发击杀伤害订阅。
    if (old) {
      old.hp = 0;
      old.retired = true;
      ctx.presenter?.unitDeath?.({ unit: old, heavy: false, tags: ['retire'] });
    }
    bs.enemies.push(this.unit);
    this.result = { unit: this.unit, source: this.source, replaces: old?.uniqueID ?? null };
    ctx.presenter?.unitSpawned?.(this.result);
    return true;
  }
}
