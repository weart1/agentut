import * as Notifications from 'expo-notifications';
import { client } from './core';
import { system } from './device';
import { screenOf } from './links';
import { refreshWidgets, clearSurfaces } from './surface';

/** The text of a message is made by the server and says nothing about the content, so a lock screen shows nothing private. */
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: true }) });
async function channels() {
  if (system !== 'android') return; const hide = Notifications.AndroidNotificationVisibility.PRIVATE;
  await Notifications.setNotificationChannelAsync('approvals', { name: 'Decisions that wait for you', importance: Notifications.AndroidImportance.HIGH, lockscreenVisibility: hide });
  await Notifications.setNotificationChannelAsync('default', { name: 'Results and messages', importance: Notifications.AndroidImportance.DEFAULT, lockscreenVisibility: hide });
  await Notifications.setNotificationChannelAsync('work', { name: 'Progress of long tasks', importance: Notifications.AndroidImportance.LOW, lockscreenVisibility: hide });
}
/** The address of this phone goes to the platform only after the person allowed messages. */
export async function registerPush() { const p = await Notifications.getPermissionsAsync(); if (!p.granted) return; const t = await Notifications.getDevicePushTokenAsync(); await client.post('/v1/me/push-tokens', { platform: t.type, token: String(t.data) }).catch(() => {}); }
let off: (() => void)[] = [];
export async function startPush(router: { push: (to: any) => void }) {
  off.forEach((f) => f()); off = []; await channels().catch(() => {}); await registerPush().catch(() => {}); void refreshWidgets();
  const open = (r: Notifications.NotificationResponse | null) => { const data = r?.notification.request.content.data as any; const to = screenOf(data?.link ?? data?.url); if (to) router.push(to); };
  const last = Notifications.getLastNotificationResponse(); if (last) { open(last); Notifications.clearLastNotificationResponse(); }
  const a = Notifications.addNotificationResponseReceivedListener(open); const b = Notifications.addNotificationReceivedListener(() => void refreshWidgets()); const c = Notifications.addPushTokenListener(() => void registerPush()); off = [() => a.remove(), () => b.remove(), () => c.remove()];
}
/** After sign-out no message of the person may stay on the screen. */
export function stopPush() { off.forEach((f) => f()); off = []; void Notifications.dismissAllNotificationsAsync().catch(() => {}); void Notifications.setBadgeCountAsync(0).catch(() => {}); void Notifications.unregisterForNotificationsAsync().catch(() => {}); void clearSurfaces().catch(() => {}); }
