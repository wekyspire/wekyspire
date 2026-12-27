<script setup>
// 顶层原生对话框不依赖游戏画布、GSAP、加载门或演出队列。Esc 不能退回已停的旧局。
import { computed, onMounted, ref } from 'vue';
import { reloadGame } from '../renderRecovery.js';

const props = defineProps({
  report: { type: Object, required: true },
  checkpoint: { type: Object, default: null },
  spectator: Boolean,
});
const panel = ref(null);
const fallback = ref(null);
const copyState = ref('');
const details = computed(() => JSON.stringify(props.report, null, 2));
const reason = computed(() => ({
  device: '浏览器与图形设备的连接已中断。',
  memory: '图形设备没有足够的可用内存。',
  stall: '浏览器长时间没有更新画面，图形队列也没有回应。',
  frames: '游戏连续多次无法绘制画面。',
  init: '浏览器未能启动图形设备。',
}[props.report.kind]));
const resume = () => reloadGame(props.checkpoint);
const reload = () => props.spectator ? location.reload() : reloadGame(null);

async function copy() {
  try {
    await navigator.clipboard.writeText(details.value);
    copyState.value = '已复制诊断信息';
  } catch {
    copyState.value = '请手动复制下方已选中的内容';
    fallback.value.hidden = false;
    fallback.value.focus();
    fallback.value.select();
  }
}

onMounted(() => {
  if (panel.value.showModal) panel.value.showModal();
  else panel.value.open = true;
});
</script>

<template>
  <Teleport to="body">
    <dialog ref="panel" class="render-recovery" aria-labelledby="render-failure-title"
      aria-describedby="render-failure-detail" @cancel.prevent @keydown.stop>
      <h2 id="render-failure-title">{{ spectator ? '观战画面中断' : '画面中断' }}</h2>
      <p id="render-failure-detail">{{ reason }}<template v-if="spectator">重新连接即可继续观战。</template>
        <template v-else-if="checkpoint">上次存档在第 {{ checkpoint.floor }} 层。继续会回到该层开头，未保存的进度会丢失。</template>
        <template v-else>请重新加载游戏，已有存档会保留。</template>
      </p>
      <div class="actions">
        <button v-if="checkpoint" class="continue" @click="resume">从第 {{ checkpoint.floor }} 层继续</button>
        <button :class="{ 'continue': !checkpoint }" @click="reload">{{ spectator ? '重新连接' : checkpoint ? '返回标题' : '重新加载' }}</button>
      </div>
      <div class="diagnostics">
        <button @click="copy">复制诊断信息</button>
        <span role="status">{{ copyState || '仅保存在本标签页' }}</span>
      </div>
      <textarea ref="fallback" hidden readonly :value="details" aria-label="诊断信息" />
    </dialog>
  </Teleport>
</template>

<style scoped>
.render-recovery {
  position: fixed; inset: 0; z-index: 10000; margin: auto; box-sizing: border-box;
  max-height: 94vh; overflow: auto; width: min(420px, 92vw); padding: 26px;
  background: #101010; color: #f2f2f2; border: 2px solid #888;
  font-family: 'SourceHanTC', 'Microsoft YaHei', sans-serif;
}
.render-recovery::backdrop { background: rgba(0, 0, 0, .78); }
h2 { margin: 0; font: 23px 'WenDaoChaoHei', 'Microsoft YaHei', sans-serif; }
p { font-size: 15px; line-height: 1.75; margin: 14px 0 22px; color: #d2d2d2; }
.actions, .diagnostics { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
button {
  cursor: pointer; color: inherit; background: #1a1a1a; border: 2px solid #888;
  font: inherit; padding: 9px 12px; flex: 1; white-space: nowrap; border-radius: 0;
}
button.continue { background: #404040; border-color: #e0e0e0; }
button:hover { background: #555; }
button:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
.diagnostics { margin-top: 20px; font-size: 12px; color: #aaa; }
.diagnostics button { flex: none; padding: 4px 0; color: #ddd; background: none; border: 0; text-decoration: underline; }
textarea { width: 100%; height: 100px; margin-top: 8px; box-sizing: border-box; }
</style>
