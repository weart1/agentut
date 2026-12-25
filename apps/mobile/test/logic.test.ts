import { describe, expect, it } from 'vitest';
import { Client, Fail, type Tokens } from '../src/lib/client';
import { duplicatePhotos, freed, keepReason, largeVideos, leftovers, rareApps, similarContacts, type App, type Photo } from '../src/lib/care';
import { screenOf } from '../src/lib/links';
import { ACCESS, next, stateOf, unused } from '../src/lib/phone-access';
import { mayWait, needsConsent, Queue } from '../src/lib/queue';
import { personal, problem, taskOf, unfit, type Piece } from '../src/lib/share';
import { Store, type Files, type Secrets } from '../src/lib/store';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const phone = () => { const secrets = new Map<string, string>(); const files = new Map<string, string>(); const s: Secrets = { get: async (k) => secrets.get(k) ?? null, set: async (k, v) => void secrets.set(k, v), remove: async (k) => void secrets.delete(k) }; const f: Files = { read: async (n) => files.get(n) ?? null, write: async (n, v) => void files.set(n, v), remove: async (n) => void files.delete(n), list: async () => [...files.keys()] }; return { secrets, files, store: new Store(s, f, (n) => crypto.getRandomValues(new Uint8Array(n))) }; };
function client(server: (url: string, init: any) => Response | Promise<Response>, start: Tokens | null = { access: 'a1', refresh: 'r1', until: Date.now() + 600_000 }, more: object = {}) {
  let t = start; const log: { url: string; m: string; key?: string; auth?: string }[] = []; let n = 0; const ended = { v: 0 };
  const c = new Client({ base: 'https://api.test', device: { id: 'phone-1', name: 'Phone', platform: 'ios' }, tokens: { read: async () => t, write: async (x) => { t = x; } }, newKey: () => `key-${++n}`, onEnd: () => { ended.v++; }, fetch: (async (url: string, init: any) => { log.push({ url: url.replace('https://api.test', ''), m: init.method, key: init.headers['idempotency-key'], auth: init.headers.authorization }); return server(url, init); }) as any, ...more });
  return { c, log, ended, tokens: () => t };
}

describe('connection with the platform', () => {
  it('asks for new tokens once for many calls and repeats them', async () => {
    let refreshes = 0; const x = client((url, i) => { if (url.endsWith('/refresh')) { refreshes++; return reply(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 600 }); } return i.headers.authorization === 'Bearer a2' ? reply(200, { ok: true }) : reply(401, { error: { code: 'unauthorized', message: 'x' } }); });
    await Promise.all([x.c.get('/v1/me'), x.c.get('/v1/runs'), x.c.post('/v1/runs', {})]); expect(refreshes).toBe(1); expect(x.tokens()?.refresh).toBe('r2');
  });
  it('a lost connection during the change of tokens does not sign the person out, an ended session does', async () => {
    const a = client(() => { throw new TypeError('Network request failed'); }, { access: 'a1', refresh: 'r1', until: 0 }); await expect(a.c.get('/v1/me')).rejects.toMatchObject({ code: 'offline' }); expect(a.tokens()?.refresh).toBe('r1'); expect(a.ended.v).toBe(0);
    const b = client(() => reply(401, { error: { code: 'unauthorized', message: 'Your session has ended. Sign in again' } })); await expect(b.c.get('/v1/me')).rejects.toBeInstanceOf(Fail); expect(b.tokens()).toBeNull(); expect(b.ended.v).toBe(1);
  });
  it('APP-2: a refused confirmation stops a dangerous action, a given one repeats it with the same key', async () => {
    let ok = false; const server = () => (ok ? reply(200, { status: 'approved' }) : reply(403, { error: { code: 'reauth_required', message: 'Confirm it’s you to continue' } }));
    const no = client(server, undefined, { confirm: async () => false }); await expect(no.c.post('/v1/approvals/1/decision', { decision: 'approve' })).rejects.toMatchObject({ code: 'reauth_required' }); expect(no.log).toHaveLength(1);
    const yes = client(server, undefined, { confirm: async () => (ok = true) }); await yes.c.post('/v1/approvals/1/decision', { decision: 'approve' }); expect(yes.log.map((l) => l.key)).toEqual(['key-1', 'key-1']);
  });
});

