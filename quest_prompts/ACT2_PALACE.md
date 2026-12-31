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

## 0.23 的演出接点

沿路能认出同样的蜡封。公署的邮格吐出带圆蜡印的信，信翻落在一摞旧件上。到值房，夹头沿有垂度的索道把信交给另一只柜子，空车返回。内廷的椅子上也堆着信。两把仪仗扇按时俯下，席上没有人。两位确认使的光每次只能到一根杖上，保留原稿里只能回答「是」或「否」的限制。这里没有新增对白或故事解锁条件。

- [水面](../src/stage/scenes/rooms/palaceWater.js)和积雪共用 `tileSheet`，只取实际砖顶，在材质里沿相机和光源的连线取一段破碎倒影。五个水圈槽接脚步、落雨、受击。地毯和火盆旁吸水，脚步声在干处不附带溅水。室内不需要额外的反射相机。烛火共用一块动态几何。
- [值房](../src/stage/scenes/rooms/palaceLodge.js)复用公署信柜、蜡封件和内廷帷幔。第 30 层起接近内廷，信柜换成一排空椅。只替换第二章的营地、单独休息室和商店背景。扣款按已显示的金额变动发声。落拳按动作标记震落积水。天气在舞台时间上先起风、再闪电、再传来远雷。没有剧本、互动和走位接管时才由角色回应。
- [关节坐标](../src/stage/animator/palaceSockets.js)与高台转轴都能给出世界坐标。[传递特效](../src/stage/fx/relay.js)每帧重采两端，按抵达时刻放行节拍。先行中止不补发。换立绘时核对挂点，不要把屏幕坐标写死。剑尖、短刃和肩盾用同一近身求解器，落脚和碰撞各有自己的时刻。
- [读招](../src/stage/fx/palaceSigns.js)只读已呈现快照。削针包含打在盾上的攻击。玩家出到第三张牌时，灯税吏拨珠回灯。双使共用一根线，第三张牌让一方接答，另一方退让。断线只演一次。已转段标志由 Bridge 投影，守钟人的机芯加快，主教席上的烛光退到酒杯边。加载转段后的现场不会再演一遍转段。

## 复现和检查

- 开发服上打开 `roomGallery.html?floor=19&seed=2712`。维持种子切换楼层、同行和挑战。用 `roomGallery.html?floor=35&seed=2712&enemy=oracleYes` 看双使。动作逐帧检查用 `fxGallery.html?motion=bolt&ms=159`、`?motion=thrust&ms=279`、`?motion=prayer&ms=525` 和 `?motion=muted&ms=224`。
- `node tools/testPalacePlan.mjs --survey` 扩大路线抽样，检查占地、估计遮挡、同种子重建、机构和资源释放。`node tools/testBattleMotionBrowser.mjs --palace` 在真实网页里走四场首领、三组普通编队和一次主动止钟。`node tools/testInteractionsBrowser.mjs checkPalaceRooms` 用鼠标核对交易、打桩和同行。
- `node tools/saveForge.mjs --out palace-soak --floor 35 --seed 2712` 建立隔离调试档。`node tools/gpuSoak.mjs --save palace-soak --rounds 6 --height 1080 --speed 3 --gc --same-loot --assert-resources` 固定掉落比较回图后的开销。要观察背包逐渐装满的情形，去掉 `--same-loot`，把 `--assert-resources` 改成 `--assert-rt`。Three 统计的纹理字节数只用于同条件比较。
