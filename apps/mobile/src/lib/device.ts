import * as Integrity from '@expo/app-integrity';
import * as ed from '@noble/ed25519';
import { requireOptionalNativeModule } from 'expo';
import * as Application from 'expo-application';
import * as Calendar from 'expo-calendar';
import Constants from 'expo-constants';
import { Contact, ContactField, getPermissionsAsync as contactsNow, requestPermissionsAsync as contactsAsk } from 'expo-contacts';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
import * as Local from 'expo-local-authentication';
import { Asset, AssetField, getPermissionsAsync as photosNow, MediaType, Query, requestPermissionsAsync as photosAsk } from 'expo-media-library';
import * as Notifications from 'expo-notifications';
import * as Secure from 'expo-secure-store';
import { ExpoSpeechRecognitionModule as Speech } from 'expo-speech-recognition';
import { Platform, PermissionsAndroid } from 'react-native';
import { PhoneCare } from '../../modules/phone-care';
import type { App, Person, Photo, Video } from './care';
import type { DeviceInfo } from './client';
import { isPicture, type Piece } from './share';
import type { AccessId, SystemAnswer } from './phone-access';
import { b64, b64url, unb64, type Files, type Secrets } from './store';

export const native = true;
const extra = (Constants.expoConfig?.extra ?? {}) as { api: string; web: string; build: string };
export const API = extra.api; export const WEB = extra.web; export const BUILD = extra.build; export const VERSION = Application.nativeApplicationVersion ?? '1.0.0';
export const system = Platform.OS === 'ios' ? 'ios' as const : 'android' as const;
export const random = (n: number) => Crypto.getRandomBytes(n); export const newKey = () => Crypto.randomUUID();