describe('work without a connection', () => {
  const task = (key: string) => ({ key, kind: 'task' as const, title: 'Plan my day', about: 'Daybreak', path: '/v1/runs', body: { task: 'Plan my day' } });
  it('APP-9: a lost answer never makes a second task: the repeat has the same key', async () => {
    const p = phone(); const seen: string[] = []; const server = new Set<string>(); let lose = true;
    const q = new Queue(p.store, async (w) => { seen.push(w.key); server.add(w.key); if (lose) { lose = false; throw new Fail(0, 'offline', 'x'); } }); await q.add(task('k1')); await q.add(task('k1')); expect(await q.flush()).toBe(0); expect(await q.flush()).toBe(1); expect(seen).toEqual(['k1', 'k1']); expect(server.size).toBe(1); expect(await q.list()).toHaveLength(0);
  });
  it('tasks older than a day wait for consent, new ones go in order', async () => {
    const p = phone(); let now = 0; const sent: string[] = []; const q = new Queue(p.store, async (w) => { sent.push(w.key); }, () => now); await q.add(task('old')); now = 25 * 3600_000; await q.add(task('new')); expect(needsConsent((await q.list())[0]!, now)).toBe(true); await q.flush(); expect(sent).toEqual(['new']); await q.agree('old'); expect(sent).toEqual(['new', 'old']);
  });
  it('approvals, payments and access never wait in the queue', async () => {
    for (const x of ['/v1/approvals/1/decision', '/v1/orders', '/v1/store/apple/verify', '/v1/installations/1/grants', '/v1/me/delete']) expect(mayWait(x)).toBe(false); await expect(new Queue(phone().store, async () => {}).add({ ...task('x'), path: '/v1/orders' })).rejects.toBeInstanceOf(Fail);
  });
  it('a task that the platform refused stays with its reason and does not block others', async () => { const p = phone(); const q = new Queue(p.store, async (w) => { if (w.key === 'bad') throw new Fail(409, 'paused', 'This agent is paused'); }); await q.add(task('bad')); await q.add(task('good')); expect(await q.flush()).toBe(1); expect((await q.list())[0]).toMatchObject({ key: 'bad', error: 'This agent is paused' }); });
  it('APP-4: files on the phone can’t be read without the key, and sign-out removes both', async () => {
    const p = phone(); await p.store.set('runs', [{ output: 'The offer of Dana Reed' }]); const raw = p.files.get('runs')!; expect(raw).not.toContain('Dana'); expect(atob(raw)).not.toContain('Dana'); expect((await p.store.get<any>('runs'))!.value[0].output).toContain('Dana'); p.files.set('chat', raw); expect(await p.store.get('chat')).toBeNull(); await p.store.wipe(); expect([p.files.size, p.secrets.size]).toEqual([0, 0]); p.files.set('runs', raw); expect(await p.store.get('runs')).toBeNull();
  });
});

describe('cleaning helper', () => {
  const photo = (id: string, o: Partial<Photo> = {}): Photo => ({ id, uri: id, width: 4000, height: 3000, at: 0, size: 4_000_000, ...o });
  it('finds exact and near copies and never mixes pictures of different days', () => {
    const g = duplicatePhotos([photo('a', { digest: 'x' }), photo('b', { digest: 'x', size: 1_000_000, width: 1000, height: 750 }), photo('c', { look: 'ffff0000ffff0000', at: 1000 }), photo('d', { look: 'ffff0000ffff0001', at: 2000, favorite: true }), photo('e', { look: 'ffff0000ffff0000', at: 90 * 86_400_000 }), photo('f', { look: '00ff00ff00ff00ff', at: 1500 })]);
    expect(g.map((x) => x.items.map((i) => i.id).sort())).toEqual([['c', 'd'], ['a', 'b']]); expect(g[0]!.keep).toBe('d'); expect(g[1]!.keep).toBe('a'); expect(freed(g[1]!)).toBe(1_000_000);
  });
  it('compares thousands of photos fast', () => { const list = Array.from({ length: 20_000 }, (_, i) => photo(`p${i}`, { look: (i * 2654435761 % 2 ** 32).toString(16).padStart(8, '0').repeat(2), at: i * 60_000 })); const t = performance.now(); duplicatePhotos(list); expect(performance.now() - t).toBeLessThan(1500); });
  it('lists only large videos, largest first', () => { const v = (id: string, size: number) => ({ id, uri: id, name: id, size, seconds: 10, at: 0 }); expect(largeVideos([v('a', 5e6), v('b', 2e8), v('c', 9e8)]).map((x) => x.id)).toEqual(['c', 'b']); });
  it('joins contacts by number, email and full name, and leaves namesakes with one name apart', () => {
    const p = (id: string, name: string, phones: string[] = [], emails: string[] = []) => ({ id, name, phones, emails, fields: phones.length + emails.length }); const g = similarContacts([p('1', 'Dana Reed', ['+1 (312) 555-0142']), p('2', 'D. Reed', ['3125550142'], ['dana@x.example']), p('3', 'Reed Dana'), p('4', 'Anna'), p('5', 'Anna'), p('6', 'Sam Ortiz', ['911'])]); expect(g).toHaveLength(1); expect(g[0]!.items.map((i) => i.id)).toEqual(['2', '1', '3']);
  });
  it('marks bank, work and sign-in apps as better kept and puts them last', () => {
    const now = 100 * 86_400_000; const a = (id: string, name: string, o: Partial<App> = {}): App => ({ id, name, size: 1e8, lastUsed: 0, system: false, work: false, signIn: false, ...o }); const list = rareApps([a('com.first.bank', 'First Bank', { size: 9e8 }), a('com.game', 'Star Game'), a('com.new', 'New App', { lastUsed: now }), a('com.okta', 'Authenticator'), a('com.corp', 'Corp Chat', { work: true })], now, true);
    expect(list.map((x) => [x.name, x.reason])).toEqual([['Star Game', null], ['First Bank', 'Money app'], ['Authenticator', 'Needed to sign in'], ['Corp Chat', 'App of your company']]); expect(list[0]!.days).toBe(100); expect(rareApps([a('com.new', 'New App', { lastUsed: now })], now, false)[0]!.days).toBeNull(); expect(keepReason(a('x', 'Repayment Quest'))).toBeNull();
  });
  it('shows what was not deleted', () => expect(leftovers([{ id: '1' }, { id: '2' }], new Set(['2']))).toEqual([{ id: '2' }]));
});

