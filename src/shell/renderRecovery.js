// 故障后的继续游戏只借用现有的层首存档。history 的一次性标记只含身份字段，
// 刷新时重新核对，其他标签页已换档、调试槽过期或无可持久化存档时都退回标题。
import { modeOf, readSave } from './saves.js';
import { APP_VERSION } from './version.js';

const RESUME = 'wekyRenderResume';

function readCheckpoint(mode) {
  const save = readSave(mode, { persistentOnly: true });
  if (save?.gameStage !== 'prep' || modeOf(save) !== mode || !Array.isArray(save.player?.deck)
    || !Number.isSafeInteger(save.floor) || save.floor < 1 || save.floor > save.totalFloors
    || !Number.isFinite(save.savedAt)) return null;
  return save;
}

export function renderCheckpoint(run) {
  if (!run) return null;
  const mode = modeOf(run);
  const save = readCheckpoint(mode);
  if (!save || save.seed !== run.seed || !!save.storyMode !== !!run.storyMode) return null;
  return { mode, seed: save.seed, savedAt: save.savedAt, floor: save.floor, storyMode: !!save.storyMode };
}

export function reloadGame(checkpoint) {
  const url = new URL(location.href);
  // ?save 是一次性调试起跑点。刷新不能用旧的文件档覆盖该局刚存下的检查点。
  url.searchParams.delete('save');
  if (checkpoint?.mode === 'debug') url.searchParams.set('debug', '1');
  const state = { ...history.state };
  if (checkpoint) state[RESUME] = checkpoint;
  else delete state[RESUME];
  try {
    history.replaceState(state, '', url);
  } catch {
    location.replace(url.href);
    return;
  }
  location.reload();
}

// undefined = 普通启动，null = 恢复请求已过期。
export function takeRenderResume() {
  const marker = history.state?.[RESUME];
  if (!marker) return undefined;
  const state = { ...history.state };
  delete state[RESUME];
  try { history.replaceState(state, ''); } catch { return null; }
  const { mode, floor, seed, savedAt, storyMode } = marker;
  if (!['story', 'infinite', 'debug'].includes(mode)) return null;
  const save = readCheckpoint(mode);
  return save && save.seed === seed && save.savedAt === savedAt && save.floor === floor
    && !!save.storyMode === storyMode ? save : null;
}

export function renderContext(controller) {
  const run = controller?.run, seq = controller?.sequencer;
  const battle = controller?.getBattleBridge?.()?.sequencer;
  if (!run) return { phase: 'menu' };
  return {
    mode: modeOf(run), floor: run.floor, phase: run.gameStage, room: run.currentRoom,
    pending: seq?.pendingCount, timeouts: seq?.timeoutCount,
    battlePending: battle?.pendingCount, battleTimeouts: battle?.timeoutCount,
  };
}

export function recordRenderFailure(report) {
  const incident = { version: APP_VERSION, browser: navigator.userAgent, ...report };
  // 故障时才落盘，只保留本标签页最后一份，复制诊断由玩家自行决定。
  try { sessionStorage.setItem('wekyspire:lastRenderFailure', JSON.stringify(incident)); } catch { /* 禁用存储仍可复制 */ }
  return incident;
}
