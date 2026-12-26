import BattleInstruction from '../kernel/BattleInstruction.js';
import { cloneSkillRuntime } from '../state/skillRuntime.js';
import { moveCard, aliveEnemies } from '../state/battleState.js';
import { initGuard, PLAYER_TURN_SHIELD } from '../state/guard.js';
import { enterBattle } from '../skills/helpers.js';
import { keywordsOf } from '../skills/cardModifiers.js';
import { getAbilityDefinition } from '../abilities/registry.js';
import { getRelicDefinition } from '../relics/registry.js';
import { activeRelics, refreshRunModifiers } from '../run/prep.js';
import { refreshIntentions } from './aiAct.js';
import { AddEffectInstruction } from './effects.js';
import { applyPendingDebuffsToBattle } from '../run/rooms/bank.js';
import { getEnemyDefinition } from '../enemies/registry.js';
import { getAllyDefinition } from '../allies/registry.js';
import { DrawCardsInstruction } from './cards.js';
import { TurnStartInstruction } from './turn.js';
import { DealDamageInstruction, ClearShieldInstruction, GainShieldInstruction } from './combat.js';
import { ConsumeManaInstruction } from './resources.js';

// 战斗根指令：完成 = 战斗结束。子节点固定为 战前 → 回合循环 → 战后。
export class BattleRootInstruction extends BattleInstruction {
  execute() { return true; } // 实体逻辑全在子节点；loop 中本节点不会被执行到
}

