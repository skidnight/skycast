// Web / fallback: no widgets. Same shape as the native widget so callers don't branch.
import type { ForecastWidgetProps } from './types';

const ForecastWidget = {
  updateSnapshot(_props: ForecastWidgetProps) {},
  updateTimeline(_entries: { date: Date; props: ForecastWidgetProps }[]) {},
  reload() {},
};

export default ForecastWidget;
