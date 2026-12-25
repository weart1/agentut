import { client, tokens } from './core';

/** What a widget may show. Only a count goes to the lock screen, the text of the plan stays on the home screen. */
export type Glance = { waiting: number; plan: string; about: string };
export const EMPTY: Glance = { waiting: 0, plan: 'Sign in to see the plan of your day', about: 'Agentut' };
const line = (s: string) => s.replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim();
export function glanceOf(approvals: number, runs: any[]): Glance {
  const last = runs.find((r) => r.status === 'succeeded' && r.result); if (!last) return { waiting: approvals, plan: 'Results of your agents will appear here', about: 'Agentut' };
  return { waiting: approvals, plan: line(last.result).slice(0, 220), about: last.agent ?? 'Agentut' };
}
export async function glanceNow(): Promise<Glance> {
  if (!(await tokens.read())) return EMPTY; const [me, runs] = await Promise.all([client.get('/v1/me'), client.get('/v1/runs?limit=5')]);
  const last = (runs.items ?? []).find((r: any) => r.status === 'succeeded'); const full = last && (await client.get(`/v1/runs/${last.id}`)); return glanceOf(me.approvals ?? 0, full ? [{ status: full.status, result: full.output, agent: full.agent }] : []);
}

/** Which tasks deserve a live line on the lock screen: long ones that the person started. */
export type Work = { agent: string; step: string; part: number; state: 'running' | 'waiting' | 'done' | 'failed' };
export function workOf(r: any): Work { const total = Math.max(r.steps?.length ?? 0, 1); const done = (r.steps ?? []).filter((s: any) => s.status === 'done').length; const state = r.status === 'succeeded' ? 'done' as const : ['failed', 'cancelled'].includes(r.status) ? 'failed' as const : r.status === 'waiting_approval' ? 'waiting' as const : 'running' as const; return { agent: r.agent ?? 'Your agent', state, part: state === 'done' ? 1 : Math.min(0.95, done / (total + 1)), step: { running: 'Working on your task', waiting: 'Waiting for your decision', done: 'The task is ready', failed: 'The task didn’t finish' }[state] }; }
