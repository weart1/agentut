/** Schedules live in the buyer's time zone. Clock changes never skip or double a run. */
export type Frequency = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly';
export interface ScheduleRule { frequency: Frequency; at_time: string; weekday?: number | null; monthday?: number | null; every_hours?: number | null; timezone: string }

const formats = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string) => { let f = formats.get(tz); if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); formats.set(tz, f); } return f; };
export const validTimezone = (tz: string): boolean => { try { fmt(tz); return true; } catch { return false; } };
export interface Local { y: number; m: number; d: number; h: number; min: number }
export function toLocal(at: Date, tz: string): Local {
  const p = Object.fromEntries(fmt(tz).formatToParts(at).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}
const wall = (l: Local) => Date.UTC(l.y, l.m - 1, l.d, l.h, l.min);
/** Local wall time to an instant. A time skipped in spring moves forward by the gap; a repeated time in autumn uses the first one. */
export function fromLocal(l: Local, tz: string): Date {
  const want = wall(l);
  const offset = (at: number) => wall(toLocal(new Date(at), tz)) - at;
  const before = want - offset(want - 86400_000); const after = want - offset(want + 86400_000);
  const fits = [before, after].filter((x) => wall(toLocal(new Date(x), tz)) === want).sort((a, b) => a - b);
  return new Date(fits.length ? fits[0] : Math.max(before, after));
}
export function nextRun(r: ScheduleRule, after: Date): Date {
  if (r.frequency === 'hourly') {
    const step = Math.max(1, r.every_hours ?? 1) * 3600_000; const min = Number(r.at_time.split(':')[1] ?? 0);
    const base = new Date(after); base.setUTCMinutes(min, 0, 0);
    let t = base.getTime(); const slot = Math.max(1, r.every_hours ?? 1);
    while (t <= after.getTime() || (step > 3600_000 && Math.floor(t / 3600_000) % slot !== 0)) t += 3600_000;
    return new Date(t);
  }
  const [h, min] = r.at_time.split(':').map(Number); const start = toLocal(after, r.timezone);
  for (let i = 0; i < 400; i++) {
    const day = new Date(Date.UTC(start.y, start.m - 1, start.d + i)); const wd = day.getUTCDay();
    if (r.frequency === 'weekdays' && (wd === 0 || wd === 6)) continue;
    if (r.frequency === 'weekly' && wd !== (r.weekday ?? 1)) continue;
    if (r.frequency === 'monthly') { const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate(); if (day.getUTCDate() !== Math.min(r.monthday ?? 1, last)) continue; }
    const at = fromLocal({ y: day.getUTCFullYear(), m: day.getUTCMonth() + 1, d: day.getUTCDate(), h, min }, r.timezone);
    if (at > after) return at;
  }
  throw new Error('No next run');
}
export function runsBetween(r: ScheduleRule, from: Date, to: Date, max = 1000): Date[] {
  const out: Date[] = []; let t = from;
  while (out.length < max) { t = nextRun(r, t); if (t >= to) break; out.push(t); }
  return out;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** An agent also starts by an event (RUN-1). The access says what the agent has to read for it. */
export const START_EVENTS = {
  'mail.received': { label: 'When a new letter comes', scope: 'mail.read', needs: 'This agent does not read email' },
  'order.created': { label: 'When a new order comes to the store', scope: 'shop.read', needs: 'This agent does not read orders' },
  'webhook.received': { label: 'When another service sends a signal', scope: null, needs: '' },
} as const;
export type StartEvent = keyof typeof START_EVENTS;
export function describeSchedule(r: ScheduleRule | { frequency: 'event'; event: StartEvent }): string {
  if (r.frequency === 'event') return START_EVENTS[(r as { event: StartEvent }).event].label;
  return describeTime(r as ScheduleRule);
}
function describeTime(r: ScheduleRule): string {
  const [h, m] = r.at_time.split(':').map(Number); const at = `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  switch (r.frequency) {
    case 'hourly': return (r.every_hours ?? 1) === 1 ? 'Every hour' : `Every ${r.every_hours} hours`;
    case 'daily': return `Every day at ${at}`;
    case 'weekdays': return `Every weekday at ${at}`;
    case 'weekly': return `Every ${DAYS[r.weekday ?? 1]} at ${at}`;
    case 'monthly': return `On day ${r.monthday ?? 1} of every month at ${at}`;
  }
}
