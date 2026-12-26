import { reactive } from 'vue';

// 菜单级全局模态弹窗（单例，同时至多一个）：确认 + 取消。供菜单层组件做确认操作使用；
// Promise 化调用侧写法：
//   const { ok } = await showMenuDialog({ title, message, confirmText, cancelText });
// 确认键 / Enter = 确认（resolve { ok:true }）；取消键 / Esc / 点击遮罩 = 取消（resolve { ok:false }）。
// 渲染层见 MenuDialog.vue（App.vue 全局挂载一次）。

const state = reactive({
  open: false,
  title: '',
  message: '',
  confirmText: '确认',
  cancelText: '取消',
});

let resolver = null;

/** 打开弹窗并等待用户答复；已有弹窗打开时后来者直接以取消兑现（菜单级串行足够）。 */
export function showMenuDialog({
  title = '', message = '',
  confirmText = '确认', cancelText = '取消',
} = {}) {
  if (state.open) return Promise.resolve({ ok: false });
  state.title = title;
  state.message = message;
  state.confirmText = confirmText;
  state.cancelText = cancelText;
  state.open = true;
  return new Promise((resolve) => { resolver = resolve; });
}

/** 只读状态（MenuDialog.vue / App.vue 绑定用，勿直接改写）。 */
export function menuDialogState() { return state; }

function settle(ok) {
  if (!state.open || !resolver) return;
  state.open = false;
  const r = resolver;
  resolver = null;
  r({ ok });
}

/** 确认（确认键 / Enter）。 */
export function confirmMenuDialog() { settle(true); }

/** 取消（取消键 / Esc / 遮罩点击）。 */
export function cancelMenuDialog() { settle(false); }
