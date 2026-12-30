// Local notifications via expo-notifications. Local only: we never request a push token, and
// there is no server. Native (iOS/Android) only; every function is a no-op on web.
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

export const notificationsSupported = Platform.OS === 'ios' || Platform.OS === 'android';

export const CHANNELS = { severe: 'severe-weather', forecast: 'forecast-changes' } as const;
type Channel = (typeof CHANNELS)[keyof typeof CHANNELS];

// Show our notifications even if the background task happens to fire while the app is open.
if (notificationsSupported) {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
  } catch {
    // module missing (Expo Go quirks): notifications just won't show in the foreground
  }
}

// Android 8+ needs channels; Android 13+ won't even show the permission prompt until one exists.
export async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNELS.severe, {
    name: 'Severe weather alerts',
    description: 'New National Weather Service alerts rated Severe or Extreme for your place',
    importance: AndroidImportance.HIGH,
  });
  await Notifications.setNotificationChannelAsync(CHANNELS.forecast, {
    name: 'Forecast change alerts',
    description: "Big changes to today's or tomorrow's forecast for your place",
    importance: AndroidImportance.DEFAULT,
  });
}

export type PermState = 'granted' | 'undetermined' | 'denied' | 'unsupported';

function toState(s: Notifications.NotificationPermissionsStatus): PermState {
  if (s.granted || s.ios?.status === IosAuthorizationStatus.PROVISIONAL) return 'granted';
  return s.canAskAgain ? 'undetermined' : 'denied';
}

export async function getNotificationPermission(): Promise<PermState> {
  if (!notificationsSupported) return 'unsupported';
  try {
    return toState(await Notifications.getPermissionsAsync());
  } catch {
    return 'unsupported';
  }
}

// Only called when the user turns an alert toggle on (never at launch).
export async function requestNotificationPermission(): Promise<PermState> {
  if (!notificationsSupported) return 'unsupported';
  try {
    await ensureChannels();
    const cur = await getNotificationPermission();
    if (cur !== 'undetermined') return cur;
    return toState(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } }));
  } catch {
    return 'unsupported';
  }
}

export async function postNow(channel: Channel, content: { title: string; body: string; data?: Record<string, unknown> }) {
  if (!notificationsSupported) return;
  await Notifications.scheduleNotificationAsync({
    content: { title: content.title, body: content.body, data: content.data ?? {}, sound: true },
    // Android: deliver immediately on the right channel. iOS: null = deliver now.
    trigger: Platform.OS === 'android' ? { channelId: channel } : null,
  });
}
