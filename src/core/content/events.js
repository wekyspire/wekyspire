// 事件内容装配（显式 import 触发登记）。一文件一事件，放 `events/` 子目录——
// 事件会成规模增长（故事模式），文件级隔离便于并行增删。
import './events/moneyBag.js';
import './events/spring.js';
import './events/sparringAutomaton.js';
import './events/bloodAltar.js';
// 固定事件（kind 表指定层专用，fixed: true 永不进随机池）
import './events/challenge.js';
import './events/market.js';
import './events/restEvent.js';
import './events/myth.js';
import './events/backwardClock.js';
import './events/echoRecord.js';
import './events/cloudWell.js';
import './events/redMitten.js';
import './events/thunderChimes.js';
import './events/punchPress.js';
import './events/rollCall.js';
import './events/nightPost.js';
import './events/lastBoat.js';
import './events/cloudGate.js';
import './events/cloudReply.js';
import './events/lastFolio.js';
