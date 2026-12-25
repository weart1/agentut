import { api, Button, Fail, Input, useAct, useApi } from '@agentut/ui';
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import useSWR, { useSWRConfig, type SWRConfiguration } from 'swr';
import { host, offlineSince, onHost, onOffline } from './bridge';
import { inside, openSite } from './link';
import { go } from './route';

/** Something the core knows. It is asked again when the core says that it changed. */
export const useHost = <T = any,>(name: string | null, args?: object, o?: SWRConfiguration<T, Fail>) => useSWR<T, Fail>(name ? `host:${name}:${args ? JSON.stringify(args) : ''}` : null, () => host<T>(name!, args), { shouldRetryOnError: false, ...o });
export const useAppState = () => useHost('state');
export const useOffline = () => useSyncExternalStore(onOffline, offlineSince);
const TOUCHES: Record<string, string[]> = { local: ['host:local', 'host:plans', 'host:state', '/v1/runs'], undo: ['host:undo', 'host:plans', '/v1/runs'], folders: ['host:folders'], settings: ['host:state'], update: ['host:state', 'host:update'], agents: ['host:state', 'host:local', '/v1/installations'] };

type Event = { kind?: string; type?: string; [k: string]: any }; type Listener = (e: Event) => void;
const Live = createContext<{ on: (l: Listener) => () => void; live: boolean }>({ on: () => () => {}, live: false });
/** One live connection. It opens with a ticket that works once, so the window never holds a key of the session. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const set = useRef(new Set<Listener>()); const [live, setLive] = useState(false); const { mutate } = useSWRConfig();
  useEffect(() => onHost((kind, data) => {
    if (kind === 'changed') void mutate((k) => typeof k === 'string' && (TOUCHES[data.what] ?? []).some((x) => k.startsWith(x)));
    if (kind === 'open' && typeof data?.path === 'string') { const to = inside(data.path); if (to) go(to); else void openSite(data.path).catch(() => {}); }
  }), [mutate]);
  useEffect(() => {
    let stop = false; let wait = 1000; let timer: ReturnType<typeof setTimeout>; let ping: ReturnType<typeof setInterval>; let soon: ReturnType<typeof setTimeout>; let news: ReturnType<typeof setTimeout>; let sock: WebSocket | null = null;
    const again = () => { if (!stop) { timer = setTimeout(open, wait + Math.random() * 500); wait = Math.min(30_000, wait * 2); } };
    const open = async () => {
      if (stop) return;
      try {
        const t = await api.post<{ ticket: string; url: string }>('/v1/ws/ticket'); if (stop) return; const w = new WebSocket(`${t.url}?ticket=${encodeURIComponent(t.ticket)}`); sock = w;
        w.onopen = () => { wait = 1000; setLive(true); ping = setInterval(() => { if (w.readyState === 1) w.send('{"type":"ping"}'); }, 25_000); void host('wake'); void mutate((k) => typeof k === 'string' && k.startsWith('/v1/')); };
        w.onmessage = (m) => { let e: Event; try { e = JSON.parse(m.data); } catch { return; } if (e.kind === 'device_run') void host('wake'); else if (e.kind) { clearTimeout(news); news = setTimeout(() => void host('news'), 500); } if (e.kind) { clearTimeout(soon); soon = setTimeout(() => void mutate((k) => typeof k === 'string' && ['/v1/me', '/v1/approvals', '/v1/runs', '/v1/installations'].some((x) => k.startsWith(x))), 250); } set.current.forEach((l) => l(e)); };
        w.onclose = () => { clearInterval(ping); setLive(false); again(); };
      } catch { again(); }
    };
    void open(); return () => { stop = true; clearTimeout(timer); clearInterval(ping); clearTimeout(soon); sock?.close(); };
  }, [mutate]);
  const on = useCallback((l: Listener) => { set.current.add(l); return () => void set.current.delete(l); }, []);
  return <Live.Provider value={{ on, live }}>{children}</Live.Provider>;
}
export function useLive(fn: Listener) { const { on, live } = useContext(Live); const ref = useRef(fn); ref.current = fn; useEffect(() => on((e) => ref.current(e)), [on]); return live; }

/** Touch ID and Windows Hello are asked by the core. If the computer has neither, a code from the email is used. */
export function ConfirmByEmail({ onDone }: { onDone: () => void }) {
  const me = useApi('/v1/me'); const [sent, setSent] = useState<{ dev_code?: string } | null>(null); const [code, setCode] = useState(''); const { act, busy, error } = useAct();
  return <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void act('check', async () => { await host('confirm.email', { code: code.trim() }); onDone(); }, { quiet: true }); }}>
    <p className="text-sm text-muted">This action is sensitive, so we check that it’s really you.</p>
    {sent ? <><Input label="Code from the email" value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="one-time-code" error={error?.message} help={sent.dev_code ? `Development code: ${sent.dev_code}` : undefined} /><Button type="submit" busy={busy === 'check'} disabled={code.trim().length < 6}>Confirm</Button></>
      : <><Button busy={busy === 'send'} onClick={() => act('send', async () => setSent(await host('confirm.email')), { quiet: true })}>Send a code to {me.data?.email ?? 'your email'}</Button>{error && <p role="alert" className="text-sm text-danger">{error.message}</p>}</>}</form>;
}

// ---- words and numbers ----
export const size = (b: number) => (b < 1000 ? `${b} B` : b < 1e6 ? `${Math.round(b / 1000)} KB` : b < 1e9 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${(b / 1e9).toFixed(1)} GB`);
export const files = (n: number, one = 'file', many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** “Alt+Space” is stored in one form, and each system shows it in its own words. */
export const keysOf = (s: string, platform: string) => s.split('+').map((k) => (platform === 'macos' ? ({ Alt: 'Option', Ctrl: 'Control', Super: 'Command', CmdOrCtrl: 'Command' } as Record<string, string>)[k] : ({ Super: 'Windows', CmdOrCtrl: 'Ctrl' } as Record<string, string>)[k]) ?? k).join(' + ');
