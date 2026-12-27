// 幕间预载和观战重连都可能直接拿到结算后的阵容。只对没有对应演出的单位
// 补最终姿态。换班时旧人退场、新人入场用同一个槽，必须保留这两拍的先后。
import { MathUtils } from 'three';
import { EventNames } from '../../../bridge/events.js';

export const unitPresence = {
  settleSpawns() {
    if (!this._spawnPending?.size) return 0;
    let n = 0;
    for (const id of this._spawnPending) {
      const view = this._units.get(id);
      const handoff = this.bridge.sequencer.findPending(ins => ins.meta?.event === EventNames.ANIM_UNIT_SPAWN
        && ins.meta.payload?.unit?.uniqueID === id && ins.meta.payload.replaces != null);
      if (handoff && view) {
        // 开场先藏住接班人。立起拍的 restoreBody 会显形并接管姿态。
        view.visible = false;
        this._units.get(handoff.meta.payload.replaces)?.hideStatus();
        continue;
      }
      if (view) {
        view.billboard.rotation.x = 0;
        view.visible = true;
        n++;
      }
      this._spawnPending.delete(id);
    }
    return n;
  },

  // 观战定时补帧。还在排队或正在播放的退场拍交给自身收尾。
  settleCorpses() {
    const snap = this._snapshot;
    if (!snap) return 0;
    this.settleSpawns();
    let n = 0;
    for (const u of [...(snap.enemies ?? []), ...(snap.allies ?? [])]) {
      if (!u?.isDead) continue;
      const view = this._units.get(u.uniqueID);
      if (!view || !view.visible) continue;
      if (this.bridge.sequencer.findPending(ins => ins.meta?.event === EventNames.ANIM_UNIT_DEATH
        && ins.meta.payload?.unit?.uniqueID === u.uniqueID)) continue;
      view.hideIntention();
      view.hideStatus();
      if (u.reviving) {
        // 假死的立牌留在地上，复苏时沿原轴起立。
        view.billboard.rotation.x = -MathUtils.degToRad(82);
        continue;
      }
      view.visible = false;
      n++;
    }
    return n;
  },
};
