// 词条归舞台。战后会先释放 bridge 并卸下战斗 HUD，奖励卡仍留在原舞台上。
// 让总线跟随整局或观战会话，避免视觉组件的装卸影响词条。
import { EventNames } from '../bridge/events.js';
import { tooltipShow, tooltipMove, tooltipHide } from './tooltipHub.js';

export function attachTooltipForwarding(...sources) {
  const buses = new Set(sources.filter(Boolean));
  const onShow = ({ kind, payload, x, y }) => tooltipShow(kind, payload, x, y);
  const onMove = ({ x, y }) => tooltipMove(x, y);
  const onHide = () => tooltipHide();
  for (const bus of buses) {
    bus.on(EventNames.TOOLTIP_SHOW, onShow);
    bus.on(EventNames.TOOLTIP_MOVE, onMove);
    bus.on(EventNames.TOOLTIP_HIDE, onHide);
  }
  return () => {
    for (const bus of buses) {
      bus.off(EventNames.TOOLTIP_SHOW, onShow);
      bus.off(EventNames.TOOLTIP_MOVE, onMove);
      bus.off(EventNames.TOOLTIP_HIDE, onHide);
    }
    tooltipHide();
    buses.clear();
  };
}
