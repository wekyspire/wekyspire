# 魏启尖塔 · 开发导览

单人卡牌爬塔游戏。中文注释和文档。Vite 4、Vue 3、Three.js WebGPU / TSL、GSAP，产物是静态站点。入口 `index.html` → `src/shell/main.js`。

## 先看需求对应的原文

- 楼层和四章气氛见 [TOWER.md](battle_gameplay/TOWER.md)。故事以作者的 [string.md](story_mode_draft/string.md) 为主。旧对白是候选草稿，别据此补定人物身份、结局或世界规则。
- 四章实装、跨层事件、敌人反制与试验入口见 [章节导览](battle_gameplay/CHAPTERS.md)。
- 实际楼层以 [towerLayout.js](src/core/run/towerLayout.js) 为准。四章共 67 层。生成器的 1–44 是难度坐标，旧文档里的层号需换算。房型读 `roomOf(run, floor)`，不能现场重掷。
- 战斗见 [战斗总则](battle_gameplay/battle.md)、[守势与破防](battle_gameplay/GUARD.md)、[效果](battle_gameplay/skills/EFFECTS.md)。局内流程、奖励、商店和遗物的设计见 [battle_gameplay](battle_gameplay/)。
- 渲染、卡牌修正、粒子和演出约定见 [quest_prompts](quest_prompts/)。具体参数和已实现行为查代码。发现文档与实装不一致时，区分设计意图和当前行为。

## 开发与验证

| 要做的事 | 入口 |
|---|---|
| 安装、启动、构建 | `npm install`、`npm run dev`（5177）、`npm run build` |
| 逻辑回归 | `npm test`、`npm run test:chapters`，大改再跑 `npm run test:fuzz`。用 BattleDriver / RunDriver 走真实结算，先 import `src/core/content/index.js` |
| 文本试玩 | `node tools/headlessPlay.mjs`，会话在 `tmp/playtests/`。观战用 `tools/broadcast.mjs` 和 `watch.html` |
| 指定现场 | `node tools/saveForge.mjs --out demo --floor 19`，打开 `/?debug=1&save=demo`，F9 切面板 |
| 浏览器验收 | 脚本用 [browserHarness.mjs](tools/browserHarness.mjs)。默认本机 Chromium，可设 `CHROME_EXE`。不加 `--use-gl` 或 `--use-angle`。按状态和演出完成事件等待 |
| 视觉调试 | `fxGallery.html`、`roomGallery.html`、`cloudGallery.html?floor=47`、`modGallery.html`，性能用 `tools/perfProbe.mjs` |

临时脚本、存档和截图放 `tmp/`。不要手改 `dist/`。调试、故事和肉鸽存档隔离，普通局调试改值先转调试槽。恢复过程共用 `core/run/saveRestore.js`。

## 代码边界

依赖方向为 **Shell → Stage → Bridge → Core**。先读相邻实现，尽量沿用现有原语。

- **Core** 只存可序列化的游戏状态。定义由 `content/index.js` 显式装配。随机走种子流。表现经 `ctx.presenter`，不依赖浏览器、Vue 或渲染对象。
- **战斗** 用指令树结算，取消只走内核。PRE 也会在预览里执行，别在里面改世界。POST 反应挂原指令子节点。战斗私有计数放 `battleState.scratch`，订阅标明 owner。敌人意图与行动共用算式。
- **卡牌** 用 `series + 等阶` 命名，系列名不带等阶，Z 卡用单词。费用、冷却、词条走有效卡视图。移动、焚毁、威力、修正用已有指令或 cardKit。战斗描述保留完整机制，数字跟随目标。局外晋升与局内转化分开。
- **旅程** 由 `core/run/runFlow.js` 推进。事件一文件一件，在 `content/events.js` 登记。分支用 `eventFlags`，效果走 `runEffects.js`。遗物抽取走 `relics/draft.js`。肉鸽没有瑞米，同行和主线对白只在故事模式触发。
- **Bridge** 处理意图、快照和演出队列。别从舞台直接改 Core。新增演出要兼容空 presenter、观战和跳过。Shell 用 `runController.js` 编排流程，房间机器放 `stage/machines/`。
- **Stage** 共用 WebGPU 画布。资源归 `GpuResourceScope` 管理，共享缓存 pin。换件时已脱离渲染路径的旧件用 `disposeNow`，离场按帧延迟回收。粒子走 GPU 池，演出中止也要回收灯光、相机和临时对象。
- **显示** 通用机制优先用图形和特征色，详情留给悬停。术语用 `namedTerms.js`，卡牌引用用 `/card{卡id}`。富文本走 `bakeAutoLine` 或 `RichTextInline`。提示框不嵌套。怪物立绘沿用项目已有风格，尊重作者手绘原件。

## 协作与发布

- 上游为 `wekyspire/wekyspire`，开发分支合入 `wekyspire/master` 前先 fetch 并同步主干，保留他人工作。通过 PR 合并，勿直推 master。主干会自动部署。没有明确要求不推送、不发布。
- 玩家可见更新写在 `public/changelog.md` 顶部。格式沿用已有条目，正文 150 字内，写两三条玩家能感受到的变化。同步 `package.json` 与锁文件版本。新系统、底层机制、体系重构、大主题成批新增或整体视觉革新才升中版本，其余升修订号。
- 密钥只从环境变量读取，不提交凭据。新增网络请求或外部依赖应说明用途。
