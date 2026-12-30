// Records the forecast the user is looking at as the baseline for forecast-change alerts, so the
// background check only reports changes since the user last saw it. Native only.
import { useEffect, useMemo } from 'react';
import type { ConsensusDay } from '../consensus';
import type { Place, SourceForecast } from '../sources';
import { alertPlaceKey } from './nws';
import { notificationsSupported } from './notify';
import { recordForecastSeen } from './store';

export function useForecastSeen(ready: boolean, place: Place, unit: 'F' | 'C', sources: SourceForecast[], days: ConsensusDay[]) {
  const key = `${alertPlaceKey(place)}|${unit}`;
  // `sources` only changes when a fetch for the current place/unit lands, so capture which
  // place/unit they belong to at that moment. While a new place is still loading, `days` is
  // still the old place's forecast and must not be recorded under the new place.
  const srcKey = useMemo(() => key, [sources]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!notificationsSupported || !ready || days.length < 2 || srcKey !== key) return;
    recordForecastSeen(alertPlaceKey(place), unit, days).catch(() => {});
  }, [ready, days, srcKey, key]); // eslint-disable-line react-hooks/exhaustive-deps
}