describe('sharing', () => {
  const f = (name: string, size = 1000, kind: Piece['kind'] = 'file'): Piece => ({ kind, name, mime: null, size, uri: 'file:///x' }); const agent = { id: '1', name: 'A', status: 'active', format: 'builder', runs_left: 5 };
  it('does not send large or unreadable files', () => { expect(problem([f('a.pdf')])).toBeNull(); expect(problem([f('a.pdf', 11_000_000)])).toMatch(/too large/); expect(problem([f('a.zip')])).toMatch(/can’t read a.zip/); expect(problem([])).toBeTruthy(); });
  it('explains why an agent can’t take it', () => { expect(unfit(agent, [f('a.pdf')])).toBeNull(); expect(unfit({ ...agent, status: 'needs_attention', status_reason: 'access' }, [])).toMatch(/no access/); expect(unfit({ ...agent, format: 'local' }, [f('a.pdf')])).toMatch(/computer/); expect(unfit({ ...agent, runs_left: 0 }, [])).toMatch(/No runs/); expect(unfit({ ...agent, agent_status: 'suspended' }, [])).toMatch(/security/); });
  it('warns about personal data', () => { expect(personal([{ ...f('note.txt', 10, 'text'), text: 'SSN 078-05-1120, call +1 312 555 0142' }])).toEqual(['a social security number', 'a phone number']); expect(personal([f('menu.pdf')], 'Plan dinner for 8 at 19:30')).toEqual([]); expect(taskOf('', [])).toBeTruthy(); });
});

describe('access of the phone and links', () => {
  it('APP-3: a refusal closes one feature, and a firm one leads to the settings', () => { expect(next({ granted: false, canAskAgain: true })).toBe('ask'); expect(next({ granted: false, canAskAgain: false })).toBe('settings'); expect(stateOf({ granted: true, accessPrivileges: 'limited' })).toBe('limited'); expect(ACCESS.every((a) => a.refused && a.sees && a.hidden && a.why)).toBe(true); });
  it('never asks for location, calls, SMS or control of the screen', () => expect(ACCESS.map((a) => a.id).join()).toBe('notifications,calendar,photos,contacts,microphone,camera,usage'));
  it('offers to turn off what was not used for 90 days', () => { const day = 86_400_000; expect(unused('allowed', 0, 91 * day)).toBe(true); expect(unused('allowed', 0, 80 * day)).toBe(false); expect(unused('off', 0, 91 * day)).toBe(false); expect(unused('allowed', null, 91 * day)).toBe(false); });
  it('opens links of the site and of messages, and ignores foreign ones', () => { expect(screenOf('/approvals/ab-1')).toBe('/approval/ab-1'); expect(screenOf('https://agentut.example/agents/daybreak?ref=x')).toBe('/agent/daybreak'); expect(screenOf('agentut://setup/12?connected=3')).toBe('/setup/12'); expect(screenOf('/agents/my/12/setup')).toBe('/setup/12'); expect(screenOf('javascript:alert(1)')).toBeNull(); expect(screenOf('//evil.example')).toBeNull(); expect(screenOf('agentut://nothing/here/at/all')).toBeNull(); });
});
