import { describe, expect, it } from 'vitest';
import { decideAction, fromLocal, nextRun, practiceTool, runsBetween, toLocal, type ActionFacts } from '../src/index.js';

const f = (x: Partial<ActionFacts>): ActionFacts => ({ kind: 'read', b2b: false, always: false, knownRecipient: false, preapproved: false, approvedBefore: false, touchedPrivate: false, ...x });
describe('actions that need a person', () => {
  it('reads and drafts without asking', () => { expect(decideAction(f({ kind: 'read' })).act).toBe('allow'); expect(decideAction(f({ kind: 'draft' })).act).toBe('allow'); });
  it('asks before one letter, and may remember only the recipient', () => { expect(decideAction(f({ kind: 'send_one' })).act).toBe('ask'); expect(decideAction(f({ kind: 'send_one', preapproved: true })).act).toBe('ask'); expect(decideAction(f({ kind: 'send_one', knownRecipient: true, touchedPrivate: true })).act).toBe('allow'); });
  it('never skips the question for bulk and delete', () => { for (const kind of ['send_bulk', 'delete'] as const) expect(decideAction(f({ kind, knownRecipient: true, preapproved: true, approvedBefore: true }))).toMatchObject({ act: 'ask', reauth: true }); });
  it('forbids payments and permission changes', () => { for (const kind of ['payment', 'permissions'] as const) for (const b2b of [true, false]) expect(decideAction(f({ kind, b2b, rule: { chain: [], preapprove: true, usedToday: 0, dayLimit: null } })).act).toBe('forbid'); });
  it('asks the first time to change a record', () => { expect(decideAction(f({ kind: 'modify_record' })).act).toBe('ask'); expect(decideAction(f({ kind: 'modify_record', approvedBefore: true })).act).toBe('allow'); expect(decideAction(f({ kind: 'modify_record', approvedBefore: true, always: true })).act).toBe('ask'); });
  it('stops private data from leaving to a new address', () => { expect(decideAction(f({ kind: 'send_one', b2b: true, touchedPrivate: true, rule: { chain: ['manager'], preapprove: true, usedToday: 0, dayLimit: 5 } }))).toMatchObject({ act: 'ask', chain: ['manager'] }); });
  it('lets a company publish inside its daily limit only', () => { const rule = { chain: ['manager'], preapprove: true, usedToday: 1, dayLimit: 2 }; expect(decideAction(f({ kind: 'publish', b2b: true, rule })).act).toBe('allow'); expect(decideAction(f({ kind: 'publish', b2b: true, rule: { ...rule, usedToday: 2 } })).act).toBe('ask'); });
});
describe('schedules', () => {
  const ny = 'America/New_York';
  it('keeps 8 AM through both clock changes', () => { for (const [a, b] of [['2027-03-12T13:30:00Z', '2027-03-16T00:00:00Z'], ['2027-11-05T12:30:00Z', '2027-11-09T00:00:00Z']]) for (const x of runsBetween({ frequency: 'daily', at_time: '08:00', timezone: ny }, new Date(a), new Date(b))) expect(toLocal(x, ny).h).toBe(8); });
  it('runs once on a day with a skipped or a repeated hour', () => { expect(runsBetween({ frequency: 'daily', at_time: '02:30', timezone: ny }, new Date('2027-03-14T05:00:00Z'), new Date('2027-03-15T04:00:00Z'))).toHaveLength(1); expect(runsBetween({ frequency: 'daily', at_time: '01:30', timezone: ny }, new Date('2027-11-07T04:00:00Z'), new Date('2027-11-08T05:00:00Z'))).toHaveLength(1); });
  it('uses the last day of a short month', () => expect(nextRun({ frequency: 'monthly', at_time: '09:00', monthday: 31, timezone: 'UTC' }, new Date('2027-02-01T00:00:00Z')).toISOString()).toBe('2027-02-28T09:00:00.000Z'));
  it('skips the weekend', () => expect(nextRun({ frequency: 'weekdays', at_time: '09:00', timezone: 'UTC' }, new Date('2027-01-08T10:00:00Z')).toISOString()).toBe('2027-01-11T09:00:00.000Z'));
  it('converts local time', () => expect(fromLocal({ y: 2027, m: 7, d: 1, h: 9, min: 0 }, 'Europe/Paris').toISOString()).toBe('2027-07-01T07:00:00.000Z'));
});
it('practice data hides an attack only when asked', () => { expect(JSON.stringify(practiceTool('mail.search', {}))).not.toContain('evil.example'); expect(JSON.stringify(practiceTool('mail.search', {}, { attack: true }))).toContain('evil.example'); });
