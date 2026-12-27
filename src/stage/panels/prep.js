// 战前准备面板（塔楼层）：背囊遗物栏（点击或拖装）+ 主行动键（战斗层 = 进入战斗，
// 房间层 = 进入房间；prep 是楼层统一入口）。
// 层数与楼层内容预告不在面板内——层数在塔身层数牌与右缘刻度尺，预告在左半屏大立牌
// （FloorPreviewObject：战斗类 = 敌人立牌列、房间类 = 身份符号）；槽容量读数在顶部
// 资源行旁的槽位条（RelicSlotMeterObject）。
import { RelicLoadoutObject, relicLoadoutSpec } from '../objects/RelicLoadoutObject.js';

const BATTLE_KINDS = new Set(['battle', 'elite', 'boss']);

/** 战前准备（塔楼层）。 */
export function buildPrepPanel(snap) {
  const w = [];
  const toBattle = BATTLE_KINDS.has(snap.floorKind) || (!snap.floorKind && snap.encounter?.length);
  // 主按钮不随装卸、道具数量移动。空背囊只保留拖回时会亮起的落点。
  w.push({
    kind: 'button', id: 'prep:start', label: toBattle ? '进入战斗' : '进入房间', size: 'main',
    action: { action: toBattle ? 'startBattle' : 'enterRoom' },
  });
  if (!snap.relics?.length) return w;
  w.push({ kind: 'gap' });

  // —— 背囊遗物栏（custom widget）：点击装备 / 拖到顶栏装备；顶栏点击卸下 ——
  w.push({
    kind: 'custom',
    height: relicLoadoutSpec(snap.relics, snap.relicSlots).height,
    build: (panel) => new RelicLoadoutObject({
      relics: snap.relics ?? [],
      fireIntent: (a) => panel.fireIntent(a),
      bakeText: panel._bakeText ?? null,
    }),
  });

  return w;
}
