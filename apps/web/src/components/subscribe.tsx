'use client';
import { api, Button, Input, useAct } from '@agentut/ui';
import { useState } from 'react';

export function SubscribeStatus() { const [email, setEmail] = useState(''); const [ok, setOk] = useState(false); const { act, busy, error } = useAct(); return ok ? <p role="status" className="text-sm">Open the link in the email that we sent to {email}.</p> : <form className="flex max-w-lg flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void act('s', async () => { await api.post('/v1/status/subscribe', { email }); setOk(true); }, { quiet: true }); }}><Input wrap="flex-1" label="Get messages about outages" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={error?.message} /><Button type="submit" look="soft" busy={busy === 's'}>Subscribe to updates</Button></form>; }
