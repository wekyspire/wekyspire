// 章1 小怪（首个 Boss 前 · 第 1–10 层普通池）。
// 设计卡 = ENEMIES_1.md；v2 固定数值（面板即所见），主题战编成见
// floorEnemyGenerator.js；效果定义一律以 battle_gameplay/skills/EFFECTS.md 为准。

import Enemy from '../../state/enemy.js';
import { registerEnemy } from '../../enemies/registry.js';
import { registerSkill } from '../../skills/registry.js';
import { AddCardInstruction, DrawCardsInstruction, BurnCardInstruction } from '../../instructions/cards.js';
import { DealDamageInstruction, GainShieldInstruction, ApplyHealInstruction, ClearShieldInstruction } from '../../instructions/combat.js';
import { AddEffectInstruction } from '../../instructions/effects.js';
import { EnemyTurnStartInstruction } from '../../instructions/turn.js';
import { aliveEnemies } from '../../state/battleState.js';

// ---- 复苏组件（腐败根须/树心/刺刺草「春风」共用）----
// onDeath 记账（剩余次数 + 倒计时 breathTurns+1），敌方回合开始时 tick——倒计时归零即复活。
// 时序（breathTurns=1）：玩家回合 N 击杀 → 敌回合 N（2→1）→ 玩家回合 N+1（喘息）→
// 敌回合 N+1 复活动作——「死亡后 1 回合复活，玩家只有 1 回合喘息」；
// breathTurns=2（树心）：敌 N（3→2）→ 玩家 N+1（喘息）→ 敌 N+1（2→1）→
// 玩家 N+2（喘息）→ 敌 N+2 复活——玩家有 2 回合喘息。
// 复活前提 = 战斗仍在进行：若它是场上最后一只敌人，击杀瞬间胜利结算先行、tick 永不
// 执行——「把它留到最后杀」就是根须/树心的既定收束打法，无需改核心胜利判定。
function reviveKit({ times = Infinity, hp = null, breathTurns = 1 } = {}) {
  return {
    onBattleStart(ctx, unit) {
      unit._revives = times;
      ctx.kernel.addSubscription({
        when: EnemyTurnStartInstruction,
        phase: 'post',
        owner: `enemy:${unit.uniqueID}:revive`,
        filter: () => unit.isDead() && (unit._reviveCountdown ?? 0) > 0,
        react: (instr, kctx) => {
          unit._reviveCountdown -= 1;
          if (unit._reviveCountdown > 0) return;
          unit._reviveCountdown = 0;
          // 复活走指令轨（治疗 + 清盾：PRE 修饰/veto 与播报同管线），演出播报随行
          const healAmount = Math.max(0, (hp ?? unit.maxHp) - unit.hp);
          if (healAmount > 0) {
            kctx.kernel.submitInstruction(new ApplyHealInstruction({ target: unit, amount: healAmount }), instr);
          }
          if (unit.shield > 0) {
            kctx.kernel.submitInstruction(new ClearShieldInstruction({ target: unit }), instr);
          }
          kctx.presenter?.unitSpawned?.({ source: null, unit });
        },
      });
    },
    onDeath(actx) {
      const unit = actx.unit;
      if ((unit._revives ?? 0) > 0) {
        unit._revives -= 1;
        unit._reviveCountdown = breathTurns + 1; // 隔 breathTurns 个完整玩家回合后复活
      }
    },
  };
}

// ---- 淤积牌 ----

// 粘液（小史莱姆衍生塞牌）：1AP 抽1 消耗——吃 AP、占牌库的软卡手税。只经 AddCard
// 入场，不入奖励池。
registerSkill({
  id: 'gooCard', name: '粘液', type: 'normal', tier: 'C', series: 'enemyJunk',
  cost: { mana: 0, actionPoint: 1 },
  charges: { max: Infinity, cooldownTurns: 0 },
  cardMode: 'normal', targetMode: 'none',
  keywords: ['exhaust'],
  canSpawnAsReward: false,
  use(sctx) {
    sctx.kernel.submitInstruction(new DrawCardsInstruction({ count: 1 }));
    return true;
  },
  describe: () => '抽1',
});

// ---- 普通怪 ----

