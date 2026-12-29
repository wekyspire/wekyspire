// 角色动作的时间轴。位置用身高的比例，角度用弧度。零值是立绘原姿。
// 时间由剧本上下文推进，亦可直接 seek 到任意一帧。独立于 StageAnimator 的槽位/卡牌租约。
// 每一行都是完整关键姿势，第三项是进入该姿势的缓动。省略通道表示回到零。
const CHANNELS = [
  'travel', 'step', 'lift', 'roll', 'pitch', 'yaw', 'stretch', 'width',
  'crouch', 'bend', 'twist', 'nod', 'arm', 'jaw', 'flare', 'stride', 'elbow',
];
const SIGNED = new Set(['step', 'roll', 'yaw', 'bend', 'twist', 'nod']);
const curves = {
  smooth: t => t * t * (3 - 2 * t),
  out: t => 1 - (1 - t) ** 3,
  in: t => t * t,
  linear: t => t,
};
const zero = () => Object.fromEntries(CHANNELS.map(k => [k, 0]));

export function poseClip(name, keys, marks = {}) {
  if (keys.length < 2 || keys[0][0] !== 0) throw Error(`动作 ${name} 缺首尾姿势`);
  const frames = keys.map(([ms, pose = {}, curve = 'smooth'], i) => {
    if (!Number.isFinite(ms) || (i && ms <= keys[i - 1][0]) || !Object.hasOwn(curves, curve)) {
      throw Error(`动作 ${name} 的第 ${i} 拍时间或缓动无效`);
    }
    const value = zero();
    for (const [k, v] of Object.entries(pose)) {
      if (!Object.hasOwn(value, k) || !Number.isFinite(v)) throw Error(`动作 ${name} 的通道 ${k} 无效`);
      value[k] = v;
    }
    return { ms, value, ease: curves[curve] };
  });
  const duration = frames.at(-1).ms;
  for (const ms of Object.values(marks)) {
    if (!Number.isFinite(ms) || ms < 0 || ms > duration) throw Error(`动作 ${name} 的标记越界`);
  }
  return {
    name, duration, marks: Object.freeze({ ...marks }),
    cues: Object.entries(marks).sort((a, b) => a[1] - b[1]),
    sample(ms, out = zero()) {
      let i = 1;
      while (i < frames.length - 1 && ms > frames[i].ms) i++;
      const a = frames[i - 1], b = frames[i];
      const t = b.ease(Math.min(1, Math.max(0, (ms - a.ms) / (b.ms - a.ms))));
      for (const k of CHANNELS) out[k] = a.value[k] * (1 - t) + b.value[k] * t;
      return out;
    },
  };
}

export class PoseMixer {
  constructor() {
    this._lanes = new Map();
    this.value = zero();
  }

  get active() { return this._lanes.size > 0; }
  track(lane) { return this._lanes.get(lane); }

  // 同轨接管时从上一帧过渡，旧协程后到的 seek / release 不得修改新轨。
  // 不同轨叠加，例如施术中被反伤打断肩膀，原来的收势依然可以继续。
  // 非阻塞动作随舞台时间走，不占用结算队列。与剧本驱动的 to() 共用轨道和过点规则。
  // hold 留在末帧，后续动作可以从这个姿态起步。被抢占/清空的轨道不会再送出标记。
  play(clip, options) {
    return this.start(clip, options, true);
  }

  update(dt) {
    if (!(dt > 0 && Number.isFinite(dt))) return;
    // 同帧标记有可能换轨。只推进帧首已有的动作，不让新动作吃到上一段时间。
    const turns = this._turns ??= [];
    for (const track of this._lanes.values()) if (track.clock) turns.push(track);
    try {
      for (const track of turns) {
        if (!track.clock) continue;
        try { track.advance(track.ms + dt * 1000); }
        catch (err) { track.release(); throw err; }
        if (track.clock && track.ms >= track.clip.duration) track.finish();
      }
    } finally { turns.length = 0; }
  }

  start(clip, {
    lane = 'action', direction = 1, power = 1, blendMs = 42, onFrame = null, onCue = null,
    hold = false, path = null,
  } = {}, clock = false) {
    const last = this._lanes.get(lane);
    const previous = last?.value;
    last?.release();
    const weights = zero();
    for (const k of CHANNELS) weights[k] = power * (SIGNED.has(k) && direction < 0 ? -1 : 1);
    const value = zero();
    const current = () => this._lanes.get(lane) === entry;
    let completion, settle;
    // seek 是无事件采样。连续播放时按越过的时间范围依次派发落点，低帧率也不会漏掉短促的两拍。
    // 只在当前轨有控制权时派发，回调里接管或取消同样安全。
    const advance = ms => {
      if (!current()) return;
      const from = entry.ms;
      entry.seek(ms);
      if (onCue && current() && entry.ms > from) {
        for (const [name, at] of clip.cues) {
          if (current() && from < at && at <= entry.ms) onCue(name, at);
        }
      }
    };
    const entry = {
      // 首帧回调本身可以切换动作。先登记时钟，避免已被顶替的旧轨仍等待完成。
      clip, value, ms: 0, advance, clock, hold, path,
      seek: ms => {
        if (!current() || !Number.isFinite(ms)) return;
        entry.ms = Math.max(0, Math.min(clip.duration, ms));
        clip.sample(entry.ms, value);
        const mix = previous && blendMs > 0 ? curves.smooth(Math.min(entry.ms / blendMs, 1)) : 1;
        for (const k of CHANNELS) value[k] = value[k] * weights[k] * mix + (previous?.[k] ?? 0) * (1 - mix);
        onFrame?.(entry.ms, value);
      },
      // 到达命名落点时把控制权交回剧本，停在该姿势直到下一段或清场。
      to: async (ctx, mark = clip.duration, durationMs = null) => {
        const end = typeof mark === 'string' ? clip.marks[mark] : mark;
        if (!Number.isFinite(end) || end < entry.ms || end > clip.duration) {
          throw Error(`动作 ${clip.name} 的标记 ${mark} 无效`);
        }
        if (!current()) return;
        const span = durationMs ?? end - entry.ms;
        if (span > 0) {
          await ctx.tweenRaw({ ms: entry.ms }, { ms: end }, {
            durationMs: span, ease: 'none', onUpdate: advance,
          });
        }
        if (entry.ms !== end) advance(end);
      },
      // 可选的镜头交接点。只在确实等待时分配 Promise。接管、清场、停姿均须结清。
      whenDone: () => entry.clock
        ? (completion ??= new Promise(resolve => { settle = resolve; })) : Promise.resolve(),
      finish: () => {
        entry.clock = false;
        if (!entry.hold && current()) this._lanes.delete(lane);
        settle?.();
      },
      release: () => {
        entry.hold = false;
        entry.finish();
      },
    };
    this._lanes.set(lane, entry);
    try { entry.seek(0); }
    catch (err) { entry.release(); throw err; }
    return entry;
  }

  read() {
    const out = this.value;
    for (const k of CHANNELS) out[k] = 0;
    for (const { value } of this._lanes.values()) {
      for (const k of CHANNELS) out[k] += value[k];
    }
    return out;
  }

  clear() { for (const entry of this._lanes.values()) entry.release(); }
}

export function startPose(ctx, unit, clip, options) {
  if (!unit?.motion || ctx.killed) return null;
  const track = unit.motion.start(clip, options);
  ctx.onKill(track.release);
  return track;
}

export async function playPose(ctx, unit, clip, options) {
  const track = startPose(ctx, unit, clip, options);
  if (!track) return;
  try { await track.to(ctx, clip.duration, options?.durationMs); }
  finally { track.release(); }
}
