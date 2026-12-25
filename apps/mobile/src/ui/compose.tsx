import { asksOffPlatformPayment, findSecret } from '@agentut/shared/phone';
import { useCallback, useState } from 'react';
import { TextInput, View } from 'react-native';
import { useNet } from '../lib/app';
import { pickFiles, pickPhotos, readPiece, takePhoto } from '../lib/device';
import { bytes } from '../lib/care';
import { MAX_TOTAL, personal, problem, type Piece } from '../lib/share';
import { useAccess } from './access';
import { Button, C, IconButton, Line, Lines, Note, R, Row, Sheet, T, TYPE, useAct } from './index';
import { Voice } from './voice';

export const PieceList = ({ list, remove }: { list: Piece[]; remove?: (i: number) => void }) => <View style={{ gap: 6 }}>{list.map((p, i) => <Row key={`${p.name}${i}`} gap={8} style={{ backgroundColor: C.panel, borderRadius: R.ctl, paddingHorizontal: 12, minHeight: 44 }}><T v="small" numberOfLines={1} style={{ flex: 1 }}>{p.kind === 'text' || p.kind === 'link' ? p.text : p.name}</T>{p.size > 0 && <T v="caption" c="muted">{bytes(p.size)}</T>}{remove && <IconButton icon="close" label={`Remove ${p.name}`} onPress={() => remove(i)} />}</Row>)}</View>;
/** The field for a task: text, voice, a photo of a document, files. */
export function Compose({ label, off, send, busy, secrets }: { label: string; off?: string | null; send: (text: string, files: { name: string; content_base64: string }[]) => Promise<boolean>; busy?: boolean; secrets?: boolean }) {
  const [text, setText] = useState(''); const [list, setList] = useState<Piece[]>([]); const [open, setOpen] = useState(false); const net = useNet(); const { act, busy: mine } = useAct(); const need = useAccess(); const bad = list.length ? problem(list) : null; const found = list.length ? personal(list, text) : []; const secret = secrets ? findSecret(text) : null; const pay = secrets && asksOffPlatformPayment(text);
  const add = (f: () => Promise<Piece[]>) => { setOpen(false); void act('add', async () => { const x = await f(); setList((l) => [...l, ...x].slice(0, 5)); }); };
  const heard = useCallback((t: string) => setText((x) => (x ? `${x.trimEnd()} ${t}` : t)), []);
  const go = () => act('go', async () => { const files = await Promise.all(list.filter((p) => p.uri).map(readPiece)); if (files.reduce((n, f) => n + f.content_base64.length * 0.75, 0) > MAX_TOTAL) throw new Error('This is too large. You can send up to 10 MB at once'); if (await send(text.trim(), files)) { setText(''); setList([]); } });
  if (off) return <T v="small" c="muted" center>{off}</T>;
  return <View style={{ gap: 8 }}>{bad && <T v="small" c="danger" accessibilityLiveRegion="polite">{bad}</T>}{found.length > 0 && <T v="small" c="warning">This looks like it has {found.join(' and ')}. Send only what the agent needs.</T>}{secret && <T v="small" c="danger">This looks like {secret.label}. Do not send it in messages.</T>}{pay && <T v="small" c="warning">Pay only inside Agentut. We can’t protect a payment made elsewhere.</T>}
    <PieceList list={list} remove={(i) => setList(list.filter((_, n) => n !== i))} />
    <Row gap={4} style={{ borderWidth: 1, borderColor: C.control, borderRadius: R.card, paddingHorizontal: 4, alignItems: 'flex-end' }}><IconButton icon="attach" label="Add a file or a photo" disabled={!net.online && !list.length} onPress={() => setOpen(true)} /><TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={C.muted} multiline numberOfLines={1} value={text} onChangeText={setText} maxLength={20_000} style={[TYPE.body, { flex: 1, color: C.ink, maxHeight: 140, paddingVertical: 10, minHeight: 44, outlineStyle: 'none', outlineWidth: 0 } as any]} /><Voice heard={heard} /><IconButton icon="send" label="Send" color={C.brand} disabled={(!text.trim() && !list.length) || !!bad || !!secret || !!busy || !!mine} onPress={go} /></Row>
    <Sheet open={open} title="Add to the task" close={() => setOpen(false)}><Lines><Line icon="image" title="Choose photos" about="The app sees only the photos you choose" onPress={() => add(pickPhotos)} /><Line icon="camera" title="Take a picture of a document" onPress={() => { setOpen(false); need('camera', () => add(takePhoto)); }} /><Line icon="folder" title="Choose a file" about="Text, tables, documents and PDF, up to 10 MB" onPress={() => add(pickFiles)} last /></Lines></Sheet></View>;
}
export const Problem = ({ error, more }: { error: any; more?: () => void }) => (error ? <Note tone={error.code === 'no_runs' || error.code === 'no_runs_left' ? 'warningBg' : 'danger'} title={error.code === 'no_runs' || error.code === 'no_runs_left' ? 'You’ve used all runs for this month' : error.message} action={more && (error.code === 'no_runs' || error.code === 'no_runs_left') ? <Button small look="quiet" title="Pay for this run from the balance" onPress={more} /> : undefined}>{error.code === 'no_runs' || error.code === 'no_runs_left' ? 'New runs arrive on your renewal date.' : undefined}</Note> : null);