// 史莱姆：教学基准怪——47 血。开局两拍：攻7 → 盾5+蓄势4；随后 攻7 ↔ 盾9 循环。
// 第 1 层固定单挑；2–4 层史莱姆战固定位。
// 史莱姆B：防攻变体（43 血，先盾后攻：盾8 ↔ 攻10）——史莱姆爆发主题战的压场位：
// 首拍起盾不下压，给小史莱姆的塞粘液/融合留出铺开时间。
// 楼层区间即模板出没层；通配位就近取材贴最低 base（小史莱姆 1），B 实际不进编成。
function slimeDef(id, { name, maxHp, difficulty, attackFirst, attackAmount, shieldAmount }) {
  registerEnemy({
    id, name, difficulty,
    createUnit: () => new Enemy({ defId: id, name, maxHp }),
    act(actx) {
      const i = actx.unit.actionIndex;
      // 史莱姆开局第二拍：盾5+蓄势4（之后进正常循环）
      if (id === 'slime' && i === 1) {
        actx.kernel.submitInstruction(new GainShieldInstruction({ target: actx.unit, amount: 5 }));
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: actx.unit, effectId: 'momentum', stacks: 4,
        }));
        return;
      }
      const attackBeat = i % 2 === (attackFirst ? 0 : 1);
      if (attackBeat) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: actx.unit, target: actx.player, amount: attackAmount + actx.unit.getStat('attack'),
        }));
      } else {
        actx.kernel.submitInstruction(new GainShieldInstruction({ target: actx.unit, amount: shieldAmount }));
      }
    },
    getIntention: (unit) => {
      const i = unit.actionIndex;
      if (id === 'slime' && i === 1) {
        return { kinds: ['defend', 'buff'], shield: 5, note: '自身护盾+5、蓄势+4' };
      }
      return (i % 2 === (attackFirst ? 0 : 1))
        ? { kinds: ['attack'], hits: 1, damage: attackAmount + unit.getStat('attack') }
        : { kinds: ['defend'], shield: shieldAmount, note: `自身护盾+${shieldAmount}` };
    },
  });
}
slimeDef('slime', { name: '史莱姆', maxHp: 47, difficulty: { base: 2, floorMin: 1, floorMax: 4 }, attackFirst: true, attackAmount: 7, shieldAmount: 9 });
slimeDef('slimeB', { name: '史莱姆B', maxHp: 43, difficulty: { base: 2, floorMin: 3, floorMax: 5 }, attackFirst: false, attackAmount: 10, shieldAmount: 8 });

// 怨灵 A/B（成群出现的强 Debuff 位；A 类开局洗 4 张虚无，B 类开局虚弱 3）：
// 之后两拍循环——攻 10 → 洗 1 张虚无。虚无是 0 费打出即焚（消耗）的噪音牌：
// 每张只算一次抽牌/手牌位税，不会永久留在牌库。
function wraithDef(id, opener) {
  const open = opener.opener;
  registerEnemy({
    id, name: '怨灵',
    difficulty: { base: 3, floorMin: 2, floorMax: 6 },
    createUnit: () => new Enemy({ defId: id, name: '怨灵', maxHp: 39 }),
    act(actx) {
      const { unit, player } = actx;
      if (unit.actionIndex === 0) return open(actx);
      const phase = (unit.actionIndex - 1) % 2;
      if (phase === 0) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: 10 + unit.getStat('attack'),
        }));
      } else {
        actx.kernel.submitInstruction(new AddCardInstruction({
          defId: 'voidCardC', toZone: 'deck', index: 'random',
        }));
      }
    },
    getIntention: (unit) => {
      if (unit.actionIndex === 0) return opener.intention;
      return (unit.actionIndex - 1) % 2 === 0
        ? { kinds: ['attack'], hits: 1, damage: 10 + unit.getStat('attack') }
        : { kinds: ['debuff'], note: '向你的牌库洗入1张「虚无」' };
    },
  });
}
wraithDef('wraithA', {
  intention: { kinds: ['debuff'], note: '向你的牌库洗入4张「虚无」' },
  opener: (actx) => {
    for (let i = 0; i < 4; i++) {
      actx.kernel.submitInstruction(new AddCardInstruction({
        defId: 'voidCardC', toZone: 'deck', index: 'random',
      }));
    }
  },
});
wraithDef('wraithB', {
  intention: { kinds: ['debuff'], note: '赋予玩家虚弱3（攻击-3）' },
  opener: (actx) => {
    actx.kernel.submitInstruction(new AddEffectInstruction({
      target: actx.player, effectId: 'weaken', stacks: 3,
    }));
  },
});

// 小史莱姆 A/B：微威胁铺场位。登场获得「融合」（EFFECTS.md：死亡时友军史莱姆族
// 各恢复 6 生命 +2 力量）——打小的喂大的。A 类先塞后打，B 类先打后塞（错拍出题）。
function slimeletDef(id, firstIsAttack) {
  registerEnemy({
    id, name: '小史莱姆',
    difficulty: { base: 1, floorMin: 2, floorMax: 16 },
    createUnit: () => new Enemy({ defId: id, name: '小史莱姆', maxHp: 11 }),
    onBattleStart(ctx, unit) {
      ctx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'fusion', stacks: 1,
      }));
    },
    act(actx) {
      const { unit, player } = actx;
      // 行动先执行、actionIndex 后自增（aiAct.js）：首拍恒为 0。firstIsAttack=true 时
      // 偶数拍（含首拍）重拳、false 时首拍塞粘液（不攻击）（⚠ 三目方向易倒置——写反会让
      // A/B 实际行为与文档对调）。
      const jab = unit.actionIndex % 2 === (firstIsAttack ? 0 : 1);
      if (jab) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: 4 + unit.getStat('attack'),
        }));
      } else {
        actx.kernel.submitInstruction(new AddCardInstruction({
          defId: 'gooCard', toZone: 'deck', index: null,
        }));
      }
    },
    getIntention: (unit) => {
      const atk = unit.getStat('attack');
      const jab = unit.actionIndex % 2 === (firstIsAttack ? 0 : 1);
      return jab
        ? { kinds: ['attack'], hits: 1, damage: 4 + atk }
        : { kinds: ['debuff'], note: '向牌库末塞入1张「粘液」' };
    },
  });
}
slimeletDef('slimeletA', false); // A 类：拍1 塞粘液 → 拍2 攻4
slimeletDef('slimeletB', true);  // B 类：拍1 攻4 → 拍2 塞粘液

