/** Everything on the phone that the app may ask for. Location, calls, SMS and control of the screen are not on this list on purpose. */
export type AccessId = 'notifications' | 'calendar' | 'photos' | 'contacts' | 'microphone' | 'camera' | 'usage';
export type State = 'allowed' | 'limited' | 'off' | 'not_asked';
export interface AccessInfo { id: AccessId; icon: string; title: string; why: string; sees: string; hidden: string; refused: string; android?: true; /** Rights of agents that use this access. */ scopes: string[] }
export const ACCESS: AccessInfo[] = [
  { id: 'notifications', icon: 'bell', title: 'Notifications', why: 'To tell you at once when an action needs your decision or a task is ready.', sees: 'Nothing. The app only shows messages.', hidden: 'The lock screen never shows the content of an action unless you turn it on.', refused: 'You’ll see approvals only inside the app.', scopes: [] },
  { id: 'calendar', icon: 'calendar', title: 'Calendar', why: 'To build the plan of your day around the events you already have.', sees: 'Titles, times and places of your events.', hidden: 'Other apps, your contacts and your location.', refused: 'You can type the plans of the day yourself.', scopes: ['device.calendar'] },
  { id: 'photos', icon: 'image', title: 'Photos', why: 'To find copies of photos and large videos. The search runs on this phone.', sees: 'Photos and videos, their size and date.', hidden: 'Photos are compared here and are not sent anywhere.', refused: 'You can choose single photos instead.', scopes: ['device.photos'] },
  { id: 'contacts', icon: 'people', title: 'Contacts', why: 'To find people that are saved twice. The search runs on this phone.', sees: 'Names, numbers and emails in your contacts.', hidden: 'Calls and messages. Contacts are not sent anywhere.', refused: 'This feature stays closed. Everything else works.', scopes: ['device.contacts'] },
  { id: 'microphone', icon: 'mic', title: 'Microphone', why: 'To write down a task that you say.', sees: 'Your voice while the button is on.', hidden: 'Anything you say when the button is off. The recording is not kept.', refused: 'You can type the task.', scopes: [] },
  { id: 'camera', icon: 'camera', title: 'Camera', why: 'To take a picture of a document for a task.', sees: 'Only the picture you take.', hidden: 'Your other photos.', refused: 'You can choose a file that you already have.', scopes: [] },
  { id: 'usage', icon: 'chart', title: 'Usage statistics', why: 'To see which apps you have not opened for a long time.', sees: 'The names of apps, their size and when you opened them last.', hidden: 'What you do inside apps.', refused: 'You’ll see the list of apps without how often you use them.', android: true, scopes: [] },
];
export const accessInfo = (id: string) => ACCESS.find((a) => a.id === id);
export interface SystemAnswer { granted: boolean; canAskAgain?: boolean; status?: string; accessPrivileges?: 'all' | 'limited' | 'none' }
export const stateOf = (r: SystemAnswer): State => (r.granted ? (r.accessPrivileges === 'limited' ? 'limited' : 'allowed') : r.status === 'undetermined' ? 'not_asked' : 'off');
/** After a firm "no" the system shows no window any more, so the only way is the settings of the phone. */
export const next = (r: SystemAnswer): 'done' | 'ask' | 'settings' => (r.granted ? 'done' : r.canAskAgain === false ? 'settings' : 'ask');
export const NAMES: Record<State, string> = { allowed: 'Allowed', limited: 'Limited', off: 'Off', not_asked: 'Off' };
export const unused = (state: State, last: number | null, now: number) => (state === 'allowed' || state === 'limited') && last !== null && now - last > 90 * 86_400_000;
