import { deflateSync } from 'node:zlib';
import { hasForbiddenPromise, SCOPE_MAP } from '@agentut/shared';
import { expect, it } from 'vitest';
import { Vault } from '../src/core/vault.js';
import { covers, studio, studioInput } from '../src/demo/house.js';
import { STUDIO } from '../src/demo/studio.js';
import { Connectors } from '../src/modules/connectors.js';
import { extractText } from '../src/modules/extract.js';
import { useKit } from './kit.js';

const k = useKit();
/** A PDF as word processors make it: letters are numbers of a font of its own, and only its table says what they mean. */
function realPdf(text: string): Buffer {
  const codes = [...new Set(text)]; const hex = (c: string) => (codes.indexOf(c) + 1).toString(16).padStart(4, '0'); const page = deflateSync(Buffer.from(`BT /F1 12 Tf 40 700 Td <${[...text].map(hex).join('')}> Tj ET`)); const map = Buffer.from(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange ${codes.length} beginbfchar ${codes.map((c) => `<${hex(c)}> <${c.charCodeAt(0).toString(16).padStart(4, '0')}>`).join(' ')} endbfchar endcmap end end`);
  const objects: Buffer[] = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', page, '<< /Type /Font /Subtype /Type0 /BaseFont /Some /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>', '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Some /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 600 >>', map].map((x) => (typeof x === 'string' ? Buffer.from(x) : Buffer.concat([Buffer.from(`<< /Length ${x.length}${x === page ? ' /Filter /FlateDecode' : ''} >>\nstream\n`), x, Buffer.from('\nendstream')])));
  let out = Buffer.from('%PDF-1.7\n'); const at: number[] = []; objects.forEach((o, n) => { at.push(out.length); out = Buffer.concat([out, Buffer.from(`${n + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]); }); const x = out.length;
  return Buffer.concat([out, Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`)]);
}

it('reads PDF files with fonts of their own, and says nothing for a damaged one', async () => {
  expect((await extractText('bill.pdf', realPdf('Total due: $84.20 by March 3'))).text).toBe('Total due: $84.20 by March 3'); expect((await extractText('bad.pdf', Buffer.from('%PDF-1.7 nothing here'))).text).toBe('');
});

it('opens files in letters and drives of Google and Microsoft as text, and says when there is nothing to read', async () => {
  const c = k.get(Connectors); const was = c.transport; const p = await k.person(); const pdf = realPdf('Invoice 55, $120.00'); const json = (b: unknown) => ({ status: 200, headers: {}, body: Buffer.isBuffer(b) ? b : Buffer.from(JSON.stringify(b)) }) as any; const seen: string[] = [];
  const add = async (provider: string) => k.db.s.insert('connections', { user_id: p.id, provider, account: 'me@test.example', scopes: ['mail.read', 'files.read'], status: 'active', secret_id: await k.get(Vault).put(p.id, 'connection', JSON.stringify({ access_token: 't', expires_at: k.clock.ms() + 3_600_000 })) }); const ask = async (x: any, tool: string, a: any) => (await c.call(x, tool, a, { pause: 1 })).result;
  try {
    c.transport = async (url) => { seen.push(url);
      if (url.includes('/attachments/')) return json(url.includes('graph') ? { contentBytes: pdf.toString('base64') } : { data: pdf.toString('base64url') }); if (url.includes('/attachments?')) return json({ value: [{ id: 'a', name: 'bill.pdf', contentType: 'application/pdf' }, { id: 'b', name: 'logo.png', isInline: true }] });
      if (url.includes('/messages/m1')) return json({ id: 'm1', payload: { headers: [], mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/plain', body: { data: Buffer.from('See the file').toString('base64url') } }, { filename: 'bill.pdf', mimeType: 'application/pdf', body: { attachmentId: 'x' } }] } }); if (url.includes('/messages?') && url.includes('gmail')) return json({ messages: [{ id: 'm1' }] }); if (url.includes('/messages?')) return json({ value: [{ id: 'm1', subject: 'Bill', hasAttachments: true, body: { content: 'See the file' } }] });
      if (url.includes('fields=id,name,mimeType')) return json(url.includes('/s1?') ? { id: 's1', name: 'Sales', mimeType: 'application/vnd.google-apps.spreadsheet' } : url.includes('/i1?') ? { id: 'i1', name: 'scan.png', mimeType: 'image/png' } : { id: 'f1', name: 'Contract', mimeType: 'application/pdf' }); if (url.includes('$select=id,name')) return json({ id: 'f1', name: 'Contract.pdf', '@microsoft.graph.downloadUrl': 'https://files.example/x' }); if (url.includes('/export')) return json(Buffer.from('shop,sum\nA,10'));
      return json(url.includes('/i1') ? Buffer.from([0x89, 0x50]) : pdf); };
    for (const provider of ['google', 'microsoft']) {
      const x = await add(provider); expect((await ask(x, 'mail.search', { query: '', limit: 5 })).messages[0]).toMatchObject({ text: 'See the file', attachments: ['bill.pdf'] }); expect((await ask(x, 'mail.read_attachment', { message_id: 'm1', name: 'bill.pdf' })).text).toBe('Invoice 55, $120.00'); expect((await ask(x, 'files.read', { file_id: 'f1' })).text).toBe('Invoice 55, $120.00');
      await expect(c.call(x, 'mail.read_attachment', { message_id: 'm1', name: 'other.pdf' }, { pause: 1 })).rejects.toThrow(/no attachment/);
      if (provider === 'google') { expect((await ask(x, 'files.read', { file_id: 's1' })).text).toContain('A,10'); expect(seen.some((u) => u.includes('text/csv'))).toBe(true); expect(await ask(x, 'files.read', { file_id: 'i1' })).toMatchObject({ text: '', note: expect.stringContaining('photo') }); }
    }
  } finally { c.transport = was; }
});

it('has twenty agents with honest pages: every right is explained and nothing is promised', () => {
  expect(STUDIO.filter((d) => d.business)).toHaveLength(10); expect(new Set(STUDIO.map((d) => d.name)).size).toBe(20);
  for (const d of STUDIO) { const x = studioInput(d, true); const scopes = x.manifest.permissions.map((p) => p.scope); expect(hasForbiddenPromise(`${x.name} ${x.tagline} ${x.description} ${x.limitations.join(' ')}`), d.name).toBeFalsy(); expect(x.tagline.length, d.name).toBeLessThanOrEqual(80); for (const s of scopes) { expect(SCOPE_MAP.has(s), `${d.name} ${s}`).toBe(true); expect(d.why[s]?.length, `${d.name} ${s}`).toBeGreaterThan(5); } expect(Object.keys(d.why).sort(), d.name).toEqual([...scopes].sort()); expect(scopes.some((s) => /send|delete|publish|payment/.test(s)), d.name).toBe(false); }
});

it('every agent is ordered, connected and finishes both tasks from its page; on an open platform it changes nothing before the check', async () => {
  for (const checked of [false, true]) {
    const s = await k.supplier(); const made = await studio((k as any).app, s.supplier.id, { checked }); expect(made.size).toBe(20); expect((await studio((k as any).app, s.supplier.id, { checked })).size).toBe(0);
    const rows = await k.db.s.q('select a.id, a.name, a.risk, a.draft, v.version, v.manifest from agents a join agent_versions v on v.id = a.live_version_id where a.supplier_id = $1', [s.supplier.id]);
    for (const a of rows) { const d = STUDIO.find((x) => x.name === a.name)!; if (checked) { expect(a.risk, a.name).not.toBe('high'); expect(a.draft.version).toBe(d.changes ? '1.1.0' : '1.0.0'); expect(a.draft.manifest.permissions.length - a.manifest.permissions.length).toBe(d.changes?.length ?? 0); } else expect(a.manifest.permissions.length).toBe(d.reads.length + (d.changes?.length ?? 0)); }
    const p = await k.person(); for (const a of rows) { const plan = await k.db.s.one('select id from plans where agent_id = $1', [a.id]); const { order } = await k.buy(p, plan!.id); const id = order.installation.id; await k.ready(p, id); if (!checked) for (const [ask] of STUDIO.find((x) => x.name === a.name)!.ask) { const r = await k.run(p, id, ask); expect(['succeeded', 'waiting_approval'], `${a.name}: ${ask} ${JSON.stringify(r).slice(0, 300)}`).toContain(r.status); } }
  }
});

it('an update brings new pictures to agents that are there already and keeps the ones a person chose', async () => {
  const s = { supplier: { id: (await k.db.s.one("select supplier_id from agents where name = 'Job Match' limit 1"))!.supplier_id } }; const app = (k as any).app; const url = async (name: string) => (await k.db.s.one('select cover_url from agents where supplier_id = $1 and name = $2', [s.supplier.id, name]))!.cover_url; const key = `studio_covers:${s.supplier.id}`;
  const first = await url('Job Match'); expect(first).toMatch(/^\/api\/v1\/media\//); expect(await covers(app, s.supplier.id)).toBe(0);
  await k.db.s.q("update settings set value = jsonb_set(jsonb_set(value, '{Job Match,print}', '\"old\"'), '{Rent Checker,print}', '\"old\"') where key = $1", [key]); await k.db.s.q("update agents set cover_url = '/api/v1/media/own' where supplier_id = $1 and name = 'Rent Checker'", [s.supplier.id]);
  expect(await covers(app, s.supplier.id)).toBe(1); expect(await url('Job Match')).not.toBe(first); expect(await url('Rent Checker')).toBe('/api/v1/media/own');
  await k.db.s.q('delete from settings where key = $1', [key]); await k.db.s.q("update agents set cover_url = '/api/v1/media/earlier' where supplier_id = $1", [s.supplier.id]); expect(await covers(app, s.supplier.id)).toBe(20);
});