// 针鼠：荆棘教学——首拍竖刺（荆棘3），此后三拍循环：攻4+盾10 → 攻9 → 荆棘2。44 血。
registerEnemy({
  difficulty: { base: 2, floorMin: 2, floorMax: 16 },
  id: 'hedgehog', name: '针鼠',
  createUnit: () => new Enemy({ defId: 'hedgehog', name: '针鼠', maxHp: 44 }),
  act(actx) {
    const { unit } = actx;
    if (unit.actionIndex === 0) {
      actx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'thorns', stacks: 3,
      }));
      return;
    }
    const phase = (unit.actionIndex - 1) % 3;
    if (phase === 1) {
      actx.kernel.submitInstruction(new DealDamageInstruction({
        source: unit, target: actx.player, amount: 9 + unit.getStat('attack'),
      }));
    } else if (phase === 0) {
      actx.kernel.submitInstruction(new DealDamageInstruction({
        source: unit, target: actx.player, amount: 4 + unit.getStat('attack'),
      }));
      actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 10 }));
    } else {
      actx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'thorns', stacks: 2,
      }));
    }
  },
  getIntention: (unit) => {
    if (unit.actionIndex === 0) return { kinds: ['buff'], note: '自身荆棘3' };
    const phase = (unit.actionIndex - 1) % 3;
    const atk = unit.getStat('attack');
    if (phase === 0) return { kinds: ['attack', 'defend'], hits: 1, damage: 4 + atk, shield: 10, note: '自身护盾+10' };
    if (phase === 1) return { kinds: ['attack'], hits: 1, damage: 9 + atk };
    return { kinds: ['buff'], note: '自身荆棘+2' };
  },
});

// 腐苔球：压缩手牌空间——每拍玩家紧勒+1（手牌上限-1，紧勒经效果轨 statModifiers
// 进 handLimitOf），三拍循环（拍1 纯蔓延 → 拍2 盾8+回5 → 拍3 攻 7）；亡语归还自己
// 施加的全部紧勒层数（杀了就松手）。
// A/B 类：B 类紧勒晚一拍起步——第 2 拍才开始蔓延，给玩家一个手牌完整的首回合抢输出；
// 同场 2 只苔球的编成一律 B+C 配合（见 floorEnemyGenerator），单只编成用 A。
// C 类：首拍纯防御（护盾+8，不攻击不蔓延），第 2 拍起才进入正常循环——双苔球编成里
// 把一只换成 C 类，T1 齐射压力与首拍紧勒同时降档。
function mossBallDef(id, delayedGrip, openingGuard = false) {
  registerEnemy({
    difficulty: { base: 2, floorMin: 2, floorMax: 16 },
    id, name: '腐苔球',
    createUnit: () => new Enemy({ defId: id, name: '腐苔球', maxHp: 34 }),
    act(actx) {
      const { unit, player } = actx;
      if (openingGuard && unit.actionIndex === 0) {
        actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 8 }));
        return;
      }
      if (!(delayedGrip && unit.actionIndex === 0)) {
        unit._grip = (unit._grip ?? 0) + 1;
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: player, effectId: 'constrict', stacks: 1 }));
      }
      // 三拍循环：拍1 纯蔓延 → 拍2 盾8+回5 → 拍3 攻7。
      // B 类首拍算循环第三拍（第一拍攻7 起手，第 2 拍起正常蔓延循环）——相位 +2。
      const phase = (delayedGrip ? unit.actionIndex + 2 : unit.actionIndex) % 3;
      if (phase === 1) {
        actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 8 }));
        actx.kernel.submitInstruction(new ApplyHealInstruction({ target: unit, amount: 5 }));
      } else if (phase === 2) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: 7 + unit.getStat('attack') }));
      }
    },
    getIntention: (unit) => {
      if (openingGuard && unit.actionIndex === 0) {
        return { kinds: ['defend'], shield: 8, note: '蜷缩防御（下回合起正常行动）' };
      }
      const gripsNow = !(delayedGrip && unit.actionIndex === 0);
      // 相位口径与 act 对齐（B 类同为 +2——⚠ 两处必须同步改，否则意图比 act 慢一拍，
      // 「防御+强化」的预告下藏着攻击，骗掉布防）
      const phase = (delayedGrip ? unit.actionIndex + 2 : unit.actionIndex) % 3;
      const attacking = phase === 2;
      return {
        kinds: attacking
          ? (gripsNow ? ['attack', 'strongDebuff'] : ['attack'])
          : (phase === 1
            ? (gripsNow ? ['defend', 'strongDebuff'] : ['defend', 'buff'])
            : (gripsNow ? ['strongDebuff'] : [])),
        hits: attacking ? 1 : undefined,
        damage: attacking ? 7 + unit.getStat('attack') : undefined,
        shield: !attacking && phase === 1 ? 8 : undefined,
        note: gripsNow ? '蔓延：你的手牌上限 -1（死亡时解除其全部紧勒）' : '迟滞蔓延（下回合起）',
      };
    },
    onDeath(actx) {
      const grip = actx.unit._grip ?? 0;
      if (grip > 0) {
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: actx.player, effectId: 'constrict', stacks: -grip }));
      }
    },
  });
}
mossBallDef('mossBallA', false); // A 类：每拍紧勒（含首拍）
mossBallDef('mossBallB', true);  // B 类：首拍攻9 不缠（算循环第三拍），第 2 拍起每拍紧勒
mossBallDef('mossBallC', false, true); // C 类：首拍纯防御（盾8），第 2 拍起正常循环

