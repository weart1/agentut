import { z } from 'zod';
import { type ModelTool, type ToolDef, toolToWire } from '@agentut/shared';
import { fingerprint } from '../core/crypto.js';
import type { McpTool } from './connectors.js';

/** One tool of a server as it is kept for one agent. `wire` is the name that models accept. */
export interface KeptTool { wire: string; name: string; title: string; description: string; input_schema: any; read: boolean; on: boolean; ask: boolean }
export const clean = (s: string, n: number) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, n);

/** Keeps the choices of the buyer when the list of a server is read again. What is new or has changed is off until the buyer looks at it. */
export function keep(slug: string, found: McpTool[], old: KeptTool[] | null): KeptTool[] {
  const used = new Set<string>();
  return found.map((t) => {
    let base = `mcp.${slug}_${clean(t.name, 36) || 'tool'}`; for (let n = 2; used.has(base); n++) base = `mcp.${slug}_${clean(t.name, 33)}_${n}`; used.add(base);
    const was = old?.find((x) => x.name === t.name); const same = was && was.description === t.description && was.read === t.read && fingerprint(was.input_schema) === fingerprint(t.input_schema);
    return { wire: base, name: t.name, title: t.title, description: t.description, input_schema: t.input_schema, read: t.read, on: same ? was.on : !old, ask: same ? was.ask : !t.read };
  });
}
export const asModelTools = (list: { tools: KeptTool[]; server: string }[]): ModelTool[] => list.flatMap((x) => x.tools.filter((t) => t.on).map((t) => ({ name: toolToWire(t.wire), description: `${t.title} (${x.server}). ${t.description}`.slice(0, 1200), input_schema: t.input_schema })));
export const toolView = (t: KeptTool) => ({ name: t.name, title: t.title, description: t.description, read: t.read, on: t.on, ask: t.ask });

/** A tool of a server goes through the same checks as our own tools. What it says about itself is a hint: only the buyer can let it work without a question. */
export const asToolDef = (t: KeptTool, server: string): ToolDef => ({ name: t.wire, scope: 'mcp.use', kind: t.read ? 'read' : 'modify_record', description: t.description, params: z.record(z.string().max(200), z.unknown()) as never, recipient: () => server, summary: () => `${t.read ? 'Look with' : 'Use'} "${t.title}" in ${server}`, reversible: false, privateData: true });
