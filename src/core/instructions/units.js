import BattleInstruction from '../kernel/BattleInstruction.js';
import { initGuard } from '../state/guard.js';
import { aliveEnemies, enemySlotCap, lowestFreeEnemySlot } from '../state/battleState.js';

// 单位生命周期指令族：战斗中向场面加入新单位（当前唯一动词 = 敌方生成；离场由
// 死亡结算与终局清理承担，不在此）。与 combat/effects 等指令族同构：
// 单阶段原子指令、无修饰量（PRE 只可否决不可改写）、POST 经 result 读明细。

// 敌方生成：unit 实例由调用方给出（经敌人注册表 createUnit 产出，保证 defId 可
// 反查行为/立绘）。尾插 enemies：行动顺序排在现存敌人之后——本回合行动循环快照在
// 召唤前已取（aliveEnemies 返回过滤副本），生成单位下回合起参战。
// 敌排固定槽位：取最低空槽（活体/假死占位，真死槽可复用——口径见 battleState.js）；
// 活体已满 maxEnemies 或槽位全占 → 不生成（result.skipped 记因，内容侧意图判定
// 同口径，这里是权威兜底）。presenter.unitSpawned 为入场类节拍（sync 先 anim 后）：
// 显示层先建视图（平躺姿态）再播「立起」演出。可被 PRE 订阅否决（payload 无白名单字段）。
export class UnitSpawnInstruction extends BattleInstruction {
  constructor({ unit, source = null }) {
    super();
    this.unit = unit;         // 敌方 Unit
    this.source = source;     // 召唤者 Unit | null（环境生成无来源，播报/演出寻址用）
  }

  execute(ctx) {
    const bs = ctx.battleState;
    if (aliveEnemies(bs).length >= enemySlotCap(bs)) {
      this.result = { skipped: 'enemy-cap', unit: this.unit, source: this.source };
      return true;
    }
    const slot = lowestFreeEnemySlot(bs);
    if (slot == null) {
      this.result = { skipped: 'enemy-slots-full', unit: this.unit, source: this.source };
      return true;
    }
    this.unit.side = 'enemy';
    initGuard(this.unit, ctx.runState.storyMode);
    this.unit.slot = slot;
    bs.enemies.push(this.unit);
    this.result = { unit: this.unit, source: this.source };
    ctx.presenter?.unitSpawned?.({ source: this.source, unit: this.unit });
    return true;
  }
}
