'use client';
import { CHAT_LIMITS, findSecret } from '@agentut/shared';
import { api, Button, newKey, Note, TextArea, useAct } from '@agentut/ui';
import { useState } from 'react';
import { Talk } from './chat';

/** The person who made the agent, one tab away from the agent itself. */
export function Developer({ x, conversation, ready, draft, reload }: { x: any; conversation?: string; ready: boolean; draft: string; reload: () => Promise<unknown> }) {
  const [text, setText] = useState(draft); const { act, busy, error } = useAct(); const secret = findSecret(text);
  if (!ready) return <p role="status" className="p-6 text-sm text-muted">Opening</p>;
  if (conversation) return <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1"><Talk id={conversation} side="buyer" inside draft={draft} /></div>;
  return <form className="mx-auto flex w-full max-w-3xl flex-col gap-4 overflow-y-auto p-4 sm:p-6" onSubmit={(e) => { e.preventDefault(); void act('new', async () => { await api.post('/v1/conversations', { kind: 'question', agent_id: x.agent_id, text: text.trim(), client_key: newKey() }); await reload(); }, { quiet: true }); }}>
    <div><h2 className="text-block font-bold">Write to {x.supplier}</h2><p className="mt-1 text-muted">They made {x.name}. Ask how to set it up, report a mistake or order a change for your work.</p></div>
    <Note title="They don’t see your tasks">The developer reads only what you write here.</Note>
    <TextArea label="Your message" rows={5} maxLength={CHAT_LIMITS.textMax} value={text} onChange={(e) => setText(e.target.value)} help="Don’t send passwords or card numbers. The developer never needs them." />{secret && <Note tone="danger">This looks like {secret.label}. Remove it to send the message.</Note>}{error && <Note tone="danger">{error.message}</Note>}
    <Button type="submit" className="self-start" busy={busy === 'new'} disabled={!text.trim() || !!secret}>Send</Button></form>;
}