// 鼓腹蟾：渐强威胁——鼓气 → 启动段（逐拍加码）→ 永远停在重击上限。放着不管会出事，
// 但打它没有任何反制机制——纯粹的 DPS 检查。
// A/B/C 类启动段不同：A 攻7→9∞；B 攻5→攻7→10∞；C 攻3→攻6→攻9→12∞——
// 蟾群编成用不同型错峰，后齐射变轮射，玩家每回合有可防御窗口。
const PUFFER_LADDERS = {
  pufferToadA: { steps: [7], cap: 9 },
  pufferToadB: { steps: [5, 7], cap: 10 },
  pufferToadC: { steps: [3, 6, 9], cap: 12 },
};
function pufferToadDef(id) {
  const { steps, cap } = PUFFER_LADDERS[id];
  registerEnemy({
    difficulty: { base: 2, floorMin: 2, floorMax: 16 },
    id, name: '鼓腹蟾',
    createUnit: () => new Enemy({ defId: id, name: '鼓腹蟾', maxHp: 41 }),
    act(actx) {
      const { unit, player } = actx;
      const i = unit.actionIndex;
      if (i === 0) return; // 鼓气：白给一拍
      const amount = (i - 1 < steps.length) ? steps[i - 1] : cap;
      actx.kernel.submitInstruction(new DealDamageInstruction({
        source: unit, target: player, amount: amount + unit.getStat('attack'),
      }));
    },
    getIntention: (unit) => {
      const atk = unit.getStat('attack');
      const i = unit.actionIndex;
      if (i === 0) return { kinds: ['unknown'], note: '鼓腹（蓄力中）' };
      const amount = (i - 1 < steps.length) ? steps[i - 1] : cap;
      return { kinds: [amount === cap ? 'heavy' : 'attack'], hits: 1, damage: amount + atk };
    },
  });
}
pufferToadDef('pufferToadA'); // A 类：鼓气 → 攻7 → 攻9∞
pufferToadDef('pufferToadB'); // B 类：鼓气 → 攻5 → 攻7 → 攻10∞
pufferToadDef('pufferToadC'); // C 类：鼓气 → 攻3 → 攻6 → 攻9 → 攻12∞

