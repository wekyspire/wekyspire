// 立牌素材映射与缓存：defId/side → assets/stage/*.png。
// 缓存/订阅/就绪信号语义继承 ArtImageCache（与 CardArtCache 共用实现）；
// get() 未命中即发起异步加载并先返回 null（占位色块），
// 加载完成经 addOnLoad 订阅通知 Stage 补挂纹理（立牌纹理不带 hit map，无成对替换问题）。
// 实例为应用级共享单例（sharedUnitArtCache）：BattleStage/MapStage 共用一份，
// 跨舞台/跨战斗复用已解码图（各自 new 会导致头像等素材重复加载与解码）。

import { ArtImageCache, IMG_EXT_RE, indexArtUrls } from './imageCache.js';
import { PLAYER_SWORD_TIERS, playerSwordVariant } from './playerSwordArt.js';

// 大剑体系映射的纯逻辑部分在 playerSwordArt.js（不依赖 import.meta.glob，node 可测）；
// 此处 re-export 保持消费方（BattleStage/preload）只认 unitArt 一个入口。
export { PLAYER_SWORD_TIERS, playerSwordVariant };
//
// 视角约定（STAGE_DESIGN §0 用户手绘稿）：友军（玩家/队友）背对屏幕，敌军正对屏幕。
//   unit_xxx.{webp,png}      = 舞台用图（友军=背视图，敌军=正视图）
//   unit_xxx_front.{webp,png} = 正视图备用（幕间/图鉴等 UI 场景）
//   形态变体（Boss 转阶段换装）见 UNIT_ART_VARIANTS
// 素材经 tools/compress_art.py 转 WebP；查表按去扩展名匹配，新旧格式混放均可。

const ART_URLS = indexArtUrls(
  import.meta.glob('../../assets/stage/*.{png,jpg,jpeg,webp}', { eager: true, query: '?url', import: 'default' })
);

