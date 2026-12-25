'use client';
import { startAuthentication } from '@simplewebauthn/browser';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import useSWR, { SWRConfig, useSWRConfig, type SWRConfiguration } from 'swr';
import useSWRInfinite from 'swr/infinite';
import { Button, Input } from './base';
import { Dialog, useToast } from './overlay';

/** An error of the platform: a sentence for the person, a code for the program and a number for support. */
export class Fail extends Error {
  constructor(public status: number, public code: string, message: string, public details: any = {}, public requestId?: string) { super(message); }
  get fields(): Record<string, string> { return this.details?.fields ?? {}; }
}
export type Audience = 'app' | 'staff';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Opts = { key?: string; headers?: Record<string, string> };
const settings = { aud: 'app' as Audience, supplier: null as string | null };
export const setSupplier = (id: string | null) => { settings.supplier = id; };
/** The desktop app sends requests through its own core, so keys of the session never reach the window. */
export type Transport = (method: string, path: string, body: unknown, o: { key?: string }) => Promise<Response>;
let transport: Transport | null = null; export const setTransport = (t: Transport | null) => { transport = t; };
export const newKey = () => crypto.randomUUID();

export function deviceId() { const k = 'agt_device'; let v = localStorage.getItem(k); if (!v) { v = crypto.randomUUID(); localStorage.setItem(k, v); } return v; }
export const deviceInfo = () => ({ id: deviceId(), name: `${/Edg/.test(navigator.userAgent) ? 'Edge' : /Firefox/.test(navigator.userAgent) ? 'Firefox' : /Chrome/.test(navigator.userAgent) ? 'Chrome' : /Safari/.test(navigator.userAgent) ? 'Safari' : 'Browser'} on ${/Mac/.test(navigator.userAgent) ? 'Mac' : /Win/.test(navigator.userAgent) ? 'Windows' : /Android/.test(navigator.userAgent) ? 'Android' : /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone or iPad' : 'Linux'}`, platform: 'web' as const });

