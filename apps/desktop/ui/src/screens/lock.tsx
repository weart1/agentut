import { Button, Note, useAct } from '@agentut/ui';
import { useEffect, useRef, useState } from 'react';
import { Mark } from '@agentut/ui';
import { host } from '../bridge';
import { ConfirmByEmail } from '../data';

/** Tells the core that a person is here, for systems that don't tell it themselves, and asks from time to time whether the window is locked already. */
export function useTouch(minutes: number, look: () => void) {
  const f = useRef(look); f.current = look;
  useEffect(() => {
    if (!minutes) return; let told = 0; const here = () => { if (Date.now() - told > 20_000) { told = Date.now(); void host('touch').catch(() => {}); } }; const kinds = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
    kinds.forEach((k) => addEventListener(k, here, { passive: true })); const t = setInterval(() => f.current(), 15_000); return () => { kinds.forEach((k) => removeEventListener(k, here)); clearInterval(t); };
  }, [minutes]);
}
/** Nothing of the account is on the screen until the person confirms. The core refuses everything else meanwhile. */
export function Locked({ small, platform }: { small?: boolean; platform: string }) {
  const { act, busy, error } = useAct(); const [mail, setMail] = useState(false); 
  const open = () => act('open', async () => { try { await host('unlock'); } catch (e: any) { if (e.code !== 'confirm_email') throw e; setMail(true); } }, { quiet: true });
  return <main className="flex h-dvh flex-col items-center justify-center gap-5 p-8 text-center">{!small && <Mark size={56} />}<div><h1 className="text-title font-bold">Agentut is locked</h1><p className="mt-1 text-muted">Nobody used this computer for a while. Your agents go on working.</p></div>
    {small ? <p className="text-sm">Open the main window to continue.</p> : mail ? <div className="w-full max-w-sm text-left"><ConfirmByEmail onDone={() => {}} /></div> : <Button autoFocus icon="lock" busy={busy === 'open'} onClick={open}>{platform === 'macos' ? 'Open with Touch ID or the password' : 'Open with Windows Hello'}</Button>}
    {error && !mail && <Note tone="danger" title={error.message} />}{!small && <Button look="text" busy={busy === 'out'} onClick={() => act('out', () => host('sign_out'), { quiet: true })}>Sign out on this computer</Button>}</main>;
}