// 战前准备：重置玩家战斗字段 → 克隆构筑进牌库并初始化充能 → 洗牌 →
// 注册技能/能力订阅（window:'battle'）→ 能力 onBattleStart → 初始意图 → 初始抽牌
export class PreBattleInstruction extends BattleInstruction {
  execute(ctx) {
    if (this._stage === 0) {
      const { player, battleState, runState } = ctx;

      // run 级数值修正：**进战第一件事**就把它从 baseStats 重算（base + Σ已激活遗物修正）。
      // 顺序很关键——必须早于下方"AP 置满"与能力/遗物的 onBattleStart：
      //   · 不重算就会踩"逐战叠加"的坑（PreBattle 重置护盾/效果/AP/魏启，但不重置 maxHp/防御）；
      //   · 放在能力之后则会**覆盖**能力/卡牌的战斗内增量（如「心宽」onBattleStart 里
      //     直接 maxHandSize += 2）——那是叠加在基准之上的增量，不是基准本身。
      // 传 battleState：把遗物声明的**本场**修正一起折入（battleState.modifiers 每场新建 = 0，
      // 所以本场动态修正在这里天然从零起算）。
      refreshRunModifiers(runState, battleState);

      // 跨战斗恶魔词条（银行机超额取款）：写本场标量（失明/抽牌惩罚/不回魏启/回合末死亡/持续伤害）
      // 并收集「战斗开始类效果」——它们作为本 stage 的子指令执行（在回合循环之前）
      const debuffEffects = applyPendingDebuffsToBattle(runState, battleState);
      for (const [effectId, stacks] of debuffEffects) {
        ctx.kernel.submitInstruction(new AddEffectInstruction({ target: player, effectId, stacks }));
      }

      // 玩家战斗字段重置（hp/money/deck 等 run 级不动）：
      // 魏启为战斗内资源——入战置 0、回合 1 自动回 1（见下方 player.mana 赋值行）
      player.shield = 0;
      // debug 无敌是「面板开关」语义（开了就该一直无敌直到手动关）——跨战斗边界
      // 保活，不随下面的效果清空消失
      const keepInvuln = player.getEffect?.('invulnerable') != null;
      player.clearEffects();
      if (keepInvuln) player.addEffect('invulnerable', 1);
      player.actionPoints = player.maxActionPoints;
      // 入战魏启固定 0：回合 1 开始自动回 1，实际 1 魏启开局。
      player.mana = 0;
      // 老虎机安慰奖「可乐」：下一场战斗开始时额外恢复 N 魏启——一次性挂载，这里消费即清
      const manaGift = runState.pendingManaBonus ?? 0;
      if (manaGift > 0) {
        player.mana += manaGift;
        runState.pendingManaBonus = 0;
      }

      // 构筑牌组：克隆 runtime 进牌库，洗牌后逐卡走"进入战斗"元语（充能初始化 + 常驻订阅）
      battleState.zones.deck = player.deck.map(rt => cloneSkillRuntime(rt));
      battleState.rng.shuffle(battleState.zones.deck);
      for (const skill of battleState.zones.deck) enterBattle(ctx, skill);
      // 固有（named 术语，keywords 'innate'）：游戏开始时在牌库中的固有卡直接入手——
      // 不占初始抽牌位，起手必然见到（鬼抽保险「情况不对」等）。词条读有效视图
      // （modifier 可挂固有）。裸 moveCard 静默迁移：首个 battleStart 快照自然覆盖显示
      for (const skill of [...battleState.zones.deck]) {
        if (keywordsOf(skill).includes('innate')) {
          moveCard(battleState, skill.uniqueID, 'hand');
        }
      }
      // 能力：onBattleStart + 常驻订阅
      for (const abilityId of player.abilities) {
        const def = getAbilityDefinition(abilityId);
        def.onBattleStart?.(ctx);
        for (const sub of def.subscriptions?.(ctx) ?? []) {
          ctx.kernel.addSubscription({ window: 'battle', ...sub, owner: `ability:${abilityId}` });
        }
      }
      // 遗物：挂载「已激活」的 = 装备中的 + 全部非槽位式（非槽位式恒生效、不需装备）
      for (const relicId of activeRelics(runState)) {
        const def = getRelicDefinition(relicId);
        def.onBattleStart?.(ctx);
        for (const sub of def.subscriptions?.(ctx) ?? []) {
          ctx.kernel.addSubscription({ window: 'battle', ...sub, owner: `relic:${relicId}` });
        }
      }
      // 防御走效果轨（EFFECTS.md「防御」词条对齐）：defense 不是角色数值，数值面板显示不出。
      // 各单位 base 防御在 PreBattle 统一转为「防御」效果：敌人 createUnit 的 defense、遗物 runModifiers
      // （龙鳞碎片=战斗开始防御2）；此后对防御的一切增减一律 AddEffect。
      for (const unit of [player, ...aliveEnemies(battleState), ...battleState.allies]) {
        if (unit.defense > 0) {
          ctx.kernel.submitInstruction(new AddEffectInstruction({
            target: unit, effectId: 'defense', stacks: unit.defense,
          }), this);
          unit.defense = 0;
        }
      }
      // 敌人开场效果（Boss 设计需要「开场自带炎魔/暴怒/格挡」之类状态）。
      // def.onBattleStart(ctx, unit)：此时内核活着（本指令执行中），一切世界变更
      // 一律提交指令（AddEffect / GainShield……），PRE 修饰与播报同管线——不直改字段。
      for (const unit of aliveEnemies(battleState)) {
        initGuard(unit, runState.storyMode);
        getEnemyDefinition(unit.defId).onBattleStart?.(ctx, unit);
      }

      // 玩家最后攻击目标追踪（瑞米索敌口径：跟随主角最后攻击过的敌人）。
      // POST = 攻击已结算；直接写 battleState 标量（纯记账，非世界变更）。
      // 只认主级：附级随机伤（精通）不该指挥瑞米索敌。
      ctx.kernel.addSubscription({
        when: DealDamageInstruction,
        phase: 'post',
        filter: (instr, c) => instr.source === c.player && instr.target?.side === 'enemy'
          && instr.type === 'major',
        react: (instr, c) => { c.battleState.lastPlayerTarget = instr.target.uniqueID; },
        owner: 'tracker:lastPlayerTarget',
      });

      // 护盾重置（回合开始）：**必须晚于回合开始的效果结算**——燃烧/中毒等"回合开始"伤害
      // 先结算（固定伤害按 EFFECTS.md 可被护盾吸收），随后才清盾。
      // 优先级分带（顺序敏感，改这里前先读这段）：
      //   默认 0   = 回合开始的结算类效果（燃烧/再生/纳气…）→ 看得到"上一轮留下的护盾"
      //   -50      = 本订阅（清盾）
      //   ≤ -100   = 回合开始的「出现类」效果（如「第二回合开始时获得12护盾」的光滑小圆盾）——
      //              它们必须排在清盾之后，否则刚发的盾会被立刻清掉。
      // 首回合豁免只给**玩家**：玩家的开局盾来自遗物（黑山岩/拟钢碎片），若在自己第一回合开始就清，
      // 等于白给。**敌方首回合照清**——敌方开局盾是设计好的"只护住玩家第一回合"
      // （沼泽伏击者 20 盾），清早了才是对的。
      ctx.kernel.addSubscription({
        when: TurnStartInstruction,
        phase: 'post',
        priority: -50,
        filter: (instr, c) => instr.side === 'player'
          ? c.battleState.turn.count > 1
          : true,
        react: (instr, c) => {
          const targets = instr.side === 'player'
            ? [c.player]
            : c.battleState.enemies.filter(e => !e.isDead());
          for (const t of targets) {
            c.kernel.submitInstruction(new ClearShieldInstruction({ target: t }), instr);
          }
        },
        owner: 'core:shieldReset',
      });
      // 回合开始的持续伤害、清盾之后才起新盾。首回合遗物盾照常叠加。
      if (!runState.storyMode) {
        // 抽牌、弃牌等被动伤害也可能破防，不能只等出牌结束时刷新意图。
        ctx.kernel.addSubscription({
          when: AddEffectInstruction, phase: 'post', owner: 'core:guardIntent',
          filter: i => i.source === 'guardBreak',
          react: (_, c) => refreshIntentions(c),
        });
        ctx.kernel.addSubscription({
          when: TurnStartInstruction, phase: 'post', priority: -75,
          owner: 'core:turnShield',
          filter: instr => instr.side === 'player',
          react: (instr, c) => c.kernel.submitInstruction(
            new GainShieldInstruction({ target: c.player, amount: PLAYER_TURN_SHIELD }), instr),
        });
      }

      // 本回合魏启消耗台账（余热系列「每消耗过 N 蓝回 M 蓝」的读数源）：只记实付
      // （result.consumed，X 费/透支/减免后均为 clamp 真值），回合开始随
      // resetTurnHistory 归零。回蓝（GainMana）不入账——只数消耗方向。
      ctx.kernel.addSubscription({
        when: ConsumeManaInstruction,
        phase: 'post',
        priority: -60, // 最后记账：其余 POST 反应先跑，读到的是本拍之前的台账
        filter: (instr) => (instr.result?.consumed ?? 0) > 0,
        react: (instr, c) => {
          c.battleState.history.turn.manaConsumed += instr.result.consumed;
        },
        owner: 'core:manaLedger',
      });

      // 初始意图预览**不能在这里算**——上方 onBattleStart 提交的效果（如静电毛球的
      // 电动）还是待执行子指令，此刻读面板会漏。
      // 挪到 stage 1：子指令落地后再算，所见即所算。
      ctx.presenter?.battleStart?.({ battleState, runState });
      return false;
    }
    if (this._stage === 1) {
      // 初始意图：战前子指令落地后全量刷新——读场面状态的意图所见即所算，
      // 晕眩单位（战前遗物等赋予）预告跳过
      refreshIntentions(ctx);
      ctx.kernel.submitInstruction(
        new DrawCardsInstruction({ count: ctx.battleState.config.initialDraw }), this);
      return false;
    }
    return true;
  }
}

