import Player, { PLAYER_BASE_HP, PLAYER_BASE_AP, PLAYER_BASE_MANA } from '../state/player.js';
import { createSkillRuntime } from '../state/skillRuntime.js';
import { BODY_STARTER_DECK } from '../content/bodySkills.js';
import { createNullPresenter } from '../presenter.js';
import { canUseSkill } from '../skills/helpers.js';
import {
  startBattle, playerUseSkill, playerEndTurn, playerDumpCards, isBattleFinished, respondInput,
} from '../flow/battle.js';
import {
  createRun, enterBattle, createRunBattle, finishBattle, completeRewards, completeRoom,
  enterRoomFromPrep,
} from './runFlow.js';
import { deriveBattleSeed } from './towerLayout.js';
import { chooseSkillReward, chooseRewardPack, isRewardsClaimed } from './rewards.js';
import { chooseAscension, chooseAscensionAbility } from './ascension.js';
import { upgradableCards, beginTraining, trainDrawChoices, trainDraw, trainUpgrade, trainUpgradeStart, trainUpgradeModes } from './rooms/training.js';
import { campOptions, campRest, campRecoverRemi } from './rooms/camp.js';
import { getSkillDefinition } from '../skills/registry.js';
import { playEvent, eventView } from './rooms/event.js';

// Headless 整局 SDK（类比 BattleDriver，RUN_DESIGN §6.5）：一行驱动完整爬塔，
// 供 agent 批量验证流程正确性与（未来的）经济平衡/奖励分布。
//
// const d = new RunDriver({ seed: 7, totalFloors: 11 });
// d.start().runToEnd();
// d.expect(r => r.result === 'victory', '应当杀穿');
//
// 奖励领取、房间与进阶抉择走缺省直通（见 step 与 defaultRoomAction）。
// 占位输入应答：confirm → true；选牌类 → 候选前 min 个（满足下限的最小选择；无候选则空选择）。
// 确定性（不消耗 rng），保证同种子整局可复现；需要更聪明的抉择时用 onInput 钩子。
function defaultInputAnswer(request = {}) {
  if (request.kind === 'confirm') return true;
  const candidates = request.candidates ?? [];
  const count = Math.min(request.min ?? 1, candidates.length);
  return candidates.slice(0, count);
}

export class RunDriver {
  constructor({
    seed = 1,
    profile = null,
    totalFloors,                 // 覆盖塔高（故事模式/测试；缺省 = TOWER_TOTAL_FLOORS）
    deck = [...BODY_STARTER_DECK], // 缺省=现行初始卡组（bodySkills 导出，随平衡改动同步）
    abilities = [],              // 初始不带能力
    player = {},                 // Player 构造参数覆盖
    battlePolicy = null,         // (battle) => skillRuntime | { dump: uniqueIDs } | null（过回合）
    onBattleStep = null,         // (battle) => void：开战与每次输入处理后检查现场，包括终局
    onInput = null,              // (request) => selection（缺省=取候选前 N 个，见 defaultInputAnswer）
  } = {}) {
    this.opts = { seed, profile, totalFloors, deck, abilities, player, battlePolicy, onBattleStep, onInput };
    this.run = null;
    this.lastBattle = null;
    this.history = [];           // [{ floor, encounter, room }] 供确定性对账
  }

  start() {
    const { seed, profile, totalFloors, deck, abilities, player } = this.opts;
    this.run = createRun({
      seed, profile,
      ...(totalFloors !== undefined ? { totalFloors } : {}),
      player: new Player({ maxHp: PLAYER_BASE_HP, maxMana: PLAYER_BASE_MANA, maxActionPoints: PLAYER_BASE_AP, ...player }),
    });
    this.run.player.deck = deck.map(id => createSkillRuntime(id));
    this.run.player.abilities = abilities;
    return this;
  }

  get stage() { return this.run.gameStage; }
  get floor() { return this.run.floor; }
  get result() { return this.run.result; }
  isFinished() { return this.run.gameStage === 'end'; }

  // 打当前层战斗：策略驱动到终局，回写 run。
  fightBattle({ maxSteps = 400 } = {}) {
    const battle = createRunBattle(this.run, { presenter: createNullPresenter() });
    startBattle(battle);
    const { battlePolicy, onBattleStep } = this.opts;
    onBattleStep?.(battle);
    // 缺省策略同回合只打一次同一实例，避免两张零费过牌反复抽到彼此。
    const used = new Set();
    let turn;
    let steps = 0;
    while (!isBattleFinished(battle)) {
      if (++steps > maxSteps) throw new Error(`战斗超过 ${maxSteps} 步，疑似卡死（floor=${this.run.floor}）`);
      if (battle.battleState.pendingInput) {
        // 占位应答策略：结算期输入一律取候选前 N 个（确定性，供整局跑通与复现）。
        // 需要更聪明的抉择时用 onInput 钩子覆盖（缺省不改变随机流）。
        const { request } = battle.battleState.pendingInput;
        const selection = this.opts.onInput
          ? this.opts.onInput(request)
          : defaultInputAnswer(request);
        respondInput(battle, selection);
        onBattleStep?.(battle);
        continue;
      }
      const bs = battle.battleState;
      if (turn !== bs.turn.count) {
        turn = bs.turn.count;
        used.clear();
      }
      const pick = battlePolicy
        ? battlePolicy(battle)
        : bs.zones.hand.find(s => !used.has(s.uniqueID) && canUseSkill(battle.ctx, s));
      if (pick?.dump) {
        if (!playerDumpCards(battle, pick.dump)) throw new Error('战斗策略选择了不可弃的牌');
      } else if (pick) {
        if (!playerUseSkill(battle, pick.uniqueID)) throw new Error('战斗策略选择了不可用的牌');
        used.add(pick.uniqueID);
      } else if (!playerEndTurn(battle)) throw new Error('未处在可结束回合的状态');
      onBattleStep?.(battle);
    }
    this.lastBattle = battle;
    finishBattle(this.run, battle.ctx.kernel.verdict, battle);
    return this;
  }

