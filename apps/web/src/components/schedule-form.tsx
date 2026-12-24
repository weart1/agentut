'use client';
import { describeSchedule } from '@agentut/shared';
import { api, Button, Input, Note, Select, TextArea, useAct } from '@agentut/ui';
import { useState } from 'react';
import { useMe } from '@/lib/me';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function ScheduleForm({ installation, task = '', edit, onDone }: { installation: { id: string; name: string }; task?: string; edit?: any; onDone: () => void }) {
  const { me } = useMe(); const [f, setF] = useState<any>(edit ? { task: edit.task, frequency: edit.frequency, at_time: edit.at_time ?? '08:00', weekday: edit.weekday ?? 1, monthday: edit.monthday ?? 1, every_hours: edit.every_hours ?? 4, timezone: edit.timezone, condition: edit.condition } : { task, frequency: 'weekdays', at_time: '08:00', weekday: 1, monthday: 1, every_hours: 4, timezone: me?.timezone ?? 'America/New_York', condition: 'always' }); const { act, busy, error } = useAct(); const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: ['weekday', 'monthday', 'every_hours'].includes(k) ? Number(e.target.value) : e.target.value });
  const body = { task: f.task.trim(), frequency: f.frequency, timezone: f.timezone, condition: f.condition, ...(f.frequency === 'hourly' ? { every_hours: f.every_hours } : { at_time: f.at_time }), ...(f.frequency === 'weekly' ? { weekday: f.weekday } : {}), ...(f.frequency === 'monthly' ? { monthday: f.monthday } : {}) };
  return <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void act('save', async () => { if (edit) await api.put(`/v1/installations/${installation.id}/schedules/${edit.id}`, body); else await api.post(`/v1/installations/${installation.id}/schedules`, body); onDone(); }, { done: 'Schedule saved', quiet: true, reload: ['/v1/schedules', '/v1/installations'] }); }}>
    <TextArea label="Task" required rows={2} value={f.task} onChange={set('task')} error={error?.fields.task} />
    <div className="grid gap-4 sm:grid-cols-2"><Select label="How often" value={f.frequency} onChange={set('frequency')} options={[['weekdays', 'Every weekday'], ['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['hourly', 'Every few hours']].map(([value, label]) => ({ value, label }))} />
      {f.frequency === 'hourly' ? <Select label="Repeat" value={String(f.every_hours)} onChange={set('every_hours')} options={[1, 2, 3, 4, 6, 8, 12].map((n) => ({ value: String(n), label: n === 1 ? 'Every hour' : `Every ${n} hours` }))} /> : <Input label="Time" type="time" required value={f.at_time} onChange={set('at_time')} />}
      {f.frequency === 'weekly' && <Select label="Day" value={String(f.weekday)} onChange={set('weekday')} options={DAYS.map((label, i) => ({ value: String(i), label }))} />}{f.frequency === 'monthly' && <Select label="Day of the month" value={String(f.monthday)} onChange={set('monthday')} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} />}
      <Select label="Condition" value={f.condition} onChange={set('condition')} options={[{ value: 'always', label: 'Always' }, { value: 'new_mail', label: 'Only if there are new letters' }, { value: 'new_orders', label: 'Only if there are new orders' }]} /><Input label="Time zone" value={f.timezone} onChange={set('timezone')} error={error?.fields.timezone} /></div>
    <p className="rounded-ctl bg-panel p-3 text-sm">{describeSchedule({ at_time: f.at_time, ...body } as any)}, {f.timezone.replace(/_/g, ' ')}</p>{error && !Object.keys(error.fields).length && <Note tone="danger">{error.message}</Note>}
    <div className="flex gap-3"><Button type="submit" busy={busy === 'save'}>Save schedule</Button><Button look="quiet" onClick={onDone}>Cancel</Button></div></form>;
}
