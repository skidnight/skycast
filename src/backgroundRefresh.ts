// On-device background refresh. Replaces the server/FCM plan: no Cloud Functions,
// no push credentials, no Blaze plan. The OS decides when this runs (iOS
// BGTaskScheduler, Android WorkManager); we ask for roughly hourly and accept
// that iOS often runs it less. The app also refreshes on every load.
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { refreshWidgetsInBackground } from './widgetData';

export const REFRESH_TASK = 'skycast-refresh';

// Must run at module scope (imported from index.ts) so the task exists when the
// OS launches the app headless.
if (Platform.OS !== 'web') {
  TaskManager.defineTask(REFRESH_TASK, async () => {
    try {
      await refreshWidgetsInBackground();
      // v1.2 alerts hook in here too: compare against last-seen consensus, fire a
      // local notification (expo-notifications) if a rule trips. See ROADMAP-v1.2.
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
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