/** Tokens and keys: Keychain on iOS and Keystore on Android. They never leave this device and are not in backups. */
const HERE = { keychainAccessible: Secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const secrets: Secrets = { get: (k) => Secure.getItemAsync(k, HERE), set: (k, v) => Secure.setItemAsync(k, v, HERE), remove: (k) => Secure.deleteItemAsync(k, HERE) };
const folder = () => { const d = new Directory(Paths.document, 'saved'); if (!d.exists) d.create({ intermediates: true }); return d; };
export const files: Files = {
  read: async (n) => { const f = new File(folder(), n); return f.exists ? f.text() : null; }, write: async (n, v) => { const f = new File(folder(), n); if (!f.exists) f.create(); f.write(v); },
  remove: async (n) => { const f = new File(folder(), n); if (f.exists) f.delete(); }, list: async () => folder().list().filter((x) => x instanceof File).map((x) => x.name),
};
/** After a new installation iOS still has old keys, so the first start removes them. */
export async function firstStart() { const mark = new File(Paths.document, 'installed'); if (mark.exists) return; for (const k of ['tokens', 'store_key', 'device_key', 'device_key_mode']) await Secure.deleteItemAsync(k, HERE).catch(() => {}); mark.create(); }
export async function deviceInfo(): Promise<DeviceInfo> { let id = await secrets.get('device_id'); if (!id) { id = newKey(); await secrets.set('device_id', id); } return { id, name: (Device.deviceName ?? Device.modelName ?? (system === 'ios' ? 'iPhone' : 'Android phone')).slice(0, 80), platform: system }; }

// ---- the key that signs dangerous actions (APP-2) ----
/**
 * With Face ID or a fingerprint the key itself is locked by the system: without a match it can't be read at all.
 * Where only a code of the phone exists, the app asks for the code first. Without any lock there is no key, and the person confirms by email.
 */
const mode = (): 'strong' | 'code' => (Secure.canUseBiometricAuthentication() ? 'strong' : 'code');
const LOCK = { ...HERE, keychainAccessible: Secure.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY, authenticationPrompt: 'Confirm it’s you' };
export const deviceKey = {
  async possible() { return (await Local.getEnrolledLevelAsync()) !== Local.SecurityLevel.NONE; },
  async exists() { return !!(await secrets.get('device_key_mode')); },
  /** Returns the public half for the platform. */
  async create(): Promise<string | null> {
    if (!(await deviceKey.possible())) return null; const m = mode(); const secret = random(32); await Secure.setItemAsync('device_key', b64(secret), { ...LOCK, requireAuthentication: m === 'strong' }); await secrets.set('device_key_mode', m); return b64url(await ed.getPublicKeyAsync(secret));
  },
  async sign(text: string, why: string): Promise<string | null> {
    const m = await secrets.get('device_key_mode'); if (!m) return null;
    try {
      if (m === 'code' && !(await Local.authenticateAsync({ promptMessage: why, disableDeviceFallback: false, cancelLabel: 'Cancel' })).success) return null;
      const v = await Secure.getItemAsync('device_key', { ...LOCK, authenticationPrompt: why, requireAuthentication: m === 'strong' }); if (!v) { await deviceKey.remove(); return null; } // a new face or finger was added, the old key is gone
      return b64url(await ed.signAsync(new TextEncoder().encode(text), unb64(v)));
    } catch { return null; }
  },
  async remove() { await Secure.deleteItemAsync('device_key', LOCK).catch(() => {}); await secrets.remove('device_key_mode'); },
};
// ---- is this the real app on a sound phone ----
export type Proof = { apple?: { key_id: string; attestation: string }; google?: { token: string } };
/** Is the protection of the phone removed? The answer of the phone itself, so it helps an honest person and doesn't stop a skilled one. */
export const brokenPhone = () => Device.isRootedExperimentalAsync().catch(() => false);
/** Apple or Google say that the app is genuine. The question comes from the server, so an old answer is worth nothing. */
export async function proveApp(challenge: string, project: string | null): Promise<Proof> {
  try {
    if (system === 'ios') { if (!Integrity.isSupported) return {}; const key_id = await Integrity.generateKeyAsync(); return { apple: { key_id, attestation: await Integrity.attestKeyAsync(key_id, challenge) } }; }
    if (!project) return {}; await Integrity.prepareIntegrityTokenProviderAsync(project); return { google: { token: await Integrity.requestIntegrityCheckAsync(challenge) } };
  } catch { return {}; } // no network to the store or an old Google Play: the server decides what is closed without an answer
}
/** A chat or a sum is not seen in the list of open apps. */
export async function coverInList() { try { if (system === 'ios') await requireOptionalNativeModule<{ enableAppSwitcherProtection: (blur: number) => Promise<void> }>('ExpoScreenCapture')?.enableAppSwitcherProtection(1); else await PhoneCare?.hideInList?.(); } catch { /* an old system without this */ } }

/** Opens the wallet and the queue of decisions after a look at the face. It guards the screen, not the server. */
export const lookAtMe = async (why: string) => !(await deviceKey.possible()) || (await Local.authenticateAsync({ promptMessage: why })).success;

// ---- access of the phone ----
const NO: SystemAnswer = { granted: false, canAskAgain: false, status: 'denied' };
const plain = (r: any): SystemAnswer => ({ granted: !!r.granted, canAskAgain: r.canAskAgain, status: r.status, accessPrivileges: r.accessPrivileges });
const usage = async (): Promise<SystemAnswer> => ({ granted: !!(await PhoneCare?.hasUsage()), canAskAgain: false, status: 'denied' });
/** The library asks Android for reading and writing together. Agentut only reads, so writing is not in the manifest and reading is asked for directly. */
const READ_CALENDAR = 'android.permission.READ_CALENDAR' as const; const droid = (granted: boolean, canAskAgain = true): SystemAnswer => ({ granted, canAskAgain, status: granted ? 'granted' : 'undetermined' });
const NOW: Record<AccessId, () => Promise<SystemAnswer>> = { notifications: async () => plain(await Notifications.getPermissionsAsync()), calendar: async () => (system === 'android' ? droid(await PermissionsAndroid.check(READ_CALENDAR)) : plain(await Calendar.getCalendarPermissions())), photos: async () => plain(await photosNow(false, ['photo', 'video'])), contacts: async () => plain(await contactsNow()), microphone: async () => plain(await Speech.getPermissionsAsync()), camera: async () => plain(await ImagePicker.getCameraPermissionsAsync()), usage };
const ASK: Record<AccessId, () => Promise<SystemAnswer>> = { notifications: async () => plain(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } })), calendar: async () => { if (system !== 'android') return plain(await Calendar.requestCalendarPermissions()); const r = await PermissionsAndroid.request(READ_CALENDAR); return droid(r === 'granted', r !== 'never_ask_again'); }, photos: async () => plain(await photosAsk(false, ['photo', 'video'])), contacts: async () => plain(await contactsAsk()), microphone: async () => plain(await Speech.requestPermissionsAsync()), camera: async () => plain(await ImagePicker.requestCameraPermissionsAsync()), usage: async () => { await PhoneCare?.openUsageSettings(); return usage(); } };
export const accessNow = (id: AccessId) => NOW[id]().catch(() => NO); export const accessAsk = (id: AccessId) => ASK[id]().catch(() => NO);
export const openSettings = (id?: AccessId) => (id === 'usage' ? PhoneCare?.openUsageSettings() ?? Linking.openSettings() : Linking.openSettings());

