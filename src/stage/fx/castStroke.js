// 牌画上的光从下缘甩出，沿护腕收住。只记出发点，牌已换区也不会被重新拉回画面。
// 瞄准点读这一帧的关节，低帧率跨过整段时直接熄灭，不持有动作锁。
import { GAUNTLET } from '../animator/gauntletJoint.js';
import { Vector3 } from 'three';
import { brushRibbon } from './brushRibbon.js';

const inks = [
  null,
  [0xc9ddff, 0.216, 4.5], // 刃
  [0xfbe2b9, 0.159, 2.6], // 拳
  [0x9aceff, 0.19, -3.6], // 守势
  [0xffa664, 0.216, 5.4], // 火
];

export function castStroke(uiScene, sm) {
  const pen = brushRibbon(uiScene, [
    { offset: 0, width: 0.45, delay: 0, alpha: 0.92 },
    { offset: 0, width: 1.38, delay: 0, alpha: 0.15 },
    { offset: 1.04, width: 0.21, delay: 0.15, alpha: 0.65 },
    { offset: -0.79, width: 0.17, delay: 0.24, alpha: 0.42 },
  ], { order: -1 });
  pen.mesh.position.z = 48;
  const from = new Vector3();
  let look = null, actor = null, t = 0;
  function start(view, player) {
    const ink = view.fx.body.uInk.value;
    if (!player || !ink.w || !inks[ink.z]) return;
    look = inks[ink.z];
    t = 0;
    actor = player;
    from.set(view.cardWidth * (ink.x - 0.5) * 0.73, -0.45 * view.cardHeight, 0);
    view.paper.leaf.localToWorld(from);
  }
  function update(dt) {
    if (!actor) return;
    const [color, span, bend] = look;
    t += dt;
    if (t >= span || actor._dead || !actor.visible) {
      actor = null;
      pen.mesh.visible = false;
      return;
    }
    const hand = actor.bodyAnchor(...GAUNTLET);
    pen.draw(from, sm.worldToUI(hand.x, hand.y, hand.z), bend, t / span, color);
  }
  return { start, update, dispose: pen.dispose };
}
