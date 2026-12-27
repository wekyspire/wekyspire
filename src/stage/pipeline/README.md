# 一帧由谁提交

[StageManager](../StageManager.js) 持有设备、画布、两台相机和帧循环。它先让舞台更新对象和相机，再调用一次 [RenderPipeline.draw](RenderPipeline.js)。无论绘制成败，帧尾都推进资源回收。

舞台提供 `scene`、可选的 `uiScene` 和 `renderView`。游戏和[画廊](../../debug/galleryFrame.js) 共用 `submitView`。新增演出时，优先给场景挂物件、登记粒子池或更新 uniform。需要新绘制步骤时，在链内用 [RenderFrame](RenderFrame.js) 提交。舞台和演出不保存渲染器，不调整清屏状态，也不在 tick 里自行发起 GPU 计算。

## 帧顺序

| 顺序 | 负责的内容 |
| --- | --- |
| 1. 粒子 | 依次更新当前视图的 `particles`。发射、模拟和显示数据就绪后，世界和 UI 才读取本帧数据 |
| 2. 世界 | 地图画塔楼、体积云和合成。战斗与房间画场景色、月光历史、光照合成和辉光。无世界链的舞台直接绘制 |
| 3. 层牌 | 地图的 `overlay` 用透视相机，保留已有颜色，只清深度 |
| 4. UI | 正交相机绘制。开后处理时用透明底、辉光和预乘混合。关闭时清深度直绘 |
| 5. 提交 | 还原帧开始时的渲染状态。所有步骤同步返回后，才交换月光历史并推进抖动相位 |

实验路径 `?deferred=1` 用 G-buffer、分块光源剔除、光照和前向补绘替换房间场景色步骤。G-buffer 的深度图在单位和粒子材质构造前就确定，月光阴影则等本帧 G-buffer 画完再取。暂缺阴影时保留房间颜色，跳过体积光。房间绘制用的 r185 上下文只在 `frame.inRoom` 内生效。

帧内不等待 GPU 完成。回滚只覆盖应用临时状态和还没执行的 `onCommit`，已经提交的 GPU 工作无法撤回。设备丢失、异步校验错误和前台停帧由 [renderHealth](../renderHealth.js) 另行记录。

## 加一道后处理

1. 在所属链用 [createRenderTargets](targets.js) 登记目标，名字包含链和用途。纯全屏输出用默认深度模式，需要遮挡用 `test`，后续还要采样深度才用 `sampled`。多颜色附件的名字须与 TSL 输出槽一致。统一从链的 `resize` 调整尺寸。
2. 给每次 `frame.draw`、`frame.fullscreen` 或 `frame.compute` 起稳定的名字。在 `reads` 里列出本帧采样的渲染目标，跨帧输入单列为 `history`。依赖检查按整张目标执行，不分析着色器、普通贴图或存储缓冲。不能采样自己正在写的目标。屏幕用 `null` 表示。
3. 选择清屏方式。默认 `clear`，透明黑底用 `transparent`，保留颜色和深度用 `load`，只清深度用 `depth`。后两种要求本帧已写入。材质、灯光等临时替换由发起方用 `try/finally` 撤销。
4. 需要上一帧时，准备独立的读图和写图。首次绘制和尺寸改变时用占位图。交换引用放在 `frame.onCommit` 中，只做同步赋值。确保最后一道 UI 抛错时也能沿用前一帧的历史。
5. 在 [管线回归](../../../tools/testRenderPipeline.mjs) 加入该步骤的顺序、故障注入和回收断言。涉及深度、透明度和混合的改动还要跑真机像素测试。

## 资源归属

- 房间视图由 `stageManager.createRoomView` 创建。离场先调用 `renderView.dispose()`，退还替换过的材质和图层，再拆场景。地图可以暂时让出画面，云层和粒子池由地图保留至整局结束。
- 布局和拾取用 CSS 坐标。背板服从玩家选择的分辨率上限、设备最大纹理边长和最高 2 倍的像素比。世界目标不超过 CSS 与背板尺寸。实验延迟路径还有 256×144 个 16 像素图块的灯表上限，超出时只等比缩小该世界链。
- UI 合成器归管线。进入没有 UI 的舞台、返回标题或关掉后处理时释放。启动暖场退场前核对当前舞台，避免覆盖已经开始的新局。
- [辉光临时图](../post/bloomTargets.js) 按用途和精确像素尺寸共享，同时只允许一条链使用。世界合成完毕，UI 才可覆盖。半分辨率两张模糊图和全分辨率偏移图分开登记，偏移图首次有可见写入件才申请，带自己的深度附件。没有写入件时采样黑图。最后一条链退出即释放，不保留闲置尺寸。场景色、月光历史和场景深度不参与共享。
- [GpuResourceScope](../gpuResources.js) 负责最终释放。作用域中的独占槽位用 `scope.replace` 换件，先换挂再收旧件。跨对象共享要明确所有者，常驻缓存才 pin。离场资源延迟三帧回收。Three 的 `setSize` 也会发送 dispose 通知，切勿拦截原型或据此推断对象永久退役。
- 只有 [threeR185.js](../threeR185.js) 处理旧版本的属性、绑定、场景列表和灯光上下文缓存。升级 Three 时先在新版本复测，再决定是否仍需兼容处理。

## 复查

在游戏局内调用 `window.__shell.stageManager.getPipelineInfo()`，可查看最后一帧的步骤名、失败位置、当前目标尺寸和辉光工作图的估算字节数。报告不持有真实渲染对象。观战使用 `window.__watch`。间歇故障看 `getRenderDiagnostics()` 和 [长局排查记录](../../../handoffs/WEBGPU_LIFETIME_AUDIT.md)。

默认 `npm test` 包含无显卡的资源与帧顺序检查，单独运行用 `npm run test:gpu`。启动本地开发服后，再依次运行 `npm run test:gpu:browser` 和 `npm run test:gpu:pixels`。固定战斗的长时间回收检查用 [gpuSoak](../../../tools/gpuSoak.mjs)。
