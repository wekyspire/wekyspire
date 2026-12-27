import { createRegistry } from '../registryFactory.js';

// 事件定义注册表（RUN_DESIGN §4.4）。事件 = **对话 + 选项 + 逻辑**，内容与结算都在 core。
//
// 契约（事件定义 = plain object，可静态检查）：
//   { id, name, art,
//     mode?: 'both' | 'story' | 'endless',   // 出现模式（缺省 both；故事专属事件用 'story'）
//     fixed?: true,                          // 固定事件：只经 kind 表指定楼层出场，永不进随机池
//     weight?: number,                        // 抽取权重（缺省 1；按楼层/章节分化时再细分）
//     requires?(run) -> boolean,               // 出现前提（缺省恒真）
//     pages: [{speaker,text}] | (run, ctx) => [...],   // 开场白（探索前的叙述）
//     prompt?: string,                       // 选择页问句
//     choices(run, ctx) -> [{id,label,hint?,disabled?,endsRun?}],
//     resolve(run, choiceId, ctx) -> { pages, outcome? } // **只返回叙事与结局出口**；效果自己施加
//   }
//
// 结局出口：resolve 可带 `outcome`——事件过场播完后由 completeRoom 统一执行：
//   { battle: 遭遇描述符[] }   挑战事件选打 → 切战斗（战后奖励照常，之后推进楼层）
//   { room: 'shop' }          购物事件选店 → 本层房内换房（商店义务门接管）
//   { event: 'myth' }         同层接另一固定事件，保留本层奖励
//   { victory: true }         通关前三章后主动结算
// outcome 不是「待执行载荷」——描述符由 core 生成、core 执行，Shell 只播片。
//
// 「效果自己施加」是这套系统的关键：事件选完选项后**主动**调用
// `run/runEffects.js` 的效果原语（gainMoney/healPlayer/gainRelic…），由原语负责改 run 状态
// 并声明表现意图；不返回 { money: 15 } 之类载荷让 Shell 去解释执行。
// `resolve` 的返回值只有叙事（结果页）与 outcome，Shell 拿它继续播片即可，对"事件做了什么"一无所知。
//
// pages 的 choices 由 Shell 摆出（cutscene dialogue step 原生支持），选中的 id 交回 resolve。
const reg = createRegistry('事件');

export const registerEvent = reg.register;
export const getEventDefinition = reg.get;
export const hasEvent = reg.has;
export const allEvents = reg.all;
