// GPU 进程无响应时，适配器申请和渲染器初始化都可能一直等不到结果。
// 仅统计前台连续运行的时间，后台、休眠和阻塞主线程的长任务不计入。
export async function waitForGpuStartup(request, step) {
  let timer, start = performance.now(), last = start;
  const timeout = new Promise((_, reject) => {
    timer = setInterval(() => {
      const now = performance.now();
      if (document.hidden || !document.hasFocus() || now - last > 2500) start = now;
      last = now;
      if (now - start >= 30000) {
        const err = new Error('前台等待 WebGPU 启动超过 30 秒');
        err.reason = step + '-timeout';
        reject(err);
      }
    }, 1000);
  });
  try { return await Promise.race([request, timeout]); }
  finally { clearInterval(timer); }
}

// 真不支持时仍由加载门提示。启动超时或请求被拒绝时交给恢复面板。
// @returns {Promise<GPUAdapter|null>}
export async function probeWebGpuAdapter() {
  if (typeof navigator === 'undefined' || !navigator.gpu) return null;
  return waitForGpuStartup(navigator.gpu.requestAdapter(), 'adapter');
}