// 爆囊：定时炸弹——进战获得爆炸引线3（自己回合结束 -1，归零对玩家阵营全体炸 14 并
// 自爆）。三拍循环：攻4 → 护盾6 → 待爆。
// B 类：开局多一拍缩囊蓄势（蓄势2+盾4，不攻击），第 2 拍起正常
// 循环——只配石缝生物 A/C 编队，压首回合入场伤害。
function blastPodDef(id, cautious = false) {
  registerEnemy({
    difficulty: { base: 2, floorMin: 2, floorMax: 16 },
    id, name: '爆囊',
    createUnit: () => new Enemy({ defId: id, name: '爆囊', maxHp: 28 }),
    onBattleStart(ctx, unit) {
      ctx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'blastFuse', stacks: 3,
      }));
    },
    act(actx) {
      const { unit, player } = actx;
      if (cautious && unit.actionIndex === 0) {
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: unit, effectId: 'momentum', stacks: 2,
        }));
        actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 4 }));
        return;
      }
      const phase = (((cautious ? unit.actionIndex - 1 : unit.actionIndex) % 3) + 3) % 3;
      if (phase === 0) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: 4 + unit.getStat('attack'),
        }));
      } else if (phase === 1) {
        actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 6 }));
      }
      // phase 2：原地待爆（引线在回合结束自然走）
    },
    getIntention: (unit) => {
      const atk = unit.getStat('attack');
      const fuse = unit.getEffectStacks('blastFuse');
      const boom = `爆炸引线${fuse}：归零时对玩家阵营全体炸 14（击杀它=拆弹）`;
      if (cautious && unit.actionIndex === 0) {
        return { kinds: ['defend', 'buff'], shield: 4, note: `缩囊蓄势：护盾+4、蓄势+2。${boom}` };
      }
      const phase = (((cautious ? unit.actionIndex - 1 : unit.actionIndex) % 3) + 3) % 3;
      if (phase === 0) return { kinds: ['attack'], hits: 1, damage: 4 + atk, note: boom };
      if (phase === 1) return { kinds: ['defend'], shield: 6, note: `护盾+6。${boom}` };
      return { kinds: ['unknown'], note: `准备引爆！${boom}` };
    },
  });
}
blastPodDef('blastPod');        // A 类：攻4 → 盾6 → 待爆
blastPodDef('blastPodB', true); // B 类：缩囊蓄势（盾4+蓄势2）→ 攻4 → 盾6 → 待爆

// 石茧：拍0 破茧硬壳（盾15），拍1 蓄势10，拍2 攻6+盾10，拍3+ 攻3+盾6。69 血。
registerEnemy({
  difficulty: { base: 2, floorMin: 2, floorMax: 16 },
  id: 'stoneCocoon', name: '石茧',
  createUnit: () => new Enemy({ defId: 'stoneCocoon', name: '石茧', maxHp: 69 }),
  act(actx) {
    const { unit, player } = actx;
    if (unit.actionIndex === 0) {
      actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 15 }));
      return;
    }
    if (unit.actionIndex === 1) {
      actx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'momentum', stacks: 10,
      }));
      return;
    }
    const big = unit.actionIndex === 2;
    actx.kernel.submitInstruction(new DealDamageInstruction({
      source: unit, target: player, amount: (big ? 6 : 3) + unit.getStat('attack'),
    }));
    actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: big ? 10 : 6 }));
  },
  getIntention: (unit) => {
    const atk = unit.getStat('attack');
    if (unit.actionIndex === 0) {
      return { kinds: ['defend'], shield: 15, note: '破茧：自身护盾+15' };
    }
    if (unit.actionIndex === 1) {
      return { kinds: ['buff'], note: '蓄势+10' };
    }
    return unit.actionIndex === 2
      ? { kinds: ['attack', 'defend'], hits: 1, damage: 6 + atk, shield: 10, note: '自身护盾+10' }
      : { kinds: ['attack', 'defend'], hits: 1, damage: 3 + atk, shield: 6, note: '自身护盾+6' };
  },
});

// 岩螺：蓄势引擎——拍1 缩壳（盾10+回8+蓄势3），拍2 攻1×4（蓄势让每段都吃加成）。73 血。
// 拖得越久打越疼，但本体血厚难秒：打还是磨的节奏题。
registerEnemy({
  difficulty: { base: 4, floorMin: 2, floorMax: 16 },
  id: 'rockSnail', name: '岩螺',
  createUnit: () => new Enemy({ defId: 'rockSnail', name: '岩螺', maxHp: 73 }),
  act(actx) {
    const { unit, player } = actx;
    if (unit.actionIndex % 2 === 0) {
      actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 10 }));
      actx.kernel.submitInstruction(new ApplyHealInstruction({ target: unit, amount: 8 }));
      actx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'momentum', stacks: 3,
      }));
    } else {
      const per = 1 + unit.getStat('attack'); // 蓄势由 momentum 的 PRE 订阅统一加，不双计
      for (let i = 0; i < 4; i++) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: per,
        }));
      }
    }
  },
  getIntention: (unit) => (unit.actionIndex % 2 === 0
    ? { kinds: ['defend', 'buff'], shield: 10, note: '缩壳：自身护盾+10、回复8、蓄势+3' }
    : { kinds: ['attack'], hits: 4,
        damage: 1 + unit.getStat('attack'),   // 蓄势由 withMomentumBonus 统一计入预告
        note: `蓄势${unit.getEffectStacks('momentum')}：每段伤害+${unit.getEffectStacks('momentum')}` }),
});

