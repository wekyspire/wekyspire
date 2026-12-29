// 合并房陈设（营地&训练场）：篝火 / 训练桩——**没有 rig 的交互物样板**（浮标 + 拾取 + 推近）。
// 本模块只提供取景/面板/义务门，机器 rig 的创建交给默认（null）。
// 训练、篝火可按任意顺序使用。离房仍需记过训练次数并结清已选的升级。
import * as THREE from 'three';
import { buildCampPartPanel, buildTrainingPartPanel } from '../panels/index.js';

// 人物和目标一起入画，离地高度稳定，不随火苗和盔顶跳动而改变焦距。
function sceneBounds(entry) {
  const { x, z } = entry;
  const fire = entry.kind === 'camp';
  return new THREE.Box3(
    new THREE.Vector3(x - 13.6, entry.object.position.y, z - 2),
    new THREE.Vector3(x + (fire ? 13.6 : 6.4), entry.object.position.y + (fire ? 14 : 20.3), z + 3),
  );
}

export function createCampTrainingMachine(ctx) {
  /** 把镜头拉到训练桩并冒一句泡泡（训练没开始 / 尾款未清时的硬门提示）。 */
  function _nudgeTraining(text) {
    const name = ctx.markers().some(m => m.name === 'training') ? 'training' : ctx.focused();
    if (name && ctx.focused() !== name) ctx.focusMachine(name);
    const entry = ctx.entryOf('training') ?? ctx.markers()[0]?.entry;
    if (!entry) return;
    ctx.bubbles().say('room:trainingHint', {
      ...ctx.midAnchorOf(entry, 1.5),
      text,
      kind: 'thought',
      duration: 2.6,
      tint: 0xe8ecfa,
    });
  }

  return {
    // 陈设型：无 rig（不设 createRig）
    kinds: ['camp', 'training'],
    // 近景要留得下骑士和他的落拳点。
    focusLightOf: (entry) => entry.kind === 'camp' ? { fill: false } : null,
    focusOf: (entry) => (entry.kind === 'camp'
      ? { fracH: 0.65, bottom: 0.245, pad: 0.84, elevation: 0.18, subject: sceneBounds }
      : { fracH: 0.68, bottom: 0.22, elevation: 0.13, subject: sceneBounds }),
    // 合并房（营地&训练场）：**点谁开谁的面板**——篝火只给营地选项、训练桩只给训练选项，
    // 两件东西各司其职，玩家点哪件就知道自己在处理哪半边。
    panel: (name, snap) => (name === 'camp' ? buildCampPartPanel(snap) : buildTrainingPartPanel(snap)),

    /**
     * 义务门贡献（null = 这段不欠事）：问句类欠账（尾款升级 / 可选抓牌候选）判据走
     * 快照 duty（= currentQuestion 种类）；训练未开始的执法在 core completeRoom（throw），
     * 按钮本身也已隐藏。篝火休整是可选收益，不产生义务。
     */
    pendingDuty(snap) {
      if (!snap) return null;
      if (snap.room === 'campTraining') {
        if (snap.duty === 'trainingUpgrade') return 'pendingUpgrade';
        if (snap.duty === 'trainingDraw') return 'draw';
      }
      return null;
    },

    /**
     * 点「继续前进」时接管：尾款未清 / 抓牌未决 → 拉镜头提示（硬拦，每次都拦）；
     * 篝火没歇过 → 直接放行离房（可选收益，不是必做项）。
     */
    onContinue() {
      const snap = ctx.snap();
      if (!snap) return false;
      if (snap.room === 'campTraining') {
        if (snap.duty === 'trainingUpgrade') { _nudgeTraining('请先完成卡牌升级。'); return true; }
        if (snap.duty === 'trainingDraw') { _nudgeTraining('可选的抓牌还没处理。'); return true; }
      }
      return false;
    },
  };
}
