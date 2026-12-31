// 动作音一张采样表，时间是单声道 WAV 内的毫秒。先剪齐起音，保留每拍的自然尾巴。
// [起点，时长，混音增益，最小间距]。音量再经过用户总线。
export const SPOTS = {
  draw:   [0,    248,  0.22, 65],
  play:   [266,  259,  0.29, 55],
  deal:   [543,  292,  0.26, 120],
  oak:    [853,  449,  0.34, 90],
  punch:  [1320, 335,  0.27, 64],
  air:    [1673, 349,  0.19, 74],
  steel:  [2040, 808,  0.13, 95],
  embers: [2866, 1147, 0.23, 140],
  break:  [4031, 1384, 0.26, 160],
  flare:  [5433, 852,  0.22, 120],
  boot:   [6303, 270,  0.12, 110],
  heel:   [6591, 314,  0.10, 110],
  howl:   [6923, 1580, 0.105, 700],
  gate:   [8521, 1470, 0.22, 180],
  toll:   [10009, 3650, 0.16, 960],
  storm:  [13677, 3900, 0.10, 6000],
  chime:  [17595, 1490, 0.081, 2600],
  catch:  [19103, 712,  0.13, 120],
  splash: [19833, 562,  0.18, 142],
  drop:   [20413, 441,  0.10, 870],
};

// 一个舞台一个声部集合，音频时钟负责限流。卡顿时同批的抽牌/群伤合成一声，
// 切场只掐掉自己的短音。手势尚未解锁或采样未到时直接略过，绝不事后补发。
export function foleyPlayer(ctx, master, ready, enabled) {
  const voices = new Set(), last = new Map();
  let buffer = null, disposed = false;
  ready.then(b => { if (!disposed) buffer = b; });

  function play(id, { pan = 0, volume = 1, rate = 1 } = {}) {
    if (disposed || !buffer || ctx.state !== 'running' || !enabled() || voices.size >= 7) return;
    const sample = SPOTS[id];
    if (!sample || volume <= 0) return;
    const [offset, length, level, gap] = sample;
    const now = ctx.currentTime;
    if (now - (last.get(id) ?? -Infinity) < gap / 1000) return;
    last.set(id, now);

    const src = ctx.createBufferSource(), gain = ctx.createGain();
    const place = ctx.createStereoPanner();
    src.buffer = buffer;
    src.playbackRate.value = Math.max(0.55, Math.min(1.54, rate));
    gain.gain.value = level * Math.min(volume, 1.4);
    place.pan.value = Math.max(-0.59, Math.min(0.59, pan));
    src.connect(gain).connect(place).connect(master);
    const voice = { src, gain };
    voices.add(voice);
    src.onended = () => {
      voices.delete(voice);
      src.disconnect();
      gain.disconnect();
      place.disconnect();
    };
    src.start(now, offset / 1000, length / 1000);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    buffer = null;
    for (const { src, gain } of voices) {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.009);
      src.stop(ctx.currentTime + 0.045);
    }
    voices.clear();
    last.clear();
  }
  return { play, dispose };
}
