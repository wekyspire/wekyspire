// 南孚宫的妖蝶。其他宫殿演员见 chapterActs.js，史莱姆沿用塔楼动作。
import { POWDER } from '../../../animator/palacePoses.js';
import { startPose } from '../../../animator/PoseMixer.js';
import { registerEnemyAct } from '../enemyAct.js';
import { scaleDust, arriveDust, unitH } from './fxPieces.js';
import { lampPulse } from '../../spells/blocks.js';

// 妖蝶鳞粉配色与体型档：从立绘派生（墨蓝灰体色提亮为粉紫中间调——过暗色乘
// 乘子会过曝或发闷；灰粉碎斑为暖白闪点；母体紫黑系换冷紫闪点，粉带更宽更慢、
// 粗鳞加量——大蝶不能只是换色）。
const NYMPH_DUST = {
  small: { color: [0.46, 0.42, 0.64], hot: [0.890, 0.824, 0.824] },
  mother: { color: [0.38, 0.30, 0.58], hot: [0.863, 0.776, 1.0], sizeK: 1.4, ms: 760 },
};

// 妖蝶·振翅鳞粉（nymph 系洗虚无拍）：悬停扑翼加速 → 双翅合拍
// （急收-弹开；粉在对拍气流里离体——粗鳞是翅缘甩脱的实物）→ 鳞粉锋飘向玩家
// （scaleDust：瓣团前缘 + 斑驳粉体 + 鳞闪）→ 抵达拍粉晕一蓬闪灭（虚无上身）。
function scaleDustPuff(pal) {
  const { color, hot, sizeK = 1, ms = 680 } = pal;
  return async ({ ctx, deps, unit, player }) => {
    const track = startPose(ctx, unit, POWDER);
    if (!track) return 'generic';
    await track.to(ctx, 'cast');
    if (ctx.killed || unit._dead) { track.release(); return; }
    const wing = unit.bodyAnchor(0.53, 0.52);
    const flakes = Math.round(3 * sizeK);
    for (const [u, v] of [[0.38, 0.62], [0.82, 0.29]]) {
      const at = unit.bodyAnchor(u, v);
      deps.particles?.spawn?.(at.x, at.y, {
        color: 0xd8ccc8, count: flakes, speed: 3.5, size: 0.9, ttl: 0.4, gravity: -12, z: at.z,
      });
    }
    ctx.spawn((c) => lampPulse(c, deps, {
      at: wing, color: [0.55, 0.48, 0.85], peak: 240, attackMs: 80, decayMs: 320,
    }));
    const recover = track.to(ctx).finally(track.release);
    const to = player
      ? { x: player.position.x, y: player.position.y + unitH(player) * 0.45, z: player.position.z ?? 0 }
      : null;
    if (to) {
      const { promise, arriveU } = scaleDust(ctx, deps, {
        from: wing, to, color, hot, height: 5.5 * sizeK, ms,
      });
      // 抵达拂过方向 = 航线前向（从蝶指向玩家，屏幕面内）：粉晕整体再掠 3 单位，
      // 碎粉带斜上初速 + 正重力上飘——粉从脸前扫过的尾劲（不是原地一蓬）
      const fdx = to.x - wing.x, fdy = to.y - wing.y;
      const fl = Math.hypot(fdx, fdy) || 1;
      const fx = fdx / fl, fy = fdy / fl;
      // ③ 抵达拍：锋头过身即刻起（细粉缓落 + 粉晕涨落）——spawn 但收进主协程
      // await（fire-and-forget 会被剧本收场的 onKill 链杀掉，340ms 只剩 206ms）
      const arriveJob = ctx.spawn(async (c) => {
        await c.wait(Math.round(arriveU * ms));
        if (c.killed) return;
        deps.particles?.spawn?.(to.x, to.y + 1, {
          color: 0x9a8ea8, count: 5, speed: 1.2, size: 0.8, ttl: 0.9,
          gravity: 2, vx: fx * 1.6, vy: 1.8, z: to.z,   // 斜上：粉往脸前上方飘
        });
        await arriveDust(c, deps, {
          at: to, color, hot,
          size: (player ? unitH(player) : 20) * 1.15 * sizeK,   // 身周粉晕 ≥ 玩家身高（8 只到 1/3 读不出「沾身」）
          drift: { dx: fx * 3, dy: fy * 3 },
        });
      });
      await promise;
      await recover;
      await arriveJob.promise;
      return;
    }
    await recover;
  };
}

export function registerChapter2EnemyFx() {
  // -- 妖蝶族（鳞粉：虚无洗入；攻击/护盾/滞气走通用，后续迭代）--
  for (const id of ['nymph', 'nymphB', 'nymphC', 'nymphD']) {
    registerEnemyAct(id, async (a) => {
      if (a.kinds.includes('debuff')) return scaleDustPuff(NYMPH_DUST.small)(a);
      return 'generic';
    });
  }
  // 母体：幻象首拍与虚无洗入同为鳞粉致幻语义，共用一动作；召唤/滞气走通用
  registerEnemyAct('motherNymph', async (a) => {
    if (a.kinds.includes('debuff')) return scaleDustPuff(NYMPH_DUST.mother)(a);
    return 'generic';
  });
}