// 刺刺草：春风——第一次死亡后隔 1 回合以 14 血复苏；两拍循环：藤鞭（攻6）→
// 分泌毒液（中毒3，不攻击）。血量 17–22 随机（生成器定档）。B 变体从分泌拍起步（错拍出题）。
// T 变体：不会复苏（腐败之源的召唤物，无难度元数据 = 不进通配池）。
function thornWeedDef(id, startBeat = 0, tiny = false) {
  registerEnemy({
    ...(tiny ? {} : { difficulty: { base: 2, floorMin: 2, floorMax: 16 } }),
    id, name: '刺刺草',
    createUnit: () => new Enemy({ defId: id, name: '刺刺草', maxHp: 19, actionIndex: startBeat }),
    ...(tiny ? {} : reviveKit({ times: 1, hp: 14 })),
    act(actx) {
      const { unit, player } = actx;
      if (unit.actionIndex % 2 === 0) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: 6 + unit.getStat('attack'),
        }));
      } else {
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: player, effectId: 'poison', stacks: 3,
        }));
      }
    },
    getIntention: (unit) => {
      const revive = tiny ? '' : '（春风：第一次死亡后复苏）';
      return unit.actionIndex % 2 === 0
        ? { kinds: ['attack'], hits: 1, damage: 6 + unit.getStat('attack'), note: `藤鞭${revive}` }
        : { kinds: ['debuff'], note: `分泌毒液：中毒3${revive}` };
    },
  });
}
thornWeedDef('thornWeed');
thornWeedDef('thornWeedB', 1); // B 类：从第二拍（分泌毒液）起步
thornWeedDef('thornWeedT', 0, true); // T 类：不会复苏（Boss 召唤物）

// 腐食甲虫：出场自带甲壳2（主级伤害减半/层）。三拍循环：啃食牌库顶1张（不攻击）→
// 攻7 → 攻7。B 类：首拍获得甲壳1（不攻击），第 2 拍起接正常循环——只配
// 草地大麻烦B 编队，压首回合入场伤害。
function carrionBeetleDef(id, cautious = false) {
  registerEnemy({
    difficulty: { base: 2, floorMin: 2, floorMax: 16 },
    id, name: '腐食甲虫',
    createUnit: () => new Enemy({ defId: id, name: '腐食甲虫', maxHp: 27 }),
    onBattleStart(ctx, unit) {
      ctx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'shell', stacks: 2,
      }));
    },
    act(actx) {
      const { unit, player, battleState: bs } = actx;
      if (cautious && unit.actionIndex === 0) {
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: unit, effectId: 'shell', stacks: 1,
        }));
        return;
      }
      const phase = (((cautious ? unit.actionIndex - 1 : unit.actionIndex) % 3) + 3) % 3;
      if (phase === 0) {
        const top = bs.zones.deck[0];
        if (top) {
          // source = 啃食者：舞台把牌库顶卡飞向甲虫口部咬碎（gnawDeck 演出链）
          actx.kernel.submitInstruction(new BurnCardInstruction({ uniqueID: top.uniqueID, source: unit }));
        }
        return;
      }
      actx.kernel.submitInstruction(new DealDamageInstruction({
        source: unit, target: player, amount: 7 + unit.getStat('attack'),
      }));
    },
    getIntention: (unit) => {
      const atk = unit.getStat('attack');
      if (cautious && unit.actionIndex === 0) {
        return { kinds: ['buff'], note: '硬化：自身甲壳+1' };
      }
      const phase = (((cautious ? unit.actionIndex - 1 : unit.actionIndex) % 3) + 3) % 3;
      return phase === 0
        ? { kinds: ['strongDebuff'], note: '啃食：吃掉你的牌库顶1张（本场消化）' }
        : { kinds: ['attack'], hits: 1, damage: 7 + atk };
    },
  });
}
carrionBeetleDef('carrionBeetle');      // A 类：啃食牌库顶 → 攻7 → 攻7
carrionBeetleDef('carrionBeetleB', true); // B 类：首拍甲壳+1（不攻击）→ 正常循环

// 掘地鼹鼠：三拍蓄爆循环——首拍突袭7，然后 盾20 → 恢复16 → 攻18。48 血。
// 自愈+厚盾+大单发，是一只完整的「马拉松检查」。
registerEnemy({
  difficulty: { base: 3, floorMin: 2, floorMax: 16 },
  id: 'diggerMole', name: '掘地鼹鼠',
  createUnit: () => new Enemy({ defId: 'diggerMole', name: '掘地鼹鼠', maxHp: 48 }),
  act(actx) {
    const { unit, player } = actx;
    if (unit.actionIndex === 0) {
      actx.kernel.submitInstruction(new DealDamageInstruction({
        source: unit, target: player, amount: 7 + unit.getStat('attack'),
      }));
      return;
    }
    const phase = (unit.actionIndex - 1) % 3;
    if (phase === 0) {
      actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 20 }));
    } else if (phase === 1) {
      actx.kernel.submitInstruction(new ApplyHealInstruction({ target: unit, amount: 16 }));
    } else {
      actx.kernel.submitInstruction(new DealDamageInstruction({
        source: unit, target: player, amount: 18 + unit.getStat('attack'),
        tags: ['heavy'],   // 重击档：敌方命中演出（enemyHitFx）
      }));
    }
  },
  getIntention: (unit) => {
    const atk = unit.getStat('attack');
    if (unit.actionIndex === 0) return { kinds: ['attack'], hits: 1, damage: 7 + atk, note: '突袭' };
    const phase = (unit.actionIndex - 1) % 3;
    if (phase === 0) return { kinds: ['defend'], shield: 20, note: '掘洞：自身护盾+20' };
    if (phase === 1) return { kinds: ['buff'], note: '掘洞恢复：回复16' };
    return { kinds: ['heavy'], hits: 1, damage: 18 + atk, note: '重击' };
  },
});

