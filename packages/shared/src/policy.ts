import { CONFIRMATION, REAUTH_KINDS, type ActionKind } from './tools.js';

/** Leaves the platform and reaches someone else. */
export const OUTBOUND: ActionKind[] = ['send_one', 'send_bulk', 'publish'];
/** Hard limits for one run, whatever the agent or the buyer asks for. */
export const RUN_CAPS: Partial<Record<ActionKind, number>> = { send_one: 20, send_bulk: 1, publish: 5, delete: 50, modify_record: 100 };

export interface ActionFacts {
  kind: ActionKind; b2b: boolean;
  /** The supplier asks for a confirmation every time. */
  always: boolean;
  /** The buyer said "don't ask again" for exactly this recipient. */
  knownRecipient: boolean;
  /** The buyer said "don't ask again" for this kind of change. */
  preapproved: boolean;
  /** The same change was already approved once for this installation. */
  approvedBefore: boolean;
  /** The run has read private data. */
  touchedPrivate: boolean;
  /** Company rule that fits this action. */
  rule?: { chain: string[]; preapprove: boolean; usedToday: number; dayLimit: number | null } | null;
}
export type Verdict = { act: 'allow' } | { act: 'forbid'; reason: string } | { act: 'ask'; chain: string[]; reauth: boolean };

/**
 * "Actions that need confirmation" as one pure function. The cloud gateway, the local emulator and the tests
 * use the same code. The model has no say here.
 */
export function decideAction(f: ActionFacts): Verdict {
  const c = CONFIRMATION[f.kind]; const mode = f.b2b ? c.b2b : c.b2c; const reauth = REAUTH_KINDS.includes(f.kind);
  if (mode === 'forbidden') return { act: 'forbid', reason: 'Agents can’t do this' };
  const ask = (chain: string[] = []): Verdict => ({ act: 'ask', chain, reauth });
  if (mode === 'never') return f.always ? ask() : { act: 'allow' };
  // Data flow: after reading private data nothing leaves for a new address without a person.
  if (OUTBOUND.includes(f.kind) && f.touchedPrivate && !f.knownRecipient && !(f.b2b && f.kind === 'publish' && f.rule?.preapprove)) return ask(f.rule?.chain ?? (mode === 'responsible' ? ['admin'] : []));
  if (f.b2b && f.rule?.preapprove && c.preapprove !== 'no' && (f.rule.dayLimit === null || f.rule.usedToday < f.rule.dayLimit) && (c.preapprove !== 'known_recipient' || f.knownRecipient)) return { act: 'allow' };
  if (f.b2b && f.rule && !f.rule.preapprove) return ask(f.rule.chain);
  if (mode === 'responsible') return ask(['admin']);
  if (f.always) return ask(f.rule?.chain ?? []);
  if (c.preapprove === 'known_recipient' && f.knownRecipient) return { act: 'allow' };
  if (c.preapprove === 'yes' && (f.preapproved || (mode === 'first_time' && f.approvedBefore) || (f.b2b && f.approvedBefore))) return { act: 'allow' };
  return ask(f.rule?.chain ?? []);
}
export const mayRemember = (kind: ActionKind): 'recipient' | 'tool' | null => {
  const p = CONFIRMATION[kind].preapprove;
  return p === 'known_recipient' ? 'recipient' : p === 'yes' ? 'tool' : null;
};
/** What a person is told before giving a right: every time, or only the first one (changing a record). */
export const asksHow = (kind: ActionKind, always = false): 'every_time' | 'first_time' | null => { const r = CONFIRMATION[kind].b2c; return always || r === 'always' ? 'every_time' : r === 'first_time' ? 'first_time' : r === 'never' ? null : 'every_time'; };
export const ASKS = { every_time: 'Asks every time', first_time: 'Asks the first time' } as const;
