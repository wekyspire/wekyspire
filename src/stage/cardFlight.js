// 局外牌从面板摘下后，只由这一段时间线接管，交还回执时销毁。
// 宿主的 flights 收着待播和在播的撤销函数。切房清空它们，不能再上报一次选择。
import gsap from 'gsap';
import { EventNames } from '../bridge/events.js';
import { createFlightWatchdog } from './flightWatchdog.js';

export function cardFlight(options, event, timing, build) {
  const { card, flights, sequencer, onDone, onCancel } = options;
  if (!card) { onDone?.(); return false; }
  let timeline, stopWatchdog, finishBeat;
  let settled = false, beats = 0, last = 0;
  function settle(cancelled = false) {
    if (settled) return;
    settled = true;
    flights?.delete(cancel);
    stopWatchdog?.();
    timeline?.kill();
    card.removeFromParent?.();
    card.dispose();
    if (cancelled) { onCancel?.(); return; }
    finishBeat?.();
    onDone?.();
  }
  const cancel = () => settle(true);
  flights?.add(cancel);
  function start(done) {
    if (settled) { done?.(); return; }
    finishBeat = done;
    card.paper?.reset();
    timeline = gsap.timeline({
      paused: true, onComplete: () => settle(),
      onUpdate() {
        const now = timeline.time();
        card.updateFx?.(Math.min(0.1, now - last));
        last = now;
        beats++;
      },
    });
    stopWatchdog = createFlightWatchdog({ heartbeat: () => beats, onExpire: () => settle() });
    try {
      build(timeline, options, timing);
      timeline.play();
    } catch (err) { settle(); throw err; }
  }
  if (!sequencer) start();
  else sequencer.enqueueInstruction({
    owner: flights, meta: { event: 'run:card-' + event },
    durationMs: Object.values(timing).reduce((ms, n) => ms + n, 0) * 3,
    start: ({ id, emit }) => start(() => emit(EventNames.ANIMATION_INSTRUCTION_FINISHED, { id })),
  });
  return true;
}

// 选中位到展示位。近处已经在台上，省去集中一拍。
export function gather(tl, { card, center, showcaseScale = 0.95, sound }, { gatherMs }) {
  const from = { ...card.position }, scale = card.scale.x;
  const to = center ?? { x: 0, y: 0, z: 0 };
  if (Math.hypot(to.x - from.x, to.y - from.y) < 2) return;
  const state = { t: 0 };
  tl.call(() => sound?.('draw', { pan: from.x / 110, rate: 0.91, volume: 0.82 }));
  tl.to(state, {
    t: 1, duration: gatherMs / 1000, ease: 'power2.out',
    onUpdate() {
      const t = state.t, s = scale + (showcaseScale - scale) * t;
      card.paper?.flight(t, Math.sign(to.x - from.x) || 1);
      card.position.lerpVectors(from, to, t);
      card.scale.set(s, s, 1);
    },
  });
}

// 飞入牌库。起点要在前一拍收完以后取，以便通用于放大确认和晋升换面。
export function collect(tl, { card, target, sound }, { flyMs }) {
  const mat = card.faceMesh?.material, state = { t: 0 };
  let from, scale, roll, arc, turn;
  tl.call(() => {
    from = { ...card.position };
    scale = card.scale.x;
    roll = card.rotation.z;
    if (!target) return;
    arc = Math.min(18, Math.max(6, Math.hypot(target.x - from.x, target.y - from.y) * 0.25));
    turn = Math.sign(target.x - from.x) || 1;
    sound?.('deal', { pan: target.x / 115, volume: 0.85, rate: 0.91 });
  });
  tl.to(state, {
    t: 1, duration: flyMs / 1000, ease: 'power1.in',
    onUpdate() {
      const t = state.t, u = 1 - t;
      const s = scale * u + (target ? 0.45 : scale * 0.45) * t;
      card.scale.set(s, s, 1);
      if (mat) mat.opacity = target ? Math.min(1, u / 0.38) : u;
      if (!target) return;
      const h = 2 * u * t * arc;
      card.position.lerpVectors(from, target, t);
      card.position.y += h;
      card.position.z += h;
      card.rotation.z = roll * u + Math.sin(Math.PI * t) * 0.09;
      card.paper?.flight(t, turn);
    },
  });
}
