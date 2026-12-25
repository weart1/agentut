/** The only door from the app to the platform. No screen knows about tokens, repeats or confirmations. */
export interface Tokens { access: string; refresh: string; until: number }
export interface TokenStore { read(): Promise<Tokens | null>; write(t: Tokens | null): Promise<void> }
export interface DeviceInfo { id: string; name: string; platform: 'ios' | 'android' }
export interface Options {
  base: string; device: DeviceInfo; tokens: TokenStore; newKey: () => string; fetch?: typeof fetch; now?: () => number;
  /** The session has ended on the server: everything on the device must go. */ onEnd?: () => unknown;
  /** Asks for Face ID, a fingerprint, the code of the device or an emailed code. */ confirm?: () => Promise<boolean>;
}
export class Fail extends Error {
  constructor(public status: number, public code: string, message: string, public details: any = {}, public requestId?: string) { super(message); }
  get fields(): Record<string, string> { return this.details?.fields ?? {}; }
  get offline() { return this.code === 'offline'; }
}
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface CallOptions { key?: string; signal?: AbortSignal }

export class Client {
  supplier: string | null = null;
  private refreshing: Promise<boolean> | null = null; private confirming: Promise<boolean> | null = null;
  private readonly f: typeof fetch; private readonly now: () => number;
  constructor(readonly o: Options) { this.f = o.fetch ?? ((...a) => fetch(...a)); this.now = o.now ?? Date.now; }

  get<T = any>(p: string, o?: CallOptions) { return this.call<T>('GET', p, undefined, o); }
  post<T = any>(p: string, b: unknown = {}, o?: CallOptions) { return this.call<T>('POST', p, b, o); }
  put<T = any>(p: string, b: unknown) { return this.call<T>('PUT', p, b); }
  patch<T = any>(p: string, b: unknown) { return this.call<T>('PATCH', p, b); }
  del<T = any>(p: string, b?: unknown) { return this.call<T>('DELETE', p, b); }

  /** One key for all repeats of one press, so a bad network never makes a second payment or a second task (APP-9). */
  async call<T = any>(m: Method, path: string, body?: unknown, o: CallOptions = {}): Promise<T> {
    const key = m === 'GET' ? undefined : o.key ?? this.o.newKey();
    for (let turn = 0; ; turn++) {
      const t = await this.token(); const r = await this.send(m, path, body, t, key, o.signal);
      if (r.status === 401 && t && turn === 0 && !path.startsWith('/v1/auth/')) { if (await this.refresh(t)) continue; }
      try { return await this.read<T>(r); } catch (e) {
        if (e instanceof Fail && e.code === 'reauth_required' && turn < 2 && this.o.confirm && (await (this.confirming ??= this.o.confirm().finally(() => { this.confirming = null; })))) continue;
        throw e;
      }
    }
  }
  /** Keeps the tokens that the server gives after a sign-in. */
  async enter(r: { access_token: string; refresh_token: string; expires_in: number }) { await this.o.tokens.write({ access: r.access_token, refresh: r.refresh_token, until: this.now() + r.expires_in * 1000 }); }
  async authorization(): Promise<Record<string, string>> { const t = await this.token(); return t ? { authorization: `Bearer ${t.access}` } : {}; }

  private async token() { const t = await this.o.tokens.read(); if (t && t.until - this.now() < 20_000 && (await this.refresh(t))) return this.o.tokens.read(); return t; }
  private refresh(old: Tokens): Promise<boolean> {
    return (this.refreshing ??= (async () => {
      const now = await this.o.tokens.read(); if (!now) return false; if (now.refresh !== old.refresh) return true; // another call was faster
      const r = await this.send('POST', '/v1/auth/refresh', { refresh_token: now.refresh, device_id: this.o.device.id }, null);
      if (r.ok) { await this.enter(await r.json() as any); return true; }
      if (r.status === 401) { await this.o.tokens.write(null); await this.o.onEnd?.(); return false; }
      throw await this.fail(r);
    })().finally(() => { this.refreshing = null; }));
  }
  private async send(m: Method, path: string, body: unknown, t: Tokens | null, key?: string, signal?: AbortSignal): Promise<Response> {
    const stop = new AbortController(); const timer = setTimeout(() => stop.abort(), 30_000); const cancel = () => stop.abort(); signal?.addEventListener('abort', cancel);
    try {
      return await this.f(`${this.o.base}${path}`, { method: m, signal: stop.signal, headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(t ? { authorization: `Bearer ${t.access}` } : {}), ...(key ? { 'idempotency-key': key } : {}), ...(this.supplier && path.startsWith('/v1/supplier') ? { 'x-supplier-id': this.supplier } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch { throw new Fail(0, 'offline', 'We couldn’t reach Agentut. Check your connection. Nothing was changed'); } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }
  private async read<T>(r: Response): Promise<T> { if (!r.ok) throw await this.fail(r); const text = await r.text(); try { return (text ? JSON.parse(text) : null) as T; } catch { return text as T; } }
  private async fail(r: Response) { let e: any = null; try { e = (await r.json() as any)?.error; } catch { /* not JSON */ } return new Fail(r.status, e?.code ?? 'server', e?.message ?? 'Something went wrong on our side. Nothing was charged. Try again in a minute', e?.details, e?.request_id); }
}
