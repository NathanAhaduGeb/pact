// Push notifications: permission, the phone's Expo push token, and opening the right screen on tap.
// Push needs a development or store build (not Expo Go) and an EAS project id (see README).
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { supabase } from './supabase';

const TOKEN_KEY = 'pact.pushToken';
const ASKED_KEY = 'pact.pushAsked';

// While the app is open, still show the banner.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export type PushState = 'on' | 'off' | 'blocked' | 'unavailable';

async function permission(ask: boolean): Promise<boolean> {
  if (Platform.OS === 'android') {
    // Android 13+ only shows the prompt once a channel exists.
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Commitments',
      importance: AndroidImportance.HIGH,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!ask || !current.canAskAgain) return false;
  const next = await Notifications.requestPermissionsAsync();
  return next.granted;
}

// Registers this phone for push. With ask, shows the system prompt if it hasn't been answered yet.
export async function enablePush(ask: boolean): Promise<PushState> {
  if (!Device.isDevice) return 'unavailable';
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return 'unavailable';
  try {
    if (!(await permission(ask))) {
      const p = await Notifications.getPermissionsAsync();
      return p.canAskAgain ? 'off' : 'blocked';
    }
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: Platform.OS === 'ios' ? 'ios' : 'android' });
    if (error) return 'unavailable';
    localStorage.setItem(TOKEN_KEY, token);
    return 'on';
  } catch {
    return 'unavailable';
  }
}

// After the first commitment: the moment a reminder obviously helps. Asks once per phone.
export function askForPushOnce() {
  if (localStorage.getItem(ASKED_KEY)) return;
  localStorage.setItem(ASKED_KEY, '1');
  enablePush(true);
}

// On sign out, so this phone stops getting the last person's notifications.
export async function forgetPushToken() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  localStorage.removeItem(TOKEN_KEY);
  await supabase.rpc('unregister_push_token', { p_token: token }).then(() => undefined, () => undefined);
}

export async function pushPermissionState(): Promise<PushState> {
  if (!Device.isDevice) return 'unavailable';
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'on' : p.canAskAgain ? 'off' : 'blocked';
}

// Mounted once when signed in: re-registers silently if allowed, and opens tapped notifications.
export function usePush(enabled: boolean) {
  const router = useRouter();
  const last = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (enabled) enablePush(false);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !last || last.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const url = last.notification.request.content.data?.url;
    if (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')) router.push(url as Href);
    Notifications.clearLastNotificationResponseAsync();
  }, [enabled, last, router]);
}
