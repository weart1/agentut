import { Fail, setTransport, type Transport } from '@agentut/ui';

/** The core of the app is outside the window. In the app it answers through Tauri, in tests through a local server. */
const tauri = '__TAURI_INTERNALS__' in window;
const failed = (e: any) => new Fail(e?.status ?? 0, e?.code ?? 'app', e?.message ?? 'Something went wrong in the app. Nothing was changed', e?.details, e?.request_id);
async function ask(path: string, body: unknown) { const r = await fetch(`/host/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agentut-preview': '1' }, body: JSON.stringify(body) }); return r.json(); }

export async function host<T = any>(name: string, args: object = {}): Promise<T> {
  if (tauri) { const { invoke } = await import('@tauri-apps/api/core'); try { return await invoke<T>('host', { name, args }); } catch (e) { throw failed(e); } }
  let r: any; try { r = await ask('call', { name, args }); } catch { throw failed({ code: 'offline', message: 'The app doesn’t answer' }); } if (r.fail) throw failed(r.fail); return r.ok;
}

type Listener = (kind: string, data: any) => void;
const listeners = new Set<Listener>();
export function onHost(l: Listener) { listeners.add(l); return () => void listeners.delete(l); }
const tell = (kind: string, data: any) => listeners.forEach((l) => l(kind, data));
async function listen() {
  if (tauri) { const { listen: on } = await import('@tauri-apps/api/event'); await on<{ kind: string; data: any }>('host', (e) => tell(e.payload.kind, e.payload.data)); return; }
  let from = (await ask('events', { from: 0 }).catch(() => ({ next: 0 }))).next ?? 0;
  for (;;) { try { const r = await ask('events', { from }); from = r.next; for (const e of r.items) tell(e.kind, e.data); } catch { await new Promise((ok) => setTimeout(ok, 1000)); } }
}

/** The time of saved data while there is no network, or `null`. */
let saved: number | null = null; const watchers = new Set<() => void>();
export const offlineSince = () => saved; export const onOffline = (f: () => void) => { watchers.add(f); return () => void watchers.delete(f); };
const setSaved = (v: number | null) => { if ((v === null) !== (saved === null)) { saved = v; watchers.forEach((f) => f()); } };
/** Called once at the start. The shared parts import links of the app, so this can’t run while files are loading. */
export function connect() { void listen(); setTransport(request); }
const request: Transport = async (method, path, body, o) => {
  try { const r = await host('api', { method, path, body, key: o.key }); setSaved(r.saved_at ?? null); return new Response(JSON.stringify(r.body ?? null), { status: 200 }); } catch (e) {
    const f = e as Fail; if (f.status === 0 && f.code === 'offline') { setSaved(saved ?? Date.now()); throw f; }
    if (f.status) setSaved(null); return new Response(JSON.stringify({ error: { code: f.code, message: f.message, details: f.details, request_id: f.requestId } }), { status: f.status >= 400 ? f.status : 409 });
  }
};
