// On-device background refresh. Replaces the server/FCM plan: no Cloud Functions,
// no push credentials, no Blaze plan. The OS decides when this runs (iOS
// BGTaskScheduler, Android WorkManager); we ask for roughly hourly and accept
// that iOS often runs it less. The app also refreshes on every load.
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { checkAlertsInBackground } from './alerts/background';
import { refreshWidgetsInBackground } from './widgetData';

export const REFRESH_TASK = 'skycast-refresh';

// Must run at module scope (imported from index.ts) so the task exists when the
// OS launches the app headless.
if (Platform.OS !== 'web') {
  TaskManager.defineTask(REFRESH_TASK, async () => {
    let fresh: Awaited<ReturnType<typeof refreshWidgetsInBackground>> = null;
    let ok = true;
    try {
      fresh = await refreshWidgetsInBackground();
    } catch {
      ok = false;
    }
    // Local alert notifications (NWS severe alerts, forecast changes). Reuses the widget fetch;
    // never allowed to fail the task or the widget refresh.
    try {
      await checkAlertsInBackground(fresh);
    } catch {}
    return ok ? BackgroundTask.BackgroundTaskResult.Success : BackgroundTask.BackgroundTaskResult.Failed;
  });
}

export async function registerBackgroundRefresh() {
  if (Platform.OS === 'web') return;
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(REFRESH_TASK)) return;
    await BackgroundTask.registerTaskAsync(REFRESH_TASK, { minimumInterval: 60 });
  } catch {
    // Expo Go / unsupported: the app still refreshes on load
  }
}
