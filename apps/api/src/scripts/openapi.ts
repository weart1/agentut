/** Writes the public description of the API. It is made from the same rules that check every request, so it can’t drift. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import '../app.module.js';
import { ROUTES } from '../core/api.js';

const TAGS: [RegExp, string][] = [[/^\/v1\/auth/, 'Sign in'], [/^\/v1\/(me|consents)/, 'Account'], [/^\/v1\/orgs/, 'Companies'], [/^\/v1\/supplier/, 'Suppliers'], [/^\/scim/, 'SCIM'], [/^\/v1\/(agents|categories|connectors|storefront|compare|bundles|suppliers|demand|events)/, 'Catalog'], [/^\/v1\/(orders|checkout|payments|subscriptions|credits|invoices|store)/, 'Purchases'], [/^\/v1\/(installations|connections)/, 'My agents'], [/^\/v1\/(runs|approvals|schedules|activity|device)/, 'Tasks and approvals'], [/^\/v1\/(conversations|messages|offers|milestones|projects|ws)/, 'Chat'], [/^\/v1\/(cases|reports)/, 'Support'], [/^\/v1\/webhooks/, 'Webhooks']];
const json = (s?: z.ZodType) => (s ? z.toJSONSchema(s, { unrepresentable: 'any', io: 'input', target: 'draft-2020-12' }) : undefined) as any;
const clean = (s: any) => { const { $schema, ...rest } = s ?? {}; void $schema; return rest; };
const who = (a: string) => (a === 'public' ? 'No sign-in is needed' : a === 'user' ? 'Any signed-in person' : a.startsWith('org:') ? `Company role with the right “${a.slice(4)}”` : a.startsWith('supplier:') ? `Supplier role with the right “${a.slice(9)}”. Send x-supplier-id` : a);

export function describe() {
  const paths: Record<string, any> = {};
  for (const r of [...ROUTES].filter((x) => !x.hidden && !x.access.startsWith('staff') && x.access !== 'webhook').sort((a, b) => a.path.localeCompare(b.path) || a.m.localeCompare(b.m))) {
    const path = r.path.replace(/:(\w+)/g, '{$1}'); const names = [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1]); const ps = clean(json(r.params)); const qs = clean(json(r.query));
    const parameters = [...names.map((name) => ({ name, in: 'path', required: true, schema: ps.properties?.[name] ?? { type: 'string', ...(/id$/i.test(name) ? { format: 'uuid' } : {}) } })), ...Object.entries(qs.properties ?? {}).map(([name, schema]) => ({ name, in: 'query', required: !!qs.required?.includes(name), schema })),
      ...(r.idempotent ? [{ $ref: '#/components/parameters/IdempotencyKey' }] : []), ...(r.access.startsWith('supplier:') ? [{ $ref: '#/components/parameters/Supplier' }] : [])];
    (paths[path] ??= {})[r.m.toLowerCase()] = {
      operationId: `${r.m.toLowerCase()}${r.path.replace(/^\/v1/, '').replace(/[:/_-]+(\w)/g, (_m, c: string) => c.toUpperCase())}`, tags: [TAGS.find(([re]) => re.test(r.path))?.[1] ?? 'General'], summary: r.summary, description: [who(r.access), r.reauth ? 'Needs a fresh confirmation of the person' : '', r.idempotent ? 'Repeating a call with the same Idempotency-Key returns the first answer' : ''].filter(Boolean).join('. '),
      security: r.access === 'public' ? [{}, { bearer: [] }] : [{ bearer: [] }], ...(parameters.length ? { parameters } : {}), ...(r.body ? { requestBody: { required: true, content: { 'application/json': { schema: clean(json(r.body)) } } } } : {}),
      responses: { [r.status ?? 200]: { description: 'Success' }, default: { $ref: '#/components/responses/Error' } },
    };
  }
  return {
    openapi: '3.1.0', info: { title: 'Agentut API', version: '1.0.0', description: 'Amounts are whole US cents. Lists return `items` and `next_cursor`. Every error has a code, a text and a request number. An old version of the API works for at least 12 months after the next one appears.' },
    servers: [{ url: 'https://api.agentut.example' }], tags: [...new Set([...TAGS.map((t) => t[1]), 'General'])].map((name) => ({ name })), paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'An access token of a person (10 minutes) or a key of a supplier' } },
      parameters: { IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', minLength: 8, maxLength: 100 }, description: 'Any unique text. Keep it when you repeat a call after a lost connection' }, Supplier: { name: 'x-supplier-id', in: 'header', required: false, schema: { type: 'string', format: 'uuid' }, description: 'Which supplier you act for. Not needed with a key' } },
      responses: { Error: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
      schemas: { Error: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message', 'request_id'], properties: { code: { type: 'string' }, message: { type: 'string' }, request_id: { type: 'string' }, details: {} } } } } },
    },
  };
}
if (process.argv[1]?.endsWith('openapi.js')) {
  const out = resolve(process.argv[2] ?? '../../docs/api/openapi.json'); mkdirSync(dirname(out), { recursive: true }); const d = describe(); writeFileSync(out, `${JSON.stringify(d, null, 1)}\n`);
  console.log(`${Object.values(d.paths).reduce((n, p) => n + Object.keys(p).length, 0)} methods -> ${out}`);
}
