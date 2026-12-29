# 第二章 · 南孚宫的夜班

城里没人来收信，柜台上还亮着灯。每隔五秒，签押文房里的印章落下来一次。再往里走，酒杯摆得整整齐齐，等候觐见的地毯一路铺到空座前。

[故事原稿](../story_mode_draft/string.md)写到无人造访、仍在运转的尖塔。[楼层气氛](../battle_gameplay/TOWER.md)给了第二章雷云、风铃和城市里的积压。布景把这两点放在一起。保留第一章从画外左侧进来的光。室内潮湿，冷光只过一阵，铜器、灯芯与暗红布面留一点暖色。第三章才出现成片的坍塌。布景不补写主线，也不改变故事模式当前开放的楼层。

## 路线和构图

实际楼层查 [towerLayout.js](../src/core/run/towerLayout.js)。第 19、20、25、26、30、31 层的六场正战穿过三处，每次再访会走到另一间。第 35 层按本局的首领搭厅。

| 区域 | 厅堂 | 可动部分 |
| --- | --- | --- |
| 公署 | 夜班分信局、签押文房 | 信口的挡板、压印机 |
| 工坊 | 校时厅、引雷工坊 | 钟摆、分针、闸刀和触点间的电弧 |
| 内廷 | 宴厅、候见厅 | 灯与帷幔。桌席和空座前留出过道 |

1. 先由旅程确定房型和遭遇。`shell/battleRoom.js` 把塔种子、实际层号、开场敌人和槽位、友军数传给战斗和观战。进入战斗后，[palacePlan.js](../src/stage/scenes/rooms/palacePlan.js) 在独立的布景随机流上排路线。事件和挑战战避开前后两场的区域，不占正战的名额。
2. `planPalaceLayout` 先扣除战线、进场位和首领活动区。用 `roomFraming.js` 把高台主件的包围盒投到标准战斗机位，优先选估计可见面积达 95% 的位置。它只能估计遮挡，最后还要带着牌桌看。侧廊按开场编队留军械、蝶粉或账册。召唤、换位、击倒都不重排房间。
3. 只给入选布局建模。`palaceStructure.js` 负责组装，`palaceOffice.js`、`palaceWorks.js`、`palaceCourt.js` 各管一处。`palaceAisle.js` 布置侧廊，`palaceTraces.js` 画水迹。新增活动件时分出转轴，静止部分合并。石墙和要塞共用 `masonry.js`。

## 把动作接到场景上

- `art/palaceInk.js` 只调宫殿敌人的底色。读取一次画稿，在暗布里加蓝灰反光，收住纸白。战斗和塔外预览共用。毒、燃烧和受击闪光叠在底色上，保留手绘文件和透明轮廓。
- `animator/standeeSkin.js` 分配关节。改重心先检查脚底，守钟人身边的落地钟要稳。`animator/palacePoses.js` 管动作时序。`fx/scripts/enemies/palaceActs.js` 和 `fx/scripts/bosses/palaceArrival.js` 从关节位置发出光、弹道和落地波纹。结算经原有指令和回执，快进、打断和离场都要释放临时对象。
- `chapterInterior.js` 接收亮相、招式、命中和雷光。`palaceMotion.js` 跟随舞台时间更新已有机构，持续状态读已呈现的快照。跳过开场也要能对上存活人数和当前意图。

| 首领 | 画面里核对什么 |
| --- | --- |
| 宫殿骑士长 | 剑锋反光划到尖端，背后两把剑按在场侍从数各自转动 |
| 烛厅守钟人·卡珊 | 三根蜡烛依次点亮。将要鸣钟和被止住时，钟的摆幅不同 |
| 宴厅主教·马尔尚 | 手边的金光落下，后方杯盏颤动 |
| 确认使·是与否 | 圆环和叉分别亮起。意图交换时天平换边，单独存活时倾角加大 |

## 复现和检查

- 开发服上打开 `roomGallery.html?floor=19&seed=2712`。维持种子切换楼层、同行和挑战。用 `roomGallery.html?floor=35&seed=2712&enemy=oracleYes` 看双使。动作逐帧检查用 `fxGallery.html?motion=bolt&ms=159`。
- `node tools/testPalacePlan.mjs --survey` 扩大路线抽样，检查占地、估计遮挡、同种子重建、机构和资源释放。`node tools/testBattleMotionBrowser.mjs --palace` 在真实网页里走四场首领和两组普通编队。
- `node tools/saveForge.mjs --out palace-soak --floor 35 --seed 2712` 建立隔离调试档。`node tools/gpuSoak.mjs --save palace-soak --rounds 6 --height 1080 --speed 3 --gc --same-loot --assert-resources` 固定掉落比较回图后的开销。要观察背包逐渐装满的情形，去掉 `--same-loot`，把 `--assert-resources` 改成 `--assert-rt`。Three 统计的纹理字节数只用于同条件比较。
