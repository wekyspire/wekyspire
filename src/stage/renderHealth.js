// 设备会话的本地诊断。只保留数值和短文本，不把 renderer、场景、Error 或存档放进历史。
// 设备通知与帧异常各有入口，单次校验错误不等于设备丢失。
const HISTORY = 60;
const MAX_ERRORS = 12;
const FRAME_FAILURE_LIMIT = 3;
const FRAME_GAP_MS = 3000;
const QUEUE_WAIT_MS = 12000;
const MAX_POLL_GAP_MS = 2500;
const brief = value => String(value ?? '').slice(0, 360);

export function createRenderHealth({ sample, onFailure }) {
  const frames = [], errors = [];
  let active = true, device = null, lastSample = -Infinity, consecutive = 0;
  let gpuErrors = 0, frameErrors = 0, lastGoodFrame = null;
  let failure = null;
  let silence = null, queueProbe = null;
  const now = () => Math.round(performance.now());

  function capture(time) {
    lastSample = time;
    try {
      frames.push({ ms: time, ...sample() });
      if (frames.length > HISTORY) frames.shift();
    } catch (err) {
      // 设备可能在初始化一半时失效。采样失败也须保留原始故障和恢复入口。
      console.warn('[WebGPU] 读取现场失败', err);
    }
  }

  function note(type, message) {
    const text = brief(message);
    const last = errors.at(-1);
    if (last && last.type === type && last.message === text) {
      last.count++;
      last.lastMs = now();
    } else {
      if (errors.length >= MAX_ERRORS) errors.shift();
      errors.push({ ms: now(), type, message: text, count: 1 });
    }
  }

  function dispose() {
    active = false;
    silence = queueProbe = null;
    device?.removeEventListener('uncapturederror', onError);
    device = null;
  }

  function snapshot() {
    return structuredClone(failure ?? {
      kind: 'live', at: new Date().toISOString(), lastGoodFrame, frameErrors, gpuErrors, frames, errors,
      ...stallInfo(),
    });
  }

  function stallInfo() {
    if (!silence?.probe) return {};
    return { stall: {
      noFrameMs: Math.round(silence.last - silence.start),
      probeMs: Math.round(silence.last - silence.asked),
      queue: silence.probe.state,
    } };
  }

  // 由独立的秒表调用。浏览器可能停止派发 rAF，既不抛异常也不报告设备丢失。
  // 前后台切换、主线程长任务、休眠会打断连续观察。只在持续无帧时异步问一次
  // GPU，正常游戏不加同步点。一次只保留一个未完成的请求，防止挂起期间堆积。
  function checkProgress(time, foreground) {
    if (!active || !foreground || !device?.queue?.onSubmittedWorkDone) {
      silence = null;
      return;
    }
    if (!silence || time - silence.last > MAX_POLL_GAP_MS) {
      silence = { start: time, last: time };
      return;
    }
    silence.last = time;
    if (time - silence.start < FRAME_GAP_MS) return;
    if (!silence.probe) {
      if (!queueProbe) {
        const probe = queueProbe = { state: 'pending' };
        const done = (state, err) => {
          if (queueProbe !== probe) return;
          queueProbe = null;
          probe.state = state;
          if (err) note('queue', err.message ?? err);
        };
        try {
          device.queue.onSubmittedWorkDone().then(() => done('complete'), err => done('error', err));
        } catch (err) { done('error', err); }
        silence.probe = probe;
      } else silence.probe = queueProbe;
      silence.asked = time;
      return;
    }
    if (time - silence.asked >= QUEUE_WAIT_MS && silence.probe.state === 'pending') {
      fail('stall', { reason: 'frame-and-queue', message: '前台无新帧且 GPU 队列未返回完成通知' });
    }
  }

  function fail(kind, detail) {
    if (!active) return;
    const stalled = stallInfo();
    dispose();
    capture(now());
    failure = {
      kind, reason: brief(detail?.reason), message: brief(detail?.message ?? detail),
      ...stalled,
      at: new Date().toISOString(), lastGoodFrame, frameErrors, gpuErrors, frames, errors,
    };
    onFailure(failure);
  }

  function onError({ error }) {
    if (!active) return;
    const type = error?.constructor?.name ?? 'GPUError';
    gpuErrors++;
    note(type, error?.message);
    if (type === 'GPUOutOfMemoryError') fail('memory', error);
  }

  return {
    get failure() { return failure; },
    observe(next) {
      // 只监听这次 attach 获得的设备。dispose 在主动销毁设备之前执行，旧回调不会干扰新会话。
      if (!active || !next || device === next) return;
      silence = queueProbe = null;
      device?.removeEventListener('uncapturederror', onError);
      device = next;
      device.addEventListener('uncapturederror', onError);
      device.lost.then(info => {
        if (active && device === next) fail('device', info);
      });
    },
    frame(time, error, step) {
      if (!active) return;
      silence = null;
      if (error) {
        frameErrors++;
        consecutive++;
        const detail = error.stack ?? error.message ?? error;
        note('frame', step ? '[' + step + '] ' + detail : detail);
        if (consecutive >= FRAME_FAILURE_LIMIT) return fail('frames', error);
      } else {
        lastGoodFrame = Math.round(time);
        consecutive = 0;
      }
      if (time - lastSample >= 1000) capture(Math.round(time));
    },
    fail, dispose, snapshot, checkProgress,
  };
}
