import { aliveEnemies } from '../../state/battleState.js';
import { heldForEnemy } from '../../skills/helpers.js';
import { ApplyDamageInstruction, DealDamageInstruction } from '../../instructions/combat.js';
import { shift, strike, guard, shield, heal, effect, others, played } from './actionPlan.js';

// 第二章 · 雨夜交班。铁卫可以用连击逐枚卸掉电荷，也能攒大牌直接打断。
const city = base => ({ base, floorMin: 12, floorMax: 21 });
const rodKey = unit => 'wireGuard:' + unit.uniqueID;
shift({
  id: 'wireGuard', name: '引雷铁卫', hp: 64, difficulty: city(6),
  onBattleStart({ kernel }, unit) {
    const key = rodKey(unit);
    kernel.addSubscription({
      when: ApplyDamageInstruction, phase: 'post', owner: key,
      filter: (hit, { battleState: bs }) => hit.target === unit && hit.type === 'major'
        && hit.source?.side === 'player' && bs.turn.side === 'player' && unit.actionIndex % 2 === 1,
      react(_, { battleState: bs }) {
        const s = bs.scratch;
        const count = s[key + ':turn'] === bs.turn.count ? s[key] : 0;
        s[key] = Math.min(4, count + 1);
        s[key + ':turn'] = bs.turn.count;
      },
    });
  },
  read(u, bs) {
    if (u.actionIndex % 2 === 0) return guard(10, '竖起四根引雷针。下次放电前，每挨一段攻击就少放一道雷。', 'rodUp', [u]);
    const key = rodKey(u);
    const n = bs.scratch[key + ':turn'] === bs.turn.count ? bs.scratch[key] : 0;
    if (n === 4) return {
      intent: { kinds: ['idle'], note: '四根针都已接地，本次放电落空。', fx: 'grounded' },
      perform() {},
    };
    return strike(u, 5, '每命中它一段攻击，落雷就少一道。打在护盾上也算。', 'forkedBolt', { hits: 4 - n });
  },
});

shift({
  id: 'lateBugler', name: '点名号手', hp: 46, difficulty: city(4),
  read(u, bs) {
    const allies = others(u, bs);
    if (u.actionIndex % 2 === 0 && allies.length) {
      return guard(8, '集合。只给身边的同伴加盾，自己没有。', 'muster', allies);
    }
    return strike(u, 5, '每个在场的敌人应一声，包括号手自己。', 'rollCall', { hits: 1 + allies.length });
  },
});

shift({
  id: 'lampClerk', name: '灯税吏', hp: 53, difficulty: city(5),
  read(u, bs) {
    if (u.actionIndex % 2) return strike(u, 4, '拨两下算盘。', 'abacus', { hits: 2 });
    if (played(bs) < 3) return strike(u, 12, '本回合打满三张牌就免税，还能获得纳气 1。', 'abacus');
    return {
      intent: { kinds: ['idle'], note: '已缴清。本次不攻击，给你纳气 1。', fx: 'receipt' },
      perform: ctx => effect(ctx, ctx.player, 'naqi', 1),
    };
  },
});

// 第三章 · 旧渡口。回声听招式，井钟听拍数。钳住峰值，给高频牌组留出换招余地。
const ruins = base => ({ base, floorMin: 23, floorMax: 32 });
shift({
  id: 'echoShade', name: '学舌的游魂', hp: 66, difficulty: ruins(6),
  read(u, bs) {
    const cards = bs.history.turn.playedCards;
    const repeats = cards.length - new Set(cards).size;
    return strike(u, 5, '本回合每重复打出一张相同的牌，多一声回音。最多四声。', 'echo',
      { hits: 1 + Math.min(3, repeats) });
  },
});

shift({
  id: 'wellBell', name: '井下鸣钟', hp: 58, difficulty: ruins(5),
  read(u, bs) {
    if (u.actionIndex % 2) return strike(u, 7, '余音。', 'echo');
    const loud = played(bs) % 2 === 1;
    return strike(u, loud ? 16 : 3, '本回合出牌张数为奇数时重鸣，偶数时轻鸣。', 'wellRing',
      { kind: loud ? 'heavy' : 'attack' });
  },
});

shift({
  id: 'tabletMender', name: '补碑匠', hp: 54, difficulty: ruins(5),
  read(u, bs) {
    const [target] = others(u, bs).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
    if (!target || u.actionIndex % 2) return strike(u, 4, '掷出两把石凿。', 'chisel', { hits: 2 });
    if (target.hp === target.maxHp) return guard(10, '给' + target.name + '补上一层石灰。', 'patch', [target]);
    return {
      intent: { kinds: ['buff'], note: '修补生命比例最低的同伴，给' + target.name + '恢复 14 生命。', fx: 'patch', targets: [target.uniqueID] },
      perform: ctx => heal(ctx, target, 14),
    };
  },
});

