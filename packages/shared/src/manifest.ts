import { z } from 'zod';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { serverMode, serverProblem, serverSchema } from './server.js';
import { SCOPE_MAP, SCOPES, type ActionKind } from './tools.js';

const host = z.string().regex(/^(?!-)(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i, 'Use a full host name such as api.example.com');

export const settingSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  type: z.enum(['text', 'long_text', 'number', 'boolean', 'select', 'time_range', 'time', 'email']).default('text'),
  label: z.string().max(80).optional(),
  help: z.string().max(200).optional(),
  options: z.array(z.string().max(80)).max(30).optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  editable: z.boolean().default(true),
  advanced: z.boolean().default(false),
  min: z.number().optional(),
  max: z.number().optional(),
}).refine((s) => s.type !== 'select' || (s.options?.length ?? 0) > 0, { message: 'A select setting needs options' });
export type SettingDef = z.infer<typeof settingSchema>;

export const permissionSchema = z.object({
  scope: z.string().refine((s) => SCOPE_MAP.has(s), { message: 'Unknown access' }),
  reason: z.string().min(5, 'Explain the reason in one sentence').max(200),
  confirm: z.enum(['always', 'default']).default('default'),
  required: z.boolean().default(true),
});

export const CUSTOMIZATION_LEVELS = ['closed', 'parameters', 'advanced', 'open_copy'] as const;
export type CustomizationLevel = (typeof CUSTOMIZATION_LEVELS)[number];
/** From the third level a buyer adds own instructions and files with knowledge (INS-3). */
export const takesInstructions = (level: string | null | undefined) => level === 'advanced' || level === 'open_copy';
export const takesFiles = (m: { customization?: string; permissions: { scope: string }[] }) => takesInstructions(m.customization) || m.permissions.some((p) => p.scope.startsWith('knowledge.'));