// ---- cleaning ----
const PART = 24;
export async function scanPhotos(progress: (done: number, all: number) => void, stop: () => boolean): Promise<Photo[]> {
  const list = await new Query().eq(AssetField.MEDIA_TYPE, MediaType.IMAGE).orderBy({ key: AssetField.CREATION_TIME, ascending: false }).limit(20_000).exeForMetadata(); const out: Photo[] = [];
  for (let i = 0; i < list.length && !stop(); i += PART) {
    const part = list.slice(i, i + PART); const prints = new Map((await PhoneCare?.prints(part.map((a) => a.id), 'photo') ?? []).map((p) => [p.id, p]));
    for (const a of part) { const p = prints.get(a.id); out.push({ id: a.id, uri: a.id, width: a.width ?? 0, height: a.height ?? 0, at: a.creationTime ?? 0, favorite: a.isFavorite, size: p?.size ?? 0, digest: p?.digest ?? undefined, look: p?.look ?? undefined }); }
    progress(Math.min(i + PART, list.length), list.length);
  }
  return out;
}
export async function scanVideos(): Promise<Video[]> { const list = await new Query().eq(AssetField.MEDIA_TYPE, MediaType.VIDEO).orderBy({ key: AssetField.DURATION, ascending: false }).limit(2000).exeForMetadata(); const out: Video[] = []; for (let i = 0; i < list.length; i += 50) { const part = list.slice(i, i + 50); const p = new Map((await PhoneCare?.prints(part.map((a) => a.id), 'video') ?? []).map((x) => [x.id, x.size])); for (const a of part) out.push({ id: a.id, uri: a.id, name: a.filename ?? 'Video', size: p.get(a.id) ?? 0, seconds: a.duration ?? 0, at: a.creationTime ?? 0 }); } return out; }
export async function scanContacts(): Promise<Person[]> {
  const list = await Contact.getAllDetails([ContactField.FULL_NAME, ContactField.PHONES, ContactField.EMAILS, ContactField.COMPANY, ContactField.ADDRESSES]);
  return list.map((c: any) => { const phones = (c.phones ?? []).map((p: any) => p.number ?? '').filter(Boolean); const emails = (c.emails ?? []).map((e: any) => e.address ?? '').filter(Boolean); return { id: c.id, name: c.fullName || c.company || phones[0] || emails[0] || 'No name', phones, emails, fields: phones.length + emails.length + (c.addresses?.length ?? 0) + (c.company ? 1 : 0) }; });
}
export const scanApps = async (): Promise<App[]> => (await PhoneCare?.apps()) ?? [];
/** The phone shows its own window. What the person kept is still there, so the answer is read again from the phone. */
export async function deletePhotos(ids: string[]): Promise<Set<string>> { await Asset.delete(ids.map((id) => new Asset(id))).catch(() => {}); const left = new Set<string>(); for (const id of ids) if (await new Asset(id).getFilename().then(() => true).catch(() => false)) left.add(id); return left; }
export async function deleteContacts(ids: string[]): Promise<Set<string>> { const left = new Set<string>(); for (const id of ids) await new Contact(id).delete().catch(() => left.add(id)); return left; }
export async function deleteApps(ids: string[]): Promise<Set<string>> { const left = new Set<string>(); for (const id of ids) if (!(await PhoneCare?.uninstall(id))) left.add(id); return left; }
export const storage = async () => (await PhoneCare?.storage()) ?? null;
export const openStorage = async () => !!(await PhoneCare?.openStorage());

/** Events of today and tomorrow as plain text. The person sees the file in the task before it goes. */
export async function calendarText(): Promise<string | null> {
  const all = await Calendar.getCalendars(Calendar.EntityTypes.EVENT); if (!all.length) return null; const from = new Date(); from.setHours(0, 0, 0, 0); const to = new Date(from.getTime() + 2 * 86_400_000);
  const list = await Calendar.listEvents(all, from, to); const f = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return ['Events in the calendar of this phone', ...list.slice(0, 100).map((e) => `${e.allDay ? 'All day' : `${f.format(new Date(e.startDate))} to ${f.format(new Date(e.endDate))}`}: ${e.title}${e.location ? `, ${e.location}` : ''}`)].join('\n');
}

// ---- files for a task ----
const piece = (uri: string, name: string, mime: string | null, size: number): Piece => ({ kind: isPicture(mime, name) ? 'photo' : 'file', name, mime, size, uri });
export async function pickFiles(): Promise<Piece[]> { const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true }); return r.canceled ? [] : r.assets.map((a) => piece(a.uri, a.name, a.mimeType ?? null, a.size ?? 0)); }
/** The system picker gives only the chosen pictures, so no access to the library is needed. */
export async function pickPhotos(): Promise<Piece[]> { const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 5, quality: 0.7 }); return r.canceled ? [] : r.assets.map((a, n) => piece(a.uri, a.fileName ?? `Photo ${n + 1}.jpg`, a.mimeType ?? 'image/jpeg', a.fileSize ?? 0)); }
export async function takePhoto(): Promise<Piece[]> { const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 }); return r.canceled ? [] : r.assets.map((a) => piece(a.uri, 'Photo.jpg', 'image/jpeg', a.fileSize ?? 0)); }
/** Pictures are made smaller and lose the place where they were taken. */
export async function readPiece(p: Piece): Promise<{ name: string; content_base64: string }> {
  if (p.kind === 'photo') { const image = await ImageManipulator.manipulate(p.uri!).renderAsync(); const big = Math.max(image.width, image.height) > 1600; const context = ImageManipulator.manipulate(p.uri!); if (big) context.resize(image.width >= image.height ? { width: 1600 } : { height: 1600 }); const r = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.75, base64: true }); return { name: p.name.replace(/\.\w+$/, '') + '.jpg', content_base64: r.base64! }; }
  return { name: p.name, content_base64: await new File(p.uri!).base64() };
}
/** Temporary copies of shared files and pictures. */
export const clearTemporary = () => { for (const x of Paths.cache.list()) try { x.delete(); } catch { /* the system still uses it */ } };