shift({
  id: 'bridgeStatue', name: '断桥守像', hp: 85, difficulty: ruins(7),
  read(u, bs) {
    if (u.actionIndex % 3 === 0) return guard(12, '拦路。只剩它一个时会举起双锤。', 'stoneGate', [u]);
    const alone = !others(u, bs).length;
    return strike(u, 10, '只剩它一个时连续砸两次。', 'stoneGate',
      { kind: alone ? 'heavy' : 'attack', hits: alone ? 2 : 1 });
  },
});

shift({
  id: 'ferryKeeper', name: '末班摆渡人', hp: 172, difficulty: { ...ruins(16), elite: true },
  read(u, bs, player) {
    switch (u.actionIndex % 3) {
      case 0: {
        const kept = heldForEnemy(bs, player).filter(c => !c.isActivated).length;
        return strike(u, 19 - 4 * Math.min(3, kept), '压舱。每留一张未咏唱的手牌，伤害减少 4 点，最多三张。', 'ferry',
          { kind: kept < 2 ? 'heavy' : 'attack' });
      }
      case 1: return {
        intent: { kinds: ['defend', 'buff'], shield: 14, note: '返航。自身获得 14 护盾和 2 力量。', fx: 'fogBank' },
        perform(ctx) { shield(ctx, u, 14); effect(ctx, u, 'strength', 2); },
      };
      default: return strike(u, 7, '顶着逆流连撑三篙。', 'ferry', { hits: 3 });
    }
  },
});

// 第四章 · 观星台。子午仪的校准拍能让它反伤自己。校星员看的是本回合实付魏启。
const sky = base => ({ base, floorMin: 34, floorMax: 43 });
shift({
  id: 'meridianEye', name: '子午仪', hp: 115, difficulty: sky(10),
  read(u, bs) {
    if (u.actionIndex % 2) return strike(u, 6, '扫过两条刻线。', 'meridian', { hits: 2 });
    if (played(bs) !== 2) return strike(u, 21, '恰好打出两张牌结束回合，光束会折回仪器。', 'meridian', { kind: 'heavy' });
    return {
      intent: { kinds: ['idle'], note: '光束对准了镜面。本次改为自身失去 22 生命。', fx: 'reflect' },
      perform: ctx => ctx.kernel.submitInstruction(new DealDamageInstruction({
        source: u, target: u, amount: 22, type: 'minor', pierce: true,
      })),
    };
  },
});

shift({
  id: 'starReader', name: '校星员', hp: 79, difficulty: sky(8),
  read(u, bs) {
    if (u.actionIndex % 3 === 0) return guard(8, '给所有同伴和自己加盾。', 'stars', aliveEnemies(bs));
    const cost = bs.history.turn.manaConsumed;
    return strike(u, 6, '每实付 1 点魏启就少射一颗星，最少一颗。', 'stars', { hits: Math.max(1, 3 - cost) });
  },
});

shift({
  id: 'pageBinder', name: '缀页童', hp: 57, difficulty: sky(7),
  read(u, bs) {
    const [target] = others(u, bs).sort((a, b) => b.maxHp - a.maxHp);
    if (!target || u.actionIndex % 2) return strike(u, 4, '连掷三枚装订针。', 'needles', { hits: 3 });
    return {
      intent: { kinds: ['strongBuff'], note: '给' + target.name + '缝上 2 层甲壳。', fx: 'stitch', targets: [target.uniqueID] },
      perform: ctx => effect(ctx, target, 'shell', 2),
    };
  },
});

shift({
  id: 'nightPress', name: '夜印机', hp: 120, difficulty: sky(11),
  read(u, bs) {
    const key = 'nightPress:' + u.uniqueID;
    if (u.actionIndex % 2 === 0) return {
      intent: { kinds: ['defend'], shield: 14, note: '制版。记下你这回合出牌的张数，下次每张印一发，最少一发，最多五发。', fx: 'print' },
      perform(ctx) {
        bs.scratch[key] = Math.max(1, Math.min(5, played(bs)));
        shield(ctx, u, 14);
      },
    };
    return strike(u, 6, '开印。发射次数在上次制版时已经确定。', 'inkShots', { hits: bs.scratch[key] ?? 1 });
  },
});