let refreshing: Promise<boolean> | null = null;
/** Tabs share one refresh token that works once, so only one of them asks for a new pair. */
function refresh() {
  if (transport) return Promise.resolve(false);
  return (refreshing ??= (async () => {
    const ask = async () => { const last = Number(localStorage.getItem('agt_refreshed') ?? 0); if (Date.now() - last < 5000) return true; const r = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agentut-csrf': '1' }, body: JSON.stringify({ device_id: deviceId(), audience: settings.aud }) }); if (r.ok) localStorage.setItem('agt_refreshed', String(Date.now())); return r.ok; };
    try { return navigator.locks ? await navigator.locks.request(`agt-refresh-${settings.aud}`, ask) : await ask(); } catch { return false; }
  })().finally(() => { setTimeout(() => { refreshing = null; }, 0); }));
}
async function raw(method: Method, path: string, body?: unknown, o: Opts = {}): Promise<Response> {
  if (transport) return transport(method, path, body, o);
  try {
    return await fetch(`/api${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { 'x-agentut-csrf': '1' } : {}), ...(settings.supplier && path.startsWith('/v1/supplier') ? { 'x-supplier-id': settings.supplier } : {}), ...(o.key ? { 'idempotency-key': o.key } : {}), ...o.headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new Fail(0, 'offline', 'We couldn’t reach Agentut. Check your connection. Nothing was changed'); }
}
async function read(r: Response) {
  const text = await r.text(); let j: any = null; try { j = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (r.ok) return j ?? text; const e = j?.error;
  throw new Fail(r.status, e?.code ?? 'server', e?.message ?? 'Something went wrong on our side. Nothing was charged. Try again in a minute', e?.details, e?.request_id);
}
let askPerson: (() => Promise<boolean>) | null = null;
export async function call<T = any>(method: Method, path: string, body?: unknown, o: Opts = {}): Promise<T> {
  let r = await raw(method, path, body, o);
  if (r.status === 401 && !path.startsWith('/v1/auth/') && (await refresh())) r = await raw(method, path, body, o);
  try { return await read(r); } catch (e) {
    if (e instanceof Fail && (e.code === 'reauth_required' || e.code === 'confirm_email') && askPerson && (await askPerson())) return read(await raw(method, path, body, o));
    throw e;
  }
}
export const api = {
  get: <T = any,>(p: string) => call<T>('GET', p), post: <T = any,>(p: string, b: unknown = {}, o?: Opts) => call<T>('POST', p, b, { key: newKey(), ...o }), put: <T = any,>(p: string, b: unknown) => call<T>('PUT', p, b), patch: <T = any,>(p: string, b: unknown) => call<T>('PATCH', p, b, { key: newKey() }), del: <T = any,>(p: string, b?: unknown) => call<T>('DELETE', p, b, { key: newKey() }),
  /** Saves a file that the platform makes: a receipt, a report or a copy of data. */
  async file(p: string, name: string) { let r = await raw('GET', p); if (r.status === 401 && (await refresh())) r = await raw('GET', p); if (!r.ok) return read(r); const u = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10_000); },
};
export const toBase64 = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(f); });
export const query = (o: Record<string, unknown>) => { const s = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '' && v !== false && !(Array.isArray(v) && !v.length)) s.set(k, Array.isArray(v) ? v.join(',') : String(v)); const t = s.toString(); return t ? `?${t}` : ''; };

/** Reads data and keeps it fresh. `null` waits. */
export const useApi = <T = any,>(path: string | null, o?: SWRConfiguration<T, Fail>) => useSWR<T, Fail>(path, (p: string) => call<T>('GET', p), o);
/** Lists that come in pages. */
export function useList<T = any>(path: string | null, o?: { first?: any; refresh?: number }) {
  const r = useSWRInfinite<any, Fail>((i, prev) => (!path ? null : i === 0 ? path : prev?.next_cursor ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(prev.next_cursor)}` : null), (p: string) => call('GET', p), { fallbackData: o?.first ? [o.first] : undefined, refreshInterval: o?.refresh, revalidateFirstPage: true, revalidateOnMount: !o?.first });
  const pages = r.data ?? []; const last = pages.at(-1);
  return { items: pages.flatMap((p) => p.items ?? []) as T[], head: pages[0], data: r.data, error: r.error, loading: !r.data && !r.error && !!path, more: last?.next_cursor ? () => void r.setSize((n) => n + 1) : null, loadingMore: r.isValidating && r.size > pages.length, mutate: r.mutate };
}
/** Runs a change: shows that it is in progress, a message at the end, and the error of the platform in plain words. */
export function useAct() {
  const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<Fail | null>(null); const toast = useToast(); const { mutate } = useSWRConfig(); const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const act = useCallback(async <T,>(id: string, fn: () => Promise<T>, o: { done?: string; quiet?: boolean; reload?: string | string[] } = {}): Promise<T | undefined> => {
    setBusy(id); setError(null);
    try { const r = await fn(); if (o.done) toast({ text: o.done }); const list = o.reload ? [o.reload].flat() : []; if (list.length) await mutate((k) => typeof k === 'string' && list.some((x) => k.includes(x))); /* the old data stays on the screen until the new one comes */ return r; }
    catch (e) { const f = e instanceof Fail ? e : new Fail(0, 'app', (e as Error).message || 'Something went wrong'); if (alive.current) setError(f); if (!o.quiet) toast({ text: f.message, tone: 'error', about: f.requestId ? `Request ${f.requestId.slice(0, 8)}` : undefined }); return undefined; }
    finally { if (alive.current) setBusy(null); }
  }, [toast, mutate]);
  return { act, busy, error, setError };
}

const Me = createContext<{ aud: Audience }>({ aud: 'app' }); export const useAudience = () => useContext(Me).aud;
/** Holds the settings of requests and the window “Confirm it’s you”. */
export function ApiProvider({ audience = 'app', confirm: Confirm = Reauth, children }: { audience?: Audience; confirm?: (p: { onDone: () => void }) => ReactNode; children: ReactNode }) {
  settings.aud = audience; const [ask, setAsk] = useState<{ done: (ok: boolean) => void } | null>(null);
  useEffect(() => { askPerson = () => new Promise((done) => setAsk({ done })); return () => { askPerson = null; }; }, []);
  const end = (ok: boolean) => { ask?.done(ok); setAsk(null); };
  return <Me.Provider value={{ aud: audience }}><SWRConfig value={{ revalidateOnFocus: true, shouldRetryOnError: (e: any) => e?.status === 0 || e?.status >= 500, errorRetryCount: 3, dedupingInterval: 1500 }}>{children}<Dialog open={!!ask} onClose={() => end(false)} title="Confirm it’s you">{ask && <Confirm onDone={() => end(true)} />}</Dialog></SWRConfig></Me.Provider>;
}
function Reauth({ onDone }: { onDone: () => void }) {
  const staff = useAudience() === 'staff'; const me = useApi(staff ? '/v1/staff/me' : '/v1/me'); const [code, setCode] = useState(''); const [sent, setSent] = useState<{ dev_code?: string } | null>(null); const { act, busy, error } = useAct(); const totp = me.data?.totp_enabled; const keys = me.data?.passkeys > 0;
  const key = () => act('key', async () => { const o = await api.post('/v1/auth/reauth/start', { method: 'passkey' }); const response = await startAuthentication({ optionsJSON: o.options }); await api.post('/v1/auth/reauth', { method: 'passkey', id: o.id, response }); onDone(); }, { quiet: true });
  const send = () => act('send', async () => setSent(await api.post('/v1/auth/reauth/start', { method: 'email' })), { quiet: true });
  const check = () => act('check', async () => { await api.post('/v1/auth/reauth', { method: totp ? 'totp' : 'email', code: code.trim() }); onDone(); }, { quiet: true });
  if (!me.data) return <p className="text-sm text-muted">One moment</p>;
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void check(); }}>
      <p className="text-sm text-muted">This action is sensitive, so we check that it’s really you. The confirmation lasts 10 minutes.</p>
      {keys && <Button icon="key" onClick={key} busy={busy === 'key'}>Use a passkey</Button>}
      {!totp && !keys && !sent && <Button onClick={send} busy={busy === 'send'}>Send a code to {me.data.email}</Button>}
      {(totp || sent) && <><Input label={totp ? 'Code from your authenticator app' : 'Code from the email'} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" autoFocus error={error?.message} help={sent?.dev_code ? `Development code: ${sent.dev_code}` : totp ? 'A recovery code also works' : undefined} /><Button type="submit" busy={busy === 'check'} disabled={code.trim().length < 6}>Confirm</Button></>}
      {error && !totp && !sent && <p role="alert" className="text-sm text-danger">{error.message}</p>}
    </form>
  );
}
