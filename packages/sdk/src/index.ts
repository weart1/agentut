import { createInterface } from 'node:readline';
import { Context, refusalText, type AgentFunction } from './context.js';

export * from './context.js';

/** Starts the agent. Call it once, in the entry file: `agent(async (ctx) => { ... })`. The returned text is the answer. */
export function agent(fn: AgentFunction): void {
  const out = process.stdout; const write = (m: unknown) => out.write(`${JSON.stringify(m)}\n`);
  // Anything printed with console.log would break the protocol, so it goes to the error stream.
  console.log = console.info = console.debug = (...a: unknown[]) => console.error(...a);
  const waiting = new Map<number, (a: any) => void>(); let next = 0; let started = false;
  const call = (method: string, params: unknown) => new Promise<any>((ok) => { const id = ++next; waiting.set(id, ok); write({ id, method, params }); });
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', (l) => {
    if (!l.trim()) return; const m = JSON.parse(l);
    if (m.method === 'start' && !started) { started = true; const ctx = new Context(m.params, call, (method, params) => write({ method, params })); void run(fn, ctx).then((output) => end({ method: 'finish', output }), (e) => { const no = refusalText(e); if (no) return end({ method: 'finish', output: no }); console.error(e instanceof Error ? e.stack : String(e)); end({ method: 'fail', message: e instanceof Error ? e.message : String(e) }); }); return; }
    if (m.id !== undefined) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
  });
  const end = (m: unknown) => out.write(`${JSON.stringify(m)}\n`, () => process.exit(0));
}
async function run(fn: AgentFunction, ctx: Context) { return fn(ctx); }