export const manifestSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{2,60}$/, 'Use lowercase letters, digits and hyphens'),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'Use a version such as 1.2.0'),
  format: z.enum(['builder', 'package', 'remote', 'local']),
  segment: z.array(z.enum(['b2c', 'b2b'])).min(1),
  platforms: z.array(z.enum(['web', 'ios', 'android', 'macos', 'windows'])).min(1),
  runtime: z.enum(['python', 'node']).optional(),
  entry: z.string().regex(/^[\w./-]{1,120}$/).optional(),
  instructions: z.string().max(20_000).optional(),
  /** Files of the supplier that every buyer's agent knows: price rules, a style guide, common answers. */
  knowledge: z.array(z.object({ name: z.string().trim().min(1).max(120), text: z.string().min(1).max(40_000) })).max(10).refine((k) => k.reduce((n, f) => n + f.text.length, 0) <= 80_000, { message: 'Knowledge files can hold up to 80,000 characters together' }).optional(),
  customization: z.enum(CUSTOMIZATION_LEVELS).default('parameters'),
  resale_allowed: z.boolean().default(false),
  languages: z.array(z.string().max(40)).min(1).default(['English']),
  permissions: z.array(permissionSchema).max(20).default([]),
  network: z.object({ allow: z.array(host).max(10).default([]) }).default({ allow: [] }),
  schedule: z.object({ allowed: z.boolean().default(false), min_interval: z.string().regex(/^\d+[mhd]$/).default('1h') }).default({ allowed: false, min_interval: '1h' }),
  triggers: z.array(z.enum(['mail.received', 'order.created', 'webhook.received'])).max(5).default([]),
  settings: z.array(settingSchema).max(40).default([]),
  limits: z.object({
    max_run_seconds: z.number().int().min(5).max(120).default(120),
    max_steps: z.number().int().min(1).max(50).default(50),
    max_cost_per_run_usd: z.number().positive().max(20),
  }),
  data: z.object({ retention_days: z.number().int().min(0).max(30).default(30), stores: z.array(z.string().max(120)).default([]), shared_with: z.array(z.string().max(120)).default([]) }).default({ retention_days: 30, stores: [], shared_with: [] }),
  models: z.array(z.string().max(80)).max(5).default([]),
  remote: serverSchema.optional(),
  purpose: z.object({
    hiring: z.boolean().default(false), credit: z.boolean().default(false), education_scoring: z.boolean().default(false),
    essential_services: z.boolean().default(false), health: z.boolean().default(false), children: z.boolean().default(false),
  }).default({ hiring: false, credit: false, education_scoring: false, essential_services: false, health: false, children: false }),
}).superRefine((m, ctx) => {
  if (m.format === 'remote') {
    const why = m.remote ? serverProblem(m.remote) : 'Connect your server first'; if (why) ctx.addIssue({ code: 'custom', path: ['remote'], message: why });
    if (m.remote && serverMode(m.remote) === 'direct' && m.permissions.length) ctx.addIssue({ code: 'custom', path: ['permissions'], message: 'A server that answers by itself gets only the task. For access to mail and other services give its functions to an agent here, or use the SDK' });
    if (m.remote && serverMode(m.remote) === 'tools' && !m.instructions) ctx.addIssue({ code: 'custom', path: ['instructions'], message: 'Write instructions: when to use which function of your server' });
  }
  if (m.format === 'package' && (!m.runtime || !m.entry)) ctx.addIssue({ code: 'custom', path: ['entry'], message: 'A code package needs runtime and entry' });
  if (m.format === 'local') {
    if (!m.entry?.endsWith('.wasm')) ctx.addIssue({ code: 'custom', path: ['entry'], message: 'An agent for a computer is a WebAssembly module: write entry: agent.wasm' });
    if (m.platforms.some((p) => p !== 'macos' && p !== 'windows')) ctx.addIssue({ code: 'custom', path: ['platforms'], message: 'An agent for a computer works on macos and windows only' });
    if (!m.permissions.some((p) => p.scope === 'device.folder_read')) ctx.addIssue({ code: 'custom', path: ['permissions'], message: 'An agent for a computer needs device.folder_read' });
  } else m.permissions.forEach((p, i) => { if (p.scope.startsWith('device.folder_')) ctx.addIssue({ code: 'custom', path: ['permissions', i], message: 'Only an agent for a computer can work in folders' }); });
  if (m.triggers.includes('mail.received') && !m.permissions.some((p) => p.scope === 'mail.read')) ctx.addIssue({ code: 'custom', path: ['triggers'], message: 'mail.received needs the access mail.read' });
  if (m.triggers.includes('order.created') && !m.permissions.some((p) => p.scope === 'shop.read')) ctx.addIssue({ code: 'custom', path: ['triggers'], message: 'order.created needs the access shop.read' });
  if (m.format === 'local' && m.triggers.length) ctx.addIssue({ code: 'custom', path: ['triggers'], message: 'An agent for a computer starts only by hand or on a schedule' });
  if (m.format === 'builder' && !m.instructions) ctx.addIssue({ code: 'custom', path: ['instructions'], message: 'Write instructions for the agent' });
  const seen = new Set<string>();
  m.permissions.forEach((p, i) => { if (seen.has(p.scope)) ctx.addIssue({ code: 'custom', path: ['permissions', i], message: 'Access is listed twice' }); seen.add(p.scope); });
  const keys = new Set<string>();
  m.settings.forEach((s, i) => { if (keys.has(s.key)) ctx.addIssue({ code: 'custom', path: ['settings', i], message: 'Setting is listed twice' }); keys.add(s.key); });
});
export type Manifest = z.infer<typeof manifestSchema>;

export function parseManifest(input: string | unknown): { ok: true; manifest: Manifest } | { ok: false; errors: { path: string; message: string }[] } {
  let raw: unknown = input;
  if (typeof input === 'string') {
    try { raw = parseYaml(input, { maxAliasCount: 0 }); } catch (e) { return { ok: false, errors: [{ path: 'agent.yaml', message: `This is not valid YAML: ${(e as Error).message.split('\n')[0]}` }] }; }
  }
  const r = manifestSchema.safeParse(raw);
  if (r.success) return { ok: true, manifest: r.data };
  return { ok: false, errors: r.error.issues.map((i) => ({ path: i.path.join('.') || 'agent.yaml', message: i.message })) };
}
export const manifestToYaml = (m: unknown) => stringifyYaml(m);

export type RiskLevel = 'low' | 'medium' | 'high';
const HIGH: ActionKind[] = ['modify_record', 'delete', 'send_one', 'send_bulk', 'publish', 'payment', 'permissions'];

/** Risk table from tab 1: text only is low, reading is medium, anything that writes, sends or leaves the platform is high. */
export function riskLevel(m: Pick<Manifest, 'permissions' | 'format' | 'network'>, sensitiveCategory = false): RiskLevel {
  const kinds = m.permissions.map((p) => SCOPE_MAP.get(p.scope)!.kind);
  if (sensitiveCategory || m.format === 'remote' || m.format === 'local' || kinds.some((k) => HIGH.includes(k))) return 'high';
  if (kinds.length > 0 || m.network.allow.length > 0) return 'medium';
  return 'low';
}
export const REVIEW_DAYS: Record<RiskLevel, number> = { low: 1, medium: 3, high: 7 };