// defId → 立牌文件名；玩家（side==='player'）无 defId，固定 unit_player.png
// slimeB 复用史莱姆立绘：防攻变体，同种个体（史莱姆爆发压场位）
const UNIT_ART_FILES = Object.freeze({
  remi: 'unit_remi.png',
  slime: 'unit_slime.png',
  // slimeB 同理复用：防攻变体，同种个体（史莱姆爆发压场位）
  slimeB: 'unit_slime.png',
  slimelet: 'unit_slimelet.png',
  // A/B 行为变体（章1重写）复用基底立绘：同种个体，只是行动顺序不同
  slimeletA: 'unit_slimelet.png',
  slimeletB: 'unit_slimelet.png',
  hedgehog: 'unit_hedgehog.png',
  mossBallA: 'unit_mossBall.png',
  mossBallB: 'unit_mossBall.png',
  mossBallC: 'unit_mossBall.png',
  buzzbug: 'unit_buzzbug.png',
  buzzbugA: 'unit_buzzbug.png',
  buzzbugB: 'unit_buzzbug.png',
  swampAmbusher: 'unit_swampAmbusher.png',
  thornWeed: 'unit_thornWeed.png',
  // B 变体（分泌拍起步）：复用基底立绘
  thornWeedB: 'unit_thornWeed.png',
  carrionBeetle: 'unit_carrionBeetle.png',
  // B 变体（首拍硬化）：复用基底立绘
  carrionBeetleB: 'unit_carrionBeetle.png',
  staticPuff: 'unit_staticPuff.png',
  // B 变体（固定12血轻量位）：复用基底立绘
  staticPuffB: 'unit_staticPuff.png',
  diggerMole: 'unit_diggerMole.png',
  pufferToadA: 'unit_pufferToad.png',
  pufferToadB: 'unit_pufferToad.png',
  pufferToadC: 'unit_pufferToad.png',
  blastPod: 'unit_blastPod.png',
  blastPodB: 'unit_blastPod.png',
  stoneCocoon: 'unit_stoneCocoon.png',
  rockSnail: 'unit_rockSnail.png',
  wraith: 'unit_wraith.png',
  wraithA: 'unit_wraith.png',
  wraithB: 'unit_wraith.png',
  snowwolf: 'unit_snowwolf.png',
  rockPangolin: 'unit_rockPangolin.png',
  youngRakshasa: 'unit_youngRakshasa.png',
  // 章1 精英·腐败之主（暂借腐败之源立绘，专属美术待补）
  corruptLord: 'unit_corruptSource.png',
  // 腐败种子（腐败之主召唤物；暂借腐苔球立绘）
  corruptSeedA: 'unit_mossBall.png',
  corruptSeedB: 'unit_mossBall.png',
  corruptSeedC: 'unit_mossBall.png',
  pyro: 'unit_pyro.png',
  kardas: 'unit_kardas.png',
  pangolinKing: 'unit_pangolinKing.png',
  corruptSource: 'unit_corruptSource.png',
  rottenRoot: 'unit_rottenRoot.png',
  rottenRootB: 'unit_rottenRoot.png',
  rottenRootT: 'unit_rottenRoot.png',
  rottenTreeHeart: 'unit_rottenTreeHeart.png',
  thornWeedT: 'unit_thornWeed.png',
  mefm1: 'unit_mefm1.png',
  // ==== 第二章（南孚宫）：族底图一张，行为变体复用 ====
  bigSlime: 'unit_bigSlime.png',
  corpAssassin: 'unit_corpAssassin.png',
  corpAssassinB: 'unit_corpAssassin.png',
  corpGuard: 'unit_corpGuard.png',
  corpGuardB: 'unit_corpGuard.png',
  spy: 'unit_spy.png',
  spyB: 'unit_spy.png',
  killer: 'unit_killer.png',
  recruitGunner: 'unit_recruitGunner.png',
  recruitGunnerB: 'unit_recruitGunner.png',
  recruitGunnerC: 'unit_recruitGunner.png',
  nymph: 'unit_nymph.png',
  nymphB: 'unit_nymph.png',
  nymphC: 'unit_nymph.png',
  nymphD: 'unit_nymph.png',
  palaceGuard: 'unit_palaceGuard.png',
  ironGuard: 'unit_ironGuard.png',
  channeler: 'unit_channeler.png',
  apprentice: 'unit_apprentice.png',
  apprenticeB: 'unit_apprentice.png',
  apprenticeC: 'unit_apprentice.png',
  soldier: 'unit_soldier.png',
  burnBot: 'unit_burnBot.png',
  burnBotB: 'unit_burnBot.png',
  burnBotC: 'unit_burnBot.png',
  legionnaire: 'unit_legionnaire.png',
  legionnaireB: 'unit_legionnaire.png',
  sniper: 'unit_sniper.png',
  sniperB: 'unit_sniper.png',
  bugler: 'unit_bugler.png',
  motherNymph: 'unit_motherNymph.png',
  demolitions: 'unit_demolitions.png',
  hunter: 'unit_hunter.png',
  // 22 层南孚宫 Boss 池（BOSSES 设计 P1 立绘要点）
  knightCommander: 'unit_knightCommander.png',
  courtSquire: 'unit_courtSquire.png',
  candleWarden: 'unit_candleWarden.png',
  bishopMarchand: 'unit_bishopMarchand.png',
});

// 形态变体（`${defId}:${variant}` → 立牌文件）：Boss 转阶段换立绘（剧本 setArtVariant 触发）。
// 变体只换图、不换体量——立牌高仍按 UNIT_HEIGHT_FACTOR，宽由图片纵横比派生，
// 所以两张形态图必须**纵向同高**（横向可以差很多，火翼张开属正常）
const UNIT_ART_VARIANTS = Object.freeze({
  'pyro:p2': 'unit_pyro_p2.png',
  // 玩家大剑体系：佩戴大剑遗物时，骑士立绘随牌堆中斩链最高链位换图
  // （五档：铁剑 → 微光 → 灼热 → 炽烈 → 白金）；映射见 playerSwordArt.js
  'player:sword1': 'unit_player_sword1.png',
  'player:sword3': 'unit_player_sword3.png',
  'player:sword6': 'unit_player_sword6.png',
  'player:sword7': 'unit_player_sword7.png',
  'player:sword8': 'unit_player_sword8.png',
});