// 战后清理：清扫结算区残留（终局 abort 杀死结算子树时，正在发动的卡会滞留 pending——
// 费用已付视作已打出，裸 moveCard 落牌库底、不播报）→ 清空玩家战斗内字段（效果/护盾
// 不跨战斗——PreBattle 亦有同款重置，此处清的是战后到下场前的观察窗口，防 run 层
// 读者读到上战残留）→ 注销全部 battle 窗口订阅 → 播报结果。
// 终局时内核 abort 的是 TurnLoop（不是根），本指令因此能正常执行到。
export class PostBattleInstruction extends BattleInstruction {
  execute(ctx) {
    const { battleState } = ctx;
    for (const rt of [...battleState.zones.pending]) {
      moveCard(battleState, rt.uniqueID, 'deck');
    }
    ctx.player.clearEffects();
    ctx.player.shield = 0;
    // 战后重算：本场修正（battleState.modifiers 与遗物声明的 battleModifiers）随之出清。
    // 这不是"回滚"，就是同一个重算函数在战后被多调一次——幂等、无记账。
    refreshRunModifiers(ctx.runState, null);
    battleState.result = ctx.kernel.verdict;
    ctx.kernel.clearWindow('battle');
    ctx.presenter?.battleEnd?.({ result: ctx.kernel.verdict });
    return true;
  }
}