// 静电毛球：电动（每有一个友军攻击+3，友军增减即时反映面板）——集群越厚它越凶。
// 两拍循环：拍0 电击（攻4）并为友军全员蓄势+1，拍1 防御12。
// 血量 21–38 随机（生成器定档）。
// B 类：固定 17 血、起始节拍=防御拍（错开集群的开局输出峰）——
// 只进静电草地 A/B 编队替换一只。
function staticPuffDef(id, maxHp, startBeat = 0) {
  registerEnemy({
    difficulty: { base: 2, floorMin: 2, floorMax: 16 },
    id, name: '静电毛球',
    createUnit: () => new Enemy({ defId: id, name: '静电毛球', maxHp, actionIndex: startBeat }),
    onBattleStart(ctx, unit) {
      ctx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'dynamo', stacks: 1,
      }));
    },
    act(actx) {
      const { unit, player, battleState: bs } = actx;
      if (unit.actionIndex % 2 === 1) {
        actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 12 }));
        return;
      }
      actx.kernel.submitInstruction(new DealDamageInstruction({
        source: unit, target: player,
        amount: 4 + unit.getStat('attack', bs), // 蓄势走 PRE 订阅（防双计）
      }));
      for (const e of aliveEnemies(bs)) {
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: e, effectId: 'momentum', stacks: 1,
        }));
      }
    },
    getIntention: (unit, battleState) => {
      if (unit.actionIndex % 2 === 1) return { kinds: ['defend'], shield: 12, note: '护盾+12' };
      const atk = unit.getStat('attack', battleState);
      const friends = battleState
        ? aliveEnemies(battleState).filter(u => u !== unit && !u.isDead()).length : 1;
      return { kinds: ['attack', 'strongBuff'], hits: 1,
        damage: 4 + atk,   // 蓄势由 withMomentumBonus 统一计入预告
        note: `电动（友军${friends}名：攻击+${3 * friends}），友军全员蓄势+1` };
    },
  });
}
staticPuffDef('staticPuff', 29);  // 基础：21–38 随机（生成器覆盖 maxHp）
staticPuffDef('staticPuffB', 17, 1); // B 类：固定 17 血、从防御拍起步

// 嗡嗡虫 A/B（塞卡干扰位，成群出现）：登场闪避1；三拍循环——A 类先塞后打，B 类先打后塞。
// 迷眼粉尘塞牌库随机位（抽到手上才开始计时），尾拍是 2×3 的多段撞击。血量 22–27 随机（生成器定档）。
function buzzbugDef(id, firstIsAttack) {
  registerEnemy({
    id, name: '嗡嗡虫',
    difficulty: { base: 2, floorMin: 2, floorMax: 16 },
    createUnit: () => new Enemy({ defId: id, name: '嗡嗡虫', maxHp: 24 }),
    onBattleStart(ctx, unit) {
      ctx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'dodge', stacks: 1,
      }));
    },
    act(actx) {
      const { unit, player } = actx;
      // 首拍恒为 phase 0（见 slimelet 同款注释）：firstIsAttack=true 首拍攻1×4、
      // false 首拍振翅塞粉尘（⚠ 三目方向易倒置——写反会让 A/B 行为与文档对调）。
      const phase = unit.actionIndex % 3;
      const swarm = phase === 2;
      const jab = phase === (firstIsAttack ? 0 : 1);
      if (swarm) {
        for (let i = 0; i < 3; i++) {
          actx.kernel.submitInstruction(new DealDamageInstruction({
            source: unit, target: player, amount: 2 + unit.getStat('attack'),
          }));
        }
      } else if (jab) {
        for (let i = 0; i < 4; i++) {
          actx.kernel.submitInstruction(new DealDamageInstruction({
            source: unit, target: player, amount: 1 + unit.getStat('attack'),
          }));
        }
      } else {
        for (let i = 0; i < 2; i++) {
          actx.kernel.submitInstruction(new AddCardInstruction({
            defId: 'dustCloud', toZone: 'deck', index: 'random',
          }));
        }
      }
    },
    getIntention: (unit) => {
      const atk = unit.getStat('attack');
      const phase = unit.actionIndex % 3;
      if (phase === 2) return { kinds: ['attack'], hits: 3, damage: 2 + atk };
      const jab = phase === (firstIsAttack ? 0 : 1);
      return jab
        ? { kinds: ['attack'], hits: 4, damage: 1 + atk }
        : { kinds: ['debuff'], note: '振翅：2张迷眼粉尘塞入你的牌库' };
    },
  });
}
buzzbugDef('buzzbugA', false); // A 类：拍1 塞粉尘 → 拍2 撞×4 → 拍3 撞×3
buzzbugDef('buzzbugB', true);  // B 类：拍1 撞×4 → 拍2 塞粉尘 → 拍3 撞×3