  // 推进阶段机一步（end 时返回 false）。prep 按楼层 kind 分岔——
  // 战斗类层开打，房间类层进房；挑战事件经 completeRoom 的 pendingOutcome 切
  // 'battle'（不经 prep，直接打）或房内换房（回 'room' 再走一步）。
  step() {
    switch (this.run.gameStage) {
      case 'prep': {
        if (this.run.encounter?.length) {
          const { floor, encounter } = this.run;
          enterBattle(this.run);
          this.fightBattle();
          if (this.run.gameStage === 'reward') this.history.push({ floor, encounter, room: null });
          return true;
        }
        enterRoomFromPrep(this.run);
        this.history.push({ floor: this.run.floor, encounter: null, room: this.run.currentRoom });
        return true;
      }
      case 'battle': // 挑战事件支路开战（pendingOutcome 切进来的，无 prep）
        this.fightBattle();
        return true;
      case 'reward':
        // 缺省领取策略：开第一个可用卡包并领首张候选
        if (!isRewardsClaimed(this.run)) {
          if (!this.run.rewards.packId) {
            chooseRewardPack(this.run, this.run.rewards.packs[0]);
          }
          chooseSkillReward(this.run, this.run.rewards.skillChoices[0] ?? null);
        }
        completeRewards(this.run);
        return true;
      case 'room':
        this.defaultRoomAction(this.run);
        // 训练开始那一刻可能把阶段切到 'ascension'（房内升阶）：本步到此为止，
        // 进阶在下一步解掉并回房，再下一步继续房内剩余部分（可选段/篝火）→ completeRoom。
        // completeRoom 的 pendingOutcome 出口（挑战开战/购物换房）同理：本步收，
        // 下一步按新阶段/新房继续。
        if (this.run.gameStage !== 'room') return true;
        completeRoom(this.run);
        return true;
      case 'ascension':
        chooseAscension(this.run, 'fire'); // 缺省加火灵脉
        if (this.run.ascensionOffer) {
          chooseAscensionAbility(this.run, this.run.ascensionOffer[0] ?? null);
        }
        return true;
      default:
        return false;
    }
  }

  // 房间缺省抉择（直通）：各房的最小默认行为
  defaultRoomAction(run) {
    switch (run.currentRoom) {
      case 'campTraining':
        // 必做训练（升阶，达标则本步切 'ascension' 由后续步解掉）→
        // 可选段缺省全做（4 选 1 取首张 + 尾款：优先 2C 模式逐张升，其次 1B）→（合并房）篝火。
        // 幂等：房内升阶回房后会再进本分支，已做的部分直接跳过。
        if (!run.roomData?.trained) {
          beginTraining(run);
          if (run.gameStage === 'ascension') break;
        }
        if (!run.roomData?.drawChoices && !run.roomData?.pendingUpgrade) {
          trainDrawChoices(run);
          trainDraw(run, run.roomData.drawChoices[0]);
        }
        // 尾款：未选模式先选（能 2C 就 2C，否则 1B），再逐张升该等阶首张
        //（twoC 要升满 2 张才清尾款——while 循环到清）
        while (run.roomData?.pendingUpgrade) {
          const pending = run.roomData.pendingUpgrade;
          if (typeof pending !== 'object' || !pending.mode) {
            const modes = trainUpgradeModes(run);
            trainUpgradeStart(run, modes.twoC.length >= 2 ? 'twoC' : 'oneB');
          }
          const tier = run.roomData.pendingUpgrade.mode === 'twoC' ? 'C' : 'B';
          const card = upgradableCards(run).find(rt => getSkillDefinition(rt.defId).tier === tier);
          if (!card) throw new Error('训练尾款候选意外耗尽（pendingUpgrade 未清但无可升卡）');
          trainUpgrade(run, card.uniqueID);
        }
        // 篝火：瑞米被打跑则找回，否则休整（保命优先）
        if (campOptions(run).includes('recoverRemi')) campRecoverRemi(run);
        else campRest(run);
        break;
      case 'campRest':
        // 休息事件房（无训练）：缺省休整一次（瑞米被打跑则先找回）
        if (campOptions(run).includes('recoverRemi')) campRecoverRemi(run);
        else campRest(run);
        break;
      case 'event': {
        // 固定事件（挑战/购物/休息/神话）多选项按种子确定性轮换（fuzz 覆盖全支路）；
        // 普通事件池也是同口径（不固定首选项）。
        const choices = eventView(this.run).choices.filter(ch => !ch.disabled && !ch.endsRun);
        const idx = choices.length > 1
          ? deriveBattleSeed(this.run.seed, this.run.floor) % choices.length : 0;
        playEvent(this.run, { choice: choices[idx]?.id ?? null });
        break;
      }
      default:
        break; // 商店房（三机同房）缺省不消费：不买不抽不存
    }
  }

  // 一行跑完整局
  runToEnd({ maxSteps = 1000 } = {}) {
    let steps = 0;
    while (!this.isFinished()) {
      if (++steps > maxSteps) throw new Error(`runToEnd 超过 ${maxSteps} 步，疑似卡死`);
      this.step();
    }
    return this;
  }

  expect(fn, msg = '断言失败') {
    if (!fn(this)) throw new Error(msg);
    return this;
  }
}
