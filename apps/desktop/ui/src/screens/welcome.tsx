import { Button, Copy, Fail, Icon, Note, Switch, useAct } from '@agentut/ui';
import { useEffect, useState } from 'react';
import { Mark } from '@agentut/ui';
import { host } from '../bridge';
import { useAppState } from '../data';
import { Shortcut } from './settings';

/** D-01. The app checks its own signature before this screen: a wrong one never gets here. */
export function Welcome({ why }: { why: string }) {
  const s = useAppState(); const x = s.data!; const [ask, setAsk] = useState<{ code: string; url: string; opened: boolean } | null>(null); const [stop, setStop] = useState<string | null>(null); const [login, setLogin] = useState<boolean>(x.settings.open_at_login); const { act, busy, error, setError } = useAct();
  const start = () => { setStop(null); setError(null); void act('start', async () => setAsk(await host('sign_in.start')), { quiet: true }); };
  useEffect(() => {
    if (!ask || x.signed_in) return; let on = true; let t: ReturnType<typeof setTimeout>;
    const look = async () => { try { const r = await host('sign_in.check'); if (!on) return; if (!r.pending) { setAsk(null); await s.mutate(); return; } } catch (e) { if (!on) return; const f = e as Fail; if (f.status !== 0) { setAsk(null); setStop(f.message); return; } } t = setTimeout(look, 2000); };
    t = setTimeout(look, 1500); return () => { on = false; clearTimeout(t); };
  }, [ask, x.signed_in]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = (k: string) => x.locked.includes(k);
  return <main className="flex h-dvh items-start justify-center overflow-y-auto bg-page p-8 [@media(min-height:48rem)]:items-center"><div className="flex w-full max-w-md flex-col gap-6">
    <div className="flex items-center gap-4"><Mark size={56} /><div><h1 className="text-title font-medium tracking-tight">Agentut</h1><p className="text-sm text-muted">Version {x.version}. {x.publisher}</p></div></div>
    {(stop ?? why ?? '') !== '' && <Note tone="warning">{stop ?? why}</Note>}{error && <Note tone="danger">{error.message}</Note>}
    {x.signed_in ? <p className="flex items-center gap-2 font-medium text-success"><Icon name="ok" size={22} />You’re signed in</p>
      : !ask ? <div className="flex flex-col gap-2"><Button size="xl" icon="external" busy={busy === 'start'} onClick={start}>Sign in with browser</Button><p className="text-sm text-muted">Your browser opens Agentut: Google, GitHub, a passkey or your email. The password never comes to this app.</p></div>
      : <div className="flex flex-col gap-3 rounded-card border p-5" role="status"><p className="font-medium">{ask.opened ? 'Finish the sign-in in your browser' : 'The browser didn’t open'}</p><p className="text-sm text-muted">{ask.opened ? 'Check that the browser shows the same code:' : <>Open <b className="text-ink">{new URL(ask.url).host}/device</b> on any device and type this code:</>}</p><p className="flex items-center gap-3"><b className="num text-price tracking-widest" aria-label={`Code ${ask.code.split('').join(' ')}`}>{ask.code}</b><Copy text={ask.code} label="Copy code" /></p><div className="flex gap-3"><Button size="md" look="quiet" onClick={() => host('sign_in.open', { url: ask.url }).then((r) => setAsk({ ...ask, opened: r.opened }))}>Open the browser again</Button><Button size="md" look="text" onClick={() => setAsk(null)}>Cancel</Button></div></div>}
    <div className="flex flex-col gap-4 border-t pt-5"><Switch on={login} disabled={locked('open_at_login')} onChange={setLogin} label="Open at login" />{locked('open_at_login') && <Managed />}<Shortcut /></div>
    <Button size="xl" look={x.signed_in ? 'main' : 'quiet'} disabled={!x.signed_in} busy={busy === 'go'} onClick={() => act('go', async () => { await host('settings.set', { welcomed: true, ...(locked('open_at_login') ? {} : { open_at_login: login }) }); await s.mutate(); })}>Continue</Button>
  </div></main>;
}
export const Managed = () => <p className="flex items-center gap-1.5 text-xs text-muted"><Icon name="lock" size={14} />Managed by your company</p>;
