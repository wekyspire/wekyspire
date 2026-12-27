// 剧本注册表：
// 一文件一剧本，显式装配（不用 import.meta.glob——与 core 内容注册表同律）。
//   bosses/     Boss 转阶段/特殊战斗演出（core 经 presenter.playScript 触发）
//   enemies/    小怪演出：逐章文件（chapter1/chapter2）、起手族模板（families）、
//               形体件库（fxPieces）
//   enemyAct.js 敌方行动起手剧本（core aiAct 经 presenter.playScript 触发）
// Boss 专属机位跟 Boss 剧本同文件（随 pushOverride 的 controller.poses 登记）。
// 取用口：BattleStage 的 ANIM_SCRIPT 节拍、cutscene 播放器的 fx 步骤，都按 id 查 getScript。
// 剧本签名：async (sctx) => {}；sctx = {
//   ctx        协程原语（tween/custom/wait/waitEvent/spawn/onKill，见 fx/script.js）
//   args       core 侧透传的标量参数（unit 等一律 uniqueID 标量，wire 可序列化）
//   cast       命名寻址注册表（unit:<uniqueID> / role:player / prop:* / light:*）
//   particles / shake / vignette   舞台 FX 服务
//   camera     CameraDirector（flyTo/pushOverride；Boss 专属机位写本文件 poses）
//   notify     PCG 道具单向事件口（fx/notify.js）
//   releaseBeat()  **提前放行本 ANIM_SCRIPT 节拍**（幂等）：sequencer 立刻泵后续指令，
//              剧本自身继续跑完剩余演出——「扫射半途就播命中拍」这类并行演出用。
//              不按时调用则由剧本结束时自动放行（默认阻塞语义）。
//   onStageDispose(fn)  舞台寿命钩子——**常驻**效果（场景覆写/emitter/烧痕）的收尾
//              挂这里；ctx.onKill 在剧本正常收尾也会触发，挂它会误收常驻演出
//   unitById(uniqueID) → UnitObject|null（多部件寻址：unit.parts.get(key) ?? unit，
//              或 unit.partOrRoot(key) 回落根）
//   scene / uiScene   世界/ UI 场景根（blocks.js 基础块组 deps 袋用）
// }
// 节拍语义：ANIM_SCRIPT 是阻塞节拍——剧本跑完才 finish；未知 id 静默回落收拍（不炸队列）。
import { registerPyroScripts } from './bosses/pyro.js';
import { registerKardasScripts } from './bosses/kardas.js';
import { registerMefm1Scripts } from './bosses/mefm1.js';
import { registerPangolinKingScripts } from './bosses/pangolinKing.js';
import { registerCorruptSourceScripts } from './bosses/corruptSource.js';
import { registerEnemyActScript } from './enemyAct.js';
import { registerChapter1EnemyFx } from './enemies/chapter1.js';
import { registerChapter2EnemyFx } from './enemies/chapter2.js';
import { registerChapterActs } from './enemies/chapterActs.js';

const REG = new Map();

export function registerScript(id, fn) {
  if (REG.has(id)) console.warn(`[fx/scripts] 剧本重名覆盖：${id}`);
  REG.set(id, fn);
  return fn;
}

export function getScript(id) { return REG.get(id) ?? null; }

// ---- 显式装配 ----
registerPyroScripts(registerScript);
registerKardasScripts(registerScript);
registerMefm1Scripts(registerScript);
registerPangolinKingScripts(registerScript);
registerCorruptSourceScripts(registerScript);
registerEnemyActScript(registerScript);
registerChapter1EnemyFx(); // 章1 小怪逐敌演出（act 起手/命中主题/死亡覆写注册）
registerChapter2EnemyFx(); // 章2 小怪逐敌演出（南孚宫）
registerChapterActs(registerScript);
