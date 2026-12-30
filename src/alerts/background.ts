// Alert checks run from the background refresh task (src/backgroundRefresh.ts). On-device only:
// fetch, compare with what we stored last time, and post a local notification if something new
// or material turned up. Fast and failure-tolerant: each check swallows its own errors.
import { consensusDaily } from '../consensus';
import { calibrationFor } from '../scoreboard';
import type { Place, SourceForecast } from '../sources';
import { loadWidgetContext, type BackgroundForecast, type WidgetContext } from '../widgetData';
import { changeNotification, diffForecast, mergeBaseline, RATE_LIMIT_MS } from './forecastChange';
import { alertPlaceKey, fetchNwsAlerts, isSevere, type NwsAlert } from './nws';
import { CHANNELS, getNotificationPermission, postNow } from './notify';
import { canSendForecastChangeAlerts } from './proGate';
import { alreadyNotified, pruneNotified, withNotified } from './dedupe';
import { loadAlertSettings, loadBaseline, loadNotified, loadRate, saveBaseline, saveNotified, saveRate } from './store';

export const placeLabel = (p: Place) => (p.name === 'Current location' ? 'your location' : p.name);

const untilText = (a: NwsAlert) => {
  const t = a.ends ?? a.expires;
  return t ? `Until ${new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. ` : '';
};

export async function checkSevereAlerts(place: Place, now = Date.now()): Promise<number> {
  const alerts = (await fetchNwsAlerts(place, { timeoutMs: 15000 })).filter(isSevere);
  const seen = pruneNotified(await loadNotified(), now);
  const fresh = alerts.filter((a) => !alreadyNotified(seen, a));
  const posted: NwsAlert[] = [];
  const where = placeLabel(place);
  try {
    if (fresh.length > 2) {
      await postNow(CHANNELS.severe, {
        title: `⚠️ ${fresh.length} severe weather alerts · ${where}`,
        body: Array.from(new Set(fresh.map((a) => a.event))).join(', ') + '. Open SkyCast for details.',
        data: { kind: 'nws-alerts', ids: fresh.map((a) => a.id) },
      });
      posted.push(...fresh);
    } else {
      for (const a of fresh) {
        await postNow(CHANNELS.severe, {
          title: `⚠️ ${a.event} · ${where}`,
          body: `${untilText(a)}${a.headline}`,
          data: { kind: 'nws-alert', id: a.id },
        });
        posted.push(a);
      }
    }
  } catch {
    // posting failed part-way: only remember what actually went out
  }
  await saveNotified(withNotified(seen, posted, now)); // also persists the pruning
  return posted.length;
}

export async function checkForecastChange(ctx: WidgetContext, sources: SourceForecast[], now = Date.now()): Promise<boolean> {
  if (!(await canSendForecastChangeAlerts())) return false;
  // same consensus the app and widget show (accuracy weights + peak correction)
  const days = consensusDaily(sources, ctx.unit, ctx.weights ?? undefined, calibrationFor(ctx.cal));
  if (days.length < 2) return false;
  const key = alertPlaceKey(ctx.place);
  const base = await loadBaseline();
  const comparable = !!base && base.key === key && base.unit === ctx.unit;
  const changes = comparable ? diffForecast(base!.days, days, ctx.unit) : [];
  let notified = false;
  if (changes.length) {
    const rate = await loadRate();
    if (!rate[key] || now - rate[key] >= RATE_LIMIT_MS) {
      const n = changeNotification(placeLabel(ctx.place), changes, ctx.unit);
      await postNow(CHANNELS.forecast, { ...n, data: { kind: 'forecast-change', date: changes[0].date } });
      notified = true;
      await saveRate({ ...rate, [key]: now }, now);
    }
    // rate-limited: keep the old baseline so the change is still reported once allowed
  }
  await saveBaseline(mergeBaseline(comparable ? base : null, key, ctx.unit, days, notified ? 'seen' : 'fill', now));
  return notified;
}

export async function checkAlertsInBackground(fresh: BackgroundForecast | null) {
  const settings = await loadAlertSettings();
  if (!settings.severe && !settings.forecastChange) return;
  if ((await getNotificationPermission()) !== 'granted') return;
  const ctx = fresh?.ctx ?? (await loadWidgetContext());
  if (!ctx) return;
  await Promise.allSettled([
    settings.severe ? checkSevereAlerts(ctx.place) : Promise.resolve(0),
    // forecast changes need the fresh forecast the widget refresh just fetched, with the models in it: an
    // NWS-only forecast (Open-Meteo unavailable) would differ from the baseline just because it's thinner
    settings.forecastChange && fresh?.modelsOk ? checkForecastChange(ctx, fresh.sources) : Promise.resolve(false),
  ]);
}