/** AI Act: such agents are closed for sale in the EU until a person decides (EU-6). */
export function isAiActHighRisk(m: Pick<Manifest, 'purpose'>): boolean {
  const p = m.purpose;
  return p.hiring || p.credit || p.education_scoring || p.essential_services;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The "What it can access" block: three lines that are always visible before purchase. */
export function accessSummary(m: Pick<Manifest, 'permissions' | 'network'>): { reads: string; asksFirst: string; never: string } {
  const mine = m.permissions.map((p) => SCOPE_MAP.get(p.scope)!);
  const reads = mine.filter((s) => s.kind === 'read' || s.kind === 'draft').map((s) => s.phrase);
  const asks = mine.filter((s) => !['read', 'draft'].includes(s.kind)).map((s) => s.phrase);
  const services = new Set(mine.map((s) => s.service));
  const have = new Set(mine.map((s) => s.scope));
  const never = SCOPES.filter((s) => services.has(s.service) && !have.has(s.scope) && !['read', 'draft'].includes(s.kind)).map((s) => s.neverPhrase);
  never.push('makes payments');
  return {
    reads: reads.length ? cap(reads.join(', ')) : 'Only what you type in the chat',
    asksFirst: asks.length ? cap(asks.join(', ')) : 'Nothing, it only answers in the chat',
    never: cap(never.slice(0, 2).join(', ')),
  };
}

/** New rights in an update need new consent (INS-5). */
export function newScopes(prev: Pick<Manifest, 'permissions' | 'network'> | null, next: Pick<Manifest, 'permissions' | 'network'>): string[] {
  const before = new Set(prev?.permissions.map((p) => p.scope) ?? []);
  const hosts = new Set(prev?.network.allow ?? []);
  return [...next.permissions.filter((p) => !before.has(p.scope)).map((p) => p.scope), ...next.network.allow.filter((h) => !hosts.has(h)).map((h) => `network:${h}`)];
}

export function parseInterval(v: string): number {
  const m = /^(\d+)([mhd])$/.exec(v);
  if (!m) throw new Error('Bad interval');
  return Number(m[1]) * { m: 60, h: 3600, d: 86400 }[m[2] as 'm' | 'h' | 'd'];
}

/** Validates buyer settings against the manifest. Fields closed by the supplier can never be changed. */
export function validateSettings(m: Pick<Manifest, 'settings' | 'customization'>, input: Record<string, unknown>): { ok: true; values: Record<string, unknown> } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const defs = new Map(m.settings.map((s) => [s.key, s]));
  for (const [k, v] of Object.entries(input)) {
    const d = defs.get(k);
    if (!d) { errors[k] = 'This setting does not exist'; continue; }
    if (!d.editable || m.customization === 'closed') { errors[k] = 'Set by supplier'; continue; }
    if (v === null || v === undefined || v === '') continue;
    switch (d.type) {
      case 'number': {
        const n = Number(v);
        if (!Number.isFinite(n)) errors[k] = 'Enter a number';
        else if (d.min !== undefined && n < d.min) errors[k] = `Enter ${d.min} or more`;
        else if (d.max !== undefined && n > d.max) errors[k] = `Enter ${d.max} or less`;
        else values[k] = n;
        break;
      }
      case 'boolean': values[k] = v === true || v === 'true'; break;
      case 'select': if (!d.options!.includes(String(v))) errors[k] = 'Choose one of the options'; else values[k] = v; break;
      case 'time_range': if (!/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) errors[k] = 'Use a range such as 09:00-17:00'; else values[k] = v; break;
      case 'time': if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) errors[k] = 'Use a time such as 09:00'; else values[k] = v; break;
      case 'email': if (!z.string().email().safeParse(v).success) errors[k] = 'Enter a valid email'; else values[k] = v; break;
      default: { const s = String(v); const max = d.type === 'long_text' ? 4000 : 300; if (s.length > max) errors[k] = `Keep it under ${max} characters`; else values[k] = s; }
    }
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values };
}

export function settingDefaults(m: Pick<Manifest, 'settings'>): Record<string, unknown> {
  return Object.fromEntries(m.settings.filter((s) => s.default !== undefined).map((s) => [s.key, s.default]));
}
