import * as ed from '@noble/ed25519';
import type { App, Person, Photo, Video } from './care';
import type { DeviceInfo } from './client';
import type { Piece } from './share';
import type { AccessId, SystemAnswer } from './phone-access';
import { b64, b64url, unb64, type Files, type Secrets } from './store';

/**
 * The preview of the app in a browser. It is made for tests and pictures of the screens and is never published.
 * Photos, contacts and apps here are made up, the browser has no access to a real phone.
 */
export const native = false; const Q = new URLSearchParams(globalThis.location?.search ?? '');
const s = globalThis.sessionStorage; if (Q.get('system')) s?.setItem('agt_system', Q.get('system')!);
export const API = globalThis.location?.origin ?? ''; export const WEB = API; export const BUILD = 'preview'; export const VERSION = '1.0.0'; export const system: 'ios' | 'android' = s?.getItem('agt_system') === 'android' ? 'android' : 'ios';
export const random = (n: number) => crypto.getRandomValues(new Uint8Array(n)); export const newKey = () => crypto.randomUUID();
const box = (p: string) => ({ get: async (k: string) => s.getItem(p + k), set: async (k: string, v: string) => s.setItem(p + k, v), remove: async (k: string) => s.removeItem(p + k) });
export const secrets: Secrets = box('agt_key_'); const f = box('agt_file_');
export const files: Files = { read: f.get, write: f.set, remove: f.remove, list: async () => Object.keys(s).filter((k) => k.startsWith('agt_file_')).map((k) => k.slice(9)) };
export async function firstStart() {}
export async function deviceInfo(): Promise<DeviceInfo> { let id = await secrets.get('device_id'); if (!id) { id = newKey(); await secrets.set('device_id', id); } return { id, name: system === 'ios' ? 'iPhone 17' : 'Pixel 10', platform: system }; }
export const deviceKey = {
  async possible() { return true; }, async exists() { return !!(await secrets.get('device_key')); },
  async create(): Promise<string | null> { const k = random(32); await secrets.set('device_key', b64(k)); return b64url(await ed.getPublicKeyAsync(k)); },
  async sign(text: string, _why: string): Promise<string | null> { if (s.getItem('agt_refuse') === '1') return null; const k = await secrets.get('device_key'); return k ? b64url(await ed.signAsync(new TextEncoder().encode(text), unb64(k))) : null; },
  async remove() { await secrets.remove('device_key'); },
};
export const brokenPhone = async () => s.getItem('agt_broken') === '1'; export const proveApp = async (_challenge: string, _project: string | null) => ({}); export async function coverInList() {}
export const lookAtMe = async (_why: string) => s.getItem('agt_refuse') !== '1';

const read = (id: AccessId): SystemAnswer => { const v = s.getItem(`agt_access_${id}`); return { granted: v === 'allowed' || v === 'limited', canAskAgain: v !== 'denied', status: v ? 'denied' : 'undetermined', accessPrivileges: v === 'limited' ? 'limited' : 'all' }; };
export const accessNow = async (id: AccessId) => read(id); export const accessAsk = async (id: AccessId) => { if (!s.getItem(`agt_access_${id}`)) s.setItem(`agt_access_${id}`, 'allowed'); return read(id); };
export async function openSettings(_id?: AccessId) { s.setItem('agt_opened_settings', '1'); }

