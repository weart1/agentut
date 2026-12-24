'use client';
import { CONNECTOR_MAP, SCOPE_MAP } from '@agentut/shared';
import { api, Button, Copy, Dialog, Icon, Input, Note, useAct } from '@agentut/ui';
import { useState } from 'react';

const LOGO: Record<string, string> = { google: 'mail', microsoft: 'mail', slack: 'chat', telegram: 'send', hubspot: 'people', shopify: 'store', github: 'code', webhook: 'plug', practice: 'layers' };
export const ServiceIcon = ({ id, size = 40 }: { id: string; size?: number }) => <span className="inline-flex shrink-0 items-center justify-center rounded-ctl bg-accent text-brand" style={{ width: size, height: size }}><Icon name={LOGO[id] ?? 'plug'} size={size / 2} /></span>;
/** B-18. Says what Agentut gets before the page of the service opens. */
export function ConnectDialog({ provider, scopes, next, replace, org, onClose, onDone }: { provider: string | null; scopes?: string[]; next?: string; replace?: string; org?: string; onClose: () => void; onDone: (c: any) => void }) {
  return <Dialog open={!!provider} onClose={onClose} title={provider ? `Connect ${CONNECTOR_MAP.get(provider)?.name}` : ''}>{provider && <Inside key={provider} {...{ provider, scopes, next, replace, org, onClose, onDone }} />}</Dialog>;
}
function Inside({ provider, scopes, next, replace, org, onClose, onDone }: { provider: string; scopes?: string[]; next?: string; replace?: string; org?: string; onClose: () => void; onDone: (c: any) => void }) {
  const c = CONNECTOR_MAP.get(provider)!; const mine = [...SCOPE_MAP.values()].filter((s) => c.services.includes(s.service)); const want = scopes?.length ? mine.filter((s) => scopes.includes(s.scope)) : mine.filter((s) => s.kind === 'read'); const [f, setF] = useState({ token: '', shop: '', url: '' }); const [secret, setSecret] = useState<{ s: string; c: any } | null>(null); const { act, busy, error } = useAct();
  const go = () => act('go', async () => { const r = await api.post('/v1/connections', { provider, scopes: want.map((s) => s.scope), next: next ?? location.pathname, ...(replace ? { replace } : {}), ...(org ? { org_id: org } : {}), ...(f.token ? { token: f.token.trim() } : {}), ...(f.shop ? { shop: f.shop.trim() } : {}), ...(f.url ? { url: f.url.trim() } : {}) }); if (r.redirect) { location.assign(r.redirect); await new Promise(() => {}); } else if (r.signing_secret) setSecret({ s: r.signing_secret, c: r.connection }); else onDone(r.connection); }, { quiet: true });
  if (secret) return <div className="flex flex-col gap-4"><p className="text-sm">Every message is signed with this secret. Save it now: we don’t show it again.</p><p className="flex items-center gap-2 break-all rounded-ctl bg-panel p-3 font-mono text-sm">{secret.s}<Copy text={secret.s} /></p><Button onClick={() => onDone(secret.c)}>I saved it</Button></div>;
  return <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void go(); }}>
    <div className="flex items-center justify-center gap-3" aria-hidden><span className="inline-flex size-12 items-center justify-center rounded-ctl gradient-hero text-block font-bold text-page">A</span><Icon name="link" className="text-muted" /><ServiceIcon id={provider} size={48} /></div>
    {want.length > 0 && <div><p className="mb-2 text-sm font-medium">Agentut will be able to</p><ul className="flex flex-col gap-1.5 text-sm">{want.map((s) => <li key={s.scope} className="flex gap-2"><Icon name={s.kind === 'read' ? 'eye' : 'edit'} size={16} className="mt-0.5 text-brand" />{s.label}</li>)}</ul></div>}
    {c.auth === 'oauth2' && <p className="flex gap-2 text-sm text-muted"><Icon name="lock" size={16} className="mt-0.5" />The official page of {c.name} opens next. You sign in there, and we never see your password.</p>}
    {c.auth === 'none' && <p className="text-sm text-muted">Made-up letters, files and clients. Nothing real is read or changed, so it is a safe way to try an agent.</p>}
    {c.auth === 'token' && <>{provider === 'shopify' && <Input label="Store address" required placeholder="name.myshopify.com" value={f.shop} onChange={(e) => setF({ ...f, shop: e.target.value })} />}<Input label={provider === 'telegram' ? 'Token of your bot' : 'Access token'} type="password" autoComplete="off" required value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} help={provider === 'telegram' ? 'BotFather gives it when you create a bot. We keep it encrypted.' : 'Create it in the settings of your store. We keep it encrypted.'} /></>}
    {c.auth === 'url' && <Input label="Webhook address" type="url" required placeholder="https://example.com/hook" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />}
    {error && <Note tone="danger">{error.message}</Note>}
    <div className="flex flex-wrap gap-3"><Button type="submit" busy={busy === 'go'}>{c.auth === 'none' ? 'Use practice data' : 'Connect'}</Button><Button look="quiet" onClick={onClose}>Cancel</Button></div>
  </form>;
}
/** What happened on the page of the service, told in plain words. */
export function ConnectResult({ q }: { q: Record<string, string | undefined> }) {
  const n = CONNECTOR_MAP.get(q.provider ?? '')?.name ?? 'The service'; const lost = (q.missing ?? '').split(',').map((s) => SCOPE_MAP.get(s)?.label).filter(Boolean);
  if (q.error) return <Note tone="warning" title={`${n} is not connected`}>{q.error === 'cancelled' ? 'The page was closed before the end. Nothing changed, you can try again.' : q.error === 'expired' ? 'It took too long. Start again.' : 'The service did not answer as expected. Try again in a minute.'}</Note>;
  if (lost.length) return <Note tone="warning" title="Some rights were not given">{`${n} is connected, but without: ${lost.join(', ')}. Connect again and tick them, or go on without.`}</Note>;
  if (q.connected) return <Note tone="success">{n} is connected</Note>; return null;
}
