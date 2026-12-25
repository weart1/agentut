import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AppState, Modal, View } from 'react-native';
import { accessAsk, accessNow, openSettings } from '../lib/device';
import { store } from '../lib/core';
import { accessInfo, next, type AccessId } from '../lib/phone-access';
import { Button, C, Cover, Icon, R, Row, Screen, Stack, T } from './index';

type Need = (id: AccessId, go: () => void, o?: { agent?: { name: string; icon: string; cover: string }; no?: () => void }) => void;
const Ctx = createContext<Need>(() => {}); export const useAccess = () => useContext(Ctx);
export const usedNow = (id: AccessId) => store.get<Record<string, number>>('access_used').then((v) => store.set('access_used', { ...(v?.value ?? {}), [id]: Date.now() }));
/** P-03. The app explains first and only then the system asks. The page comes only when the person tapped a feature. */
export function AccessProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useState<{ id: AccessId; go: () => void; settings: boolean; agent?: any; no?: () => void } | null>(null); const [busy, setBusy] = useState(false);
  const need = useCallback<Need>((id, go, o) => void (async () => { const a = await accessNow(id); if (a.granted) { void usedNow(id); return go(); } setOn({ id, go, settings: next(a) === 'settings' && id !== 'usage', ...o }); })(), []);
  const close = () => { on?.no?.(); setOn(null); }; const i = on && accessInfo(on.id);
  const go = async () => { if (!on) return; setBusy(true); try {
    if (on.settings || on.id === 'usage') { await openSettings(on.id); await new Promise<void>((ok) => { const s = AppState.addEventListener('change', (x) => { if (x === 'active') { s.remove(); ok(); } }); setTimeout(ok, 1500); }); if ((await accessNow(on.id)).granted) { void usedNow(on.id); on.go(); setOn(null); } return; }
    const a = await accessAsk(on.id); if (a.granted) { void usedNow(on.id); const f = on.go; setOn(null); f(); } else if (next(a) === 'settings') setOn({ ...on, settings: true }); else close();
  } finally { setBusy(false); } };
  return <Ctx.Provider value={need}>{children}<Modal visible={!!on} animationType="slide" onRequestClose={close}>{on && i && <Screen foot={<><Button wide title={on.settings || on.id === 'usage' ? 'Open Settings' : 'Continue'} busy={busy} onPress={go} /><Button wide look="quiet" title="Not now" onPress={close} /></>}>
    <View style={{ alignSelf: 'center', backgroundColor: C.accent, borderRadius: R.round, padding: 28, marginTop: 24 }}><Icon name={i.icon} size={48} color={C.brand} /></View>
    <T v="title" center>{on.settings ? `${i.title} is off for Agentut` : i.id === 'notifications' ? 'Let us tell you when it matters' : `Agentut needs access: ${i.title.toLowerCase()}`}</T>{on.agent && <Row style={{ justifyContent: 'center' }}><Cover icon={on.agent.icon} tone={on.agent.cover} size={32} /><T v="strong">{on.agent.name}</T></Row>}
    <Stack gap={16}>{([['Why', i.why, 'info'], ['What is seen', i.sees, 'eye'], ['What is not seen', i.hidden, 'lock'], ['If you say no', i.refused, 'hand']] as const).map(([t, x, icon]) => <Row key={t} style={{ alignItems: 'flex-start' }}><Icon name={icon} size={20} color={C.muted} /><View style={{ flex: 1 }}><T v="smallStrong">{t}</T><T>{x}</T></View></Row>)}</Stack>{on.settings && <T c="muted">The phone doesn’t ask twice. You can turn it on in the settings.</T>}</Screen>}</Modal></Ctx.Provider>;
}