const DAY = 86_400_000; const now = Date.now(); const gone = new Set<string>(); const left = (ids: string[]) => { const stay = new Set<string>(s.getItem('agt_keep_one') === '1' ? ids.slice(-1) : []); ids.forEach((i) => !stay.has(i) && gone.add(i)); return stay; };
const pic = (a: string, b: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="240" height="240" fill="url(#g)"/><circle cx="170" cy="80" r="30" fill="#fff" opacity=".7"/><path d="M0 240 90 130 150 190 190 150 240 210V240Z" fill="#fff" opacity=".45"/></svg>`)}`;
const PHOTOS: Photo[] = ([['p1', 3, 'a', '#1453ff', '#22e6d6', 3.4e6], ['p2', 3, 'a', '#1453ff', '#22e6d6', 3.4e6], ['p3', 9, 'b', '#ff6a0d', '#ffd21f', 5.1e6], ['p4', 9, 'c', '#ff6a0d', '#ffd21f', 4.2e6], ['p5', 9, 'd', '#ff6a0d', '#ffd21f', 4.0e6], ['p6', 30, 'e', '#7424ff', '#d873ff', 2.8e6]] as [string, number, string, string, string, number][]).map(([id, days, digest, a, b, size], n) => ({ id, uri: pic(a, b), width: n === 3 ? 3000 : 4032, height: 3024, at: now - days * DAY + n * 1000, size, digest, look: digest <= 'a' ? '00ff00ff00ff00ff' : digest === 'e' ? 'f0f0f0f0f0f0f0f0' : `0f0f0f0f0f0f0f0${digest === 'b' ? 'f' : digest === 'c' ? 'e' : 'c'}` }));
export async function scanPhotos(progress: (done: number, all: number) => void, _stop: () => boolean) { progress(6, 6); return PHOTOS.filter((p) => !gone.has(p.id)); }
export async function scanVideos(): Promise<Video[]> { return [{ id: 'v1', uri: '', name: 'IMG_4401.MOV', size: 2.4e9, seconds: 512, at: now - 90 * DAY }, { id: 'v2', uri: '', name: 'IMG_3987.MOV', size: 8.6e8, seconds: 184, at: now - 200 * DAY }, { id: 'v3', uri: '', name: 'IMG_4410.MOV', size: 4e7, seconds: 12, at: now - 5 * DAY }].filter((v) => !gone.has(v.id)); }
export async function scanContacts(): Promise<Person[]> { return [{ id: 'c1', name: 'Nora Blake', phones: ['+1 555 010 2233'], emails: ['nora@example.com'], fields: 3 }, { id: 'c2', name: 'Nora B.', phones: ['(555) 010-2233'], emails: [], fields: 1 }, { id: 'c3', name: 'Paul Ortiz', phones: ['+1 555 010 9911'], emails: [], fields: 1 }].filter((c) => !gone.has(c.id)); }
export async function scanApps(): Promise<App[]> { return ([['com.trails', 'Trail Maps', 4.1e8, 190], ['com.oldgame', 'Block Garden', 9.3e8, 260], ['com.first.bank', 'First Bank', 2.2e8, 120], ['com.auth', 'Authenticator', 4.4e7, 80], ['com.news', 'Morning News', 1.2e8, 3]] as [string, string, number, number][]).map(([id, name, size, days]) => ({ id, name, size, lastUsed: read('usage').granted ? now - days * DAY : null, system: false, work: false, signIn: false, category: null })).filter((a) => !gone.has(a.id)); }
export const deletePhotos = async (ids: string[]) => left(ids); export const deleteContacts = async (ids: string[]) => left(ids); export const deleteApps = async (ids: string[]) => left(ids);
export const storage = async () => ({ used: 211e9, total: 256e9 }); export const openStorage = async () => false;
export const calendarText = async (): Promise<string | null> => 'Events in the calendar of this phone\nThu, 9:00 AM to 9:30 AM: Team call\nThu, 1:00 PM to 2:00 PM: Dentist, Oak Street 12';

const choose = (accept: string) => new Promise<Piece[]>((ok) => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = accept; i.onchange = () => ok(Array.from(i.files ?? []).map((x) => { const uri = URL.createObjectURL(x); blobs.set(uri, x); return { kind: x.type.startsWith('image/') ? 'photo' : 'file', name: x.name, mime: x.type, size: x.size, uri }; })); i.oncancel = () => ok([]); i.click(); }); const blobs = new Map<string, Blob>();
export const pickFiles = () => choose(''); export const pickPhotos = () => choose('image/*'); export const takePhoto = () => choose('image/*');
export async function readPiece(p: Piece) { return { name: p.name, content_base64: b64(new Uint8Array(await blobs.get(p.uri!)!.arrayBuffer())) }; }
export const clearTemporary = () => blobs.clear();
