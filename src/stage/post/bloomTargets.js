// 世界合成后 UI 才开始。半分辨率两张模糊图和全分辨率偏移图分别按精确尺寸借用。
// 偏移图连自己的深度一起借出，每次从清屏开始。禁止把同一深度挂到两个不同的 RT。
import { GpuResourceScope } from '../gpuResources.js';
import { createRenderTargets } from '../pipeline/targets.js';

export function createBloomTargetPool() {
  const root = new GpuResourceScope('bloom');
  const shared = new Map();
  let bytes = 0;
  let closed = false;

  function acquire(width, height, offset = false) {
    if (closed) throw new Error('辉光目标池已关闭');
    const key = (offset ? 'offset' : 'blur') + width + 'x' + height;
    let pair = shared.get(key);
    if (!pair) {
      const targets = createRenderTargets('bloom', root);
      const size = width * height * (offset ? 8 + 4 : 8 * 2);
      const a = offset ? targets.add('offset', { depth: 'test' }) : targets.add('a');
      const b = offset ? null : targets.add('b');
      pair = { a, b, size, targets, users: 0, busy: false };
      targets.resize(width, height);
      // 不缓存闲置尺寸。存量由活跃的链决定，大图也只分配一份。
      // 若在这里按字节拒绝共享，4K 下反而要为 UI 多分配一张 95 MiB 的偏移图。
      shared.set(key, pair);
      bytes += size;
    }
    pair.users++;
    let released = false;
    return {
      width, height,
      use(draw) {
        if (released || closed || pair.busy) throw new Error('辉光临时目标不可用');
        pair.busy = true;
        try {
          const result = draw(pair.a, pair.b);
          if (result?.then) throw new Error('辉光临时目标不能跨越 await');
          return result;
        }
        finally { pair.busy = false; }
      },
      release() {
        if (released || closed) return;
        if (pair.busy) throw new Error('辉光临时目标仍在使用');
        released = true;
        if (--pair.users) return;
        shared.delete(key);
        bytes -= pair.size;
        pair.targets.dispose();
      },
    };
  }

  return {
    acquire: (w, h) => acquire(w, h),
    acquireOffset: (w, h) => acquire(w, h, true),
    describe: () => [...shared.values()].flatMap(pair => pair.targets.describe()),
    get bytes() { return bytes; },
    dispose() {
      closed = true;
      root.dispose();
      shared.clear();
      bytes = 0;
    },
  };
}