// 腐败根须：会复苏的持续输出位——无限复活（死后 1 回合、固定 11 血；作为场上最后一只
// 被击杀时战斗即刻胜利，复苏不触发）。首现 15 血。三拍循环：攻4 → 攻2×3 → 蓄势2。
// B 变体：从第三拍（蓄势）起步，错开群根须的开局输出峰；
// T 变体：不会复苏且没有第三拍（腐败之源的召唤物）。
// 无难度元数据 = 不进通配/精英池，只经根须主题战固定槽/Boss 召唤出场。
function rottenRootDef(id, startBeat = 0, tiny = false) {
  registerEnemy({
    ...(id === 'rottenRoot' ? { difficulty: { base: 2, floorMin: 2, floorMax: 16 } } : {}),
    id, name: '腐败根须',
    createUnit: () => new Enemy({ defId: id, name: '腐败根须', maxHp: 15, actionIndex: startBeat }),
    ...(tiny ? {} : reviveKit({ times: Infinity, hp: 11 })),
    act(actx) {
      const { unit, player } = actx;
      const phase = unit.actionIndex % (tiny ? 2 : 3);
      if (phase === 0) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: 4 + unit.getStat('attack'),
        }));
      } else if (phase === 1) {
        for (let i = 0; i < 3; i++) {
          actx.kernel.submitInstruction(new DealDamageInstruction({
            source: unit, target: player, amount: 2 + unit.getStat('attack'),
          }));
        }
      } else {
        actx.kernel.submitInstruction(new AddEffectInstruction({
          target: unit, effectId: 'momentum', stacks: 2,
        }));
      }
    },
    getIntention: (unit) => {
      const revive = tiny ? '' : '复苏：死后1回合复活。';
      const atk = unit.getStat('attack');
      const phase = unit.actionIndex % (tiny ? 2 : 3);
      if (phase === 0) return { kinds: ['attack'], hits: 1, damage: 4 + atk, note: revive };
      if (phase === 1) return { kinds: ['attack'], hits: 3, damage: 2 + atk, note: revive };
      return { kinds: ['buff'], note: `蓄势+2。${revive}` };
    },
  });
}
rottenRootDef('rottenRoot');
rottenRootDef('rottenRootB', 2);
rottenRootDef('rottenRootT', 0, true); // T 类：不复苏、无蓄势拍（Boss 召唤物）

// 腐败树心：血厚版根须——同样无限复苏（留到最后杀即终结），死后 2 回合才复活（玩家
// 有 2 回合喘息）。59 血。三拍：护盾10 → 攻3×3 → 蓄势3（长战渐强）。
registerEnemy({
  difficulty: { base: 3, floorMin: 2, floorMax: 16 },
  id: 'rottenTreeHeart', name: '腐败树心',
  createUnit: () => new Enemy({ defId: 'rottenTreeHeart', name: '腐败树心', maxHp: 59 }),
  ...reviveKit({ times: Infinity, breathTurns: 2 }),
  act(actx) {
    const { unit, player } = actx;
    const phase = unit.actionIndex % 3;
    if (phase === 0) {
      actx.kernel.submitInstruction(new GainShieldInstruction({ target: unit, amount: 10 }));
    } else if (phase === 1) {
      for (let i = 0; i < 3; i++) {
        actx.kernel.submitInstruction(new DealDamageInstruction({
          source: unit, target: player, amount: 3 + unit.getStat('attack'),
        }));
      }
    } else {
      actx.kernel.submitInstruction(new AddEffectInstruction({
        target: unit, effectId: 'momentum', stacks: 3,
      }));
    }
  },
  getIntention: (unit) => {
    const atk = unit.getStat('attack');
    const note = '复苏：死后2回合复活';
    const phase = unit.actionIndex % 3;
    if (phase === 0) return { kinds: ['defend'], note: `自身护盾+10。${note}` };
    if (phase === 1) return { kinds: ['attack'], hits: 3, damage: 3 + atk, note };
    return { kinds: ['buff'], note: `蓄力：自身蓄势+3${note ? `（${note}）` : ''}` };
  },
});

// 灵脉虹吸的黑名单：纯玩家侧触发逻辑（偷过去语义反转）与内部计数轨不可偷。
// blastFuse 仍是敌方式倒计时——玩家挂着只会炸自己，不可偷。
// bosses.js 的吞噬者（灵脉虹吸）同表共用——此前它引用了未导出的本表（潜在 ReferenceError）。
export const ESSENCE_STEAL_BLACKLIST = new Set(['naqi', 'blastFuse', 'fusion']);