// 立牌相对高度系数（基准身高 26 世界单位 × baseScale）：
// 按角色体格调，不按图片像素——图已抠图裁边（像素高≈角色高，见 tmp/trim_unit_art.py），
// 所以系数直接决定「谁在画里比谁高」：Boss 必须压过骑士一头，否则新立绘会显得比队友还小
const UNIT_HEIGHT_FACTOR = Object.freeze({
  player: 0.92,
  remi: 0.62,
  slime: 0.6,
  bigSlime: 0.95,
  slimelet: 0.4,
  slimeletA: 0.4,
  slimeletB: 0.4,
  hedgehog: 0.5,
  mossBallA: 0.6,
  mossBallB: 0.6,
  mossBallC: 0.6,
  buzzbug: 0.45,
  buzzbugA: 0.45,
  buzzbugB: 0.45,
  swampAmbusher: 1.0,
  thornWeed: 0.55,
  thornWeedB: 0.55,
  thornWeedT: 0.55,
  carrionBeetle: 0.5,
  carrionBeetleB: 0.5,
  staticPuff: 0.55,
  staticPuffB: 0.55,
  diggerMole: 0.55,
  pufferToadA: 0.6,
  pufferToadB: 0.6,
  pufferToadC: 0.6,
  blastPod: 0.5,
  blastPodB: 0.5,
  stoneCocoon: 0.7,
  rockSnail: 0.55,
  wraith: 0.75,
  wraithA: 0.75,
  wraithB: 0.75,
  snowwolf: 0.95,
  rockPangolin: 1.0,
  youngRakshasa: 0.95,
  corruptLord: 1.0,
  corruptSeedA: 0.45,
  corruptSeedB: 0.45,
  corruptSeedC: 0.45,
  pyro: 1.02,
  // 章1 Boss 池（F11）与腐败家族
  kardas: 1.2,
  mefm1: 1.15,
  pangolinKing: 1.3,
  corruptSource: 1.05,
  rottenRoot: 0.55,
  rottenRootB: 0.55,
  rottenRootT: 0.55,
  rottenTreeHeart: 0.9,
  // 第二章（南孚宫）：人形按体格，虫形/机器人压档
  corpAssassin: 0.88,
  corpGuard: 0.85,
  spy: 0.9,
  killer: 0.98,
  recruitGunner: 0.8,
  nymph: 0.5,
  palaceGuard: 0.9,
  ironGuard: 0.95,
  channeler: 0.92,
  apprentice: 0.7,
  soldier: 0.9,
  burnBot: 0.65,
  legionnaire: 0.9,
  sniper: 0.9,
  bugler: 0.88,
  motherNymph: 0.9,
  demolitions: 0.98,
  hunter: 1.0,
  // 22 层南孚宫 Boss 池
  knightCommander: 1.25,
  courtSquire: 0.65,
  candleWarden: 1.2,
  bishopMarchand: 1.2,
});

export const STANDEE_BASE_HEIGHT = 26; // 世界单位（scale=1 时）

export function unitHeightFactor(defId, side) {
  if (side === 'player') return UNIT_HEIGHT_FACTOR.player;
  return UNIT_HEIGHT_FACTOR[defId] ?? 0.9;
}

export class UnitArtCache extends ArtImageCache {
  /** @param {string|null} variant 形态变体（如 'p2'）；未登记的组合回落到本图 */
  resolveUrl(defId, side, variant = null) {
    if (variant) {
      // 玩家无 defId（null）——变体 key 用 'player:' 前缀（大剑体系立绘档）
      const key = side === 'player' ? `player:${variant}` : `${defId}:${variant}`;
      const file = UNIT_ART_VARIANTS[key]
        ?? (side === 'player' ? 'unit_player.png' : UNIT_ART_FILES[defId]);
      return file ? (ART_URLS[file.replace(IMG_EXT_RE, '')] ?? null) : null;
    }
    const file = side === 'player' ? 'unit_player.png' : UNIT_ART_FILES[defId];
    return file ? (ART_URLS[file.replace(IMG_EXT_RE, '')] ?? null) : null;
  }

  /**
   * 同步取图：已加载 → HTMLImageElement；未加载 → 发起加载并返回 null；无素材 → null。
   */
  get(defId, side, variant = null) {
    const url = this.resolveUrl(defId, side, variant);
    return url ? this.getByUrl(url) : null;
  }

  /** 按文件名直接取图（如 'unit_player_front.png' 头像正视图），加载语义同 get()。 */
  getFile(file) {
    const url = ART_URLS[file.replace(IMG_EXT_RE, '')] ?? null;
    return url ? this.getByUrl(url) : null;
  }
}

// 应用级共享单例：BattleStage/MapStage 直接复用（node 单测无 document 不会触达）
export const sharedUnitArtCache = new UnitArtCache();
