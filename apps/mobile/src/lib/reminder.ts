import * as Notifications from 'expo-notifications';
const ID = 'care-month';
/** A local message once a month. It is made by the phone itself, so the platform knows nothing about it. */
export const careReminder = {
  on: async () => (await Notifications.getAllScheduledNotificationsAsync()).some((n) => n.identifier === ID),
  set: async (v: boolean) => { await Notifications.cancelScheduledNotificationAsync(ID).catch(() => {}); if (v) await Notifications.scheduleNotificationAsync({ identifier: ID, content: { title: 'Agentut', body: 'It is time to look for what can be cleaned on this phone', data: { link: 'agentut://care' } }, trigger: { type: Notifications.SchedulableTriggerInputTypes.MONTHLY, day: 1, hour: 11, minute: 0 } }); return v; },
};
