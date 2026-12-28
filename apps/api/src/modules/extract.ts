import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { inflateRawSync, inflateSync } from 'node:zlib';

const MAX_TEXT = 2_000_000;
/** Plain text of a knowledge file. Nothing from the file is executed and archives have a size limit. */
export async function extractText(name: string, data: Buffer): Promise<{ text: string; mime: string }> {
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  if (['txt', 'md', 'csv', 'json', 'yaml', 'yml', 'log', 'tsv', 'xml'].includes(ext)) return { text: data.toString('utf8').slice(0, MAX_TEXT), mime: ext === 'csv' ? 'text/csv' : ext === 'json' ? 'application/json' : 'text/plain' };
  if (ext === 'html' || ext === 'htm') return { text: strip(data.toString('utf8')), mime: 'text/html' };
  if (ext === 'docx') { const f = zip(data); return { text: strip((f('word/document.xml') ?? '').replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t')), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }; }
  if (ext === 'xlsx') { const f = zip(data); const strings = [...(f('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => strip(m[1])); let out = ''; for (let n = 1; n <= 20; n++) { const s = f(`xl/worksheets/sheet${n}.xml`); if (!s) break; for (const row of s.matchAll(/<row[\s\S]*?<\/row>/g)) out += `${[...row[0].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map((c) => { const v = /<v>([\s\S]*?)<\/v>/.exec(c[2])?.[1] ?? strip(c[2]); return /t="s"/.test(c[1]) ? strings[Number(v)] ?? '' : v; }).join(',')}\n`; } return { text: out.slice(0, MAX_TEXT), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }; }
  if (ext === 'pdf') return { text: await pages(data) || pdf(data), mime: 'application/pdf' };
  return { text: '', mime: 'application/octet-stream' };
}
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const strip = (s: string) => s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, parseInt(e[1] === 'x' ? e.slice(2) : e.slice(1), e[1] === 'x' ? 16 : 10) || 32)) : entities[e] ?? m)).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, MAX_TEXT);
function zip(b: Buffer): (name: string) => string | null {
  const files = new Map<string, () => string>(); let p = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (p < 0) return () => null; const n = b.readUInt16LE(p + 10); p = b.readUInt32LE(p + 16);
  for (let i = 0; i < Math.min(n, 2000) && p + 46 <= b.length; i++) { if (b.readUInt32LE(p) !== 0x02014b50) break; const method = b.readUInt16LE(p + 10); const size = b.readUInt32LE(p + 20); const nl = b.readUInt16LE(p + 28); const at = b.readUInt32LE(p + 42); const name = b.toString('utf8', p + 46, p + 46 + nl); files.set(name, () => { const s = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28); const d = b.subarray(s, s + size); return (method === 8 ? inflateRawSync(d, { maxOutputLength: 50_000_000 }) : d).toString('utf8'); }); p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32); }
  return (name) => { try { return files.get(name)?.() ?? null; } catch { return null; } };
}
/** Texts of an archive with an agent: up to 200 files and 5 MB together, so a small archive can't grow without end. Other files come with an empty text. */
export function unzip(b: Buffer): Map<string, string> | null {
  const out = new Map<string, string>(); const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (end < 0) return null; let room = 5_000_000;
  try {
    const n = b.readUInt16LE(end + 10); let p = b.readUInt32LE(end + 16);
    for (let i = 0; i < Math.min(n, 200); i++) {
      if (b.readUInt32LE(p) !== 0x02014b50) return null; const method = b.readUInt16LE(p + 10); const size = b.readUInt32LE(p + 20); const nl = b.readUInt16LE(p + 28); const at = b.readUInt32LE(p + 42); const name = b.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/'); p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32); if (name.endsWith('/')) continue;
      if (!/\.(md|txt|csv|json|ya?ml|tsv|xml|html?)$/i.test(name)) { out.set(name, ''); continue; } const s = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28); const d = b.subarray(s, s + size); const text = method === 8 ? inflateRawSync(d, { maxOutputLength: Math.max(1, room) }) : d; room -= text.length; if (room <= 0) return null; out.set(name, text.toString('utf8'));
    }
  } catch { return null; } return out;
}
const UNPDF = createRequire(import.meta.url).resolve('unpdf');
/** Most PDF files keep letters in fonts of their own, so a real reader opens them: apart from the server, with a limit of time and memory. */
const READER = `const { workerData: w, parentPort: p } = require('node:worker_threads'); const { extractText, getDocumentProxy } = require(w.lib);
(async () => { const d = await getDocumentProxy(new Uint8Array(w.data), { isEvalSupported: false, verbosity: 0 }); const r = await extractText(d, { mergePages: false }); p.postMessage(r.text.slice(0, 200).join('\\n\\n')); })().catch(() => p.postMessage(''));`;
function pages(data: Buffer): Promise<string> {
  return new Promise((done) => {
    const w = new Worker(READER, { eval: true, env: {}, workerData: { lib: UNPDF, data: Uint8Array.from(data) }, resourceLimits: { maxOldGenerationSizeMb: 256 }, stdout: true, stderr: true }); const end = (t: string) => { clearTimeout(late); void w.terminate(); done(t.trim().slice(0, MAX_TEXT)); };
    const late = setTimeout(() => end(''), 20_000); w.once('message', end); w.once('error', () => end('')); w.once('exit', () => end(''));
  });
}
/** Text of simple PDF files, when the reader found nothing. Scans and unusual fonts give no text, and the page says so. */
function pdf(b: Buffer): string {
  const raw = b.toString('latin1'); let out = '';
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const from = m.index + m[0].length; const to = raw.indexOf('endstream', from); if (to < 0) break; const head = raw.slice(Math.max(0, m.index - 300), m.index); let s: string; try { s = /FlateDecode/.test(head) ? inflateSync(b.subarray(from, to), { maxOutputLength: 20_000_000 }).toString('latin1') : raw.slice(from, to); } catch { continue; }
    if (!/\bBT\b/.test(s)) continue; for (const x of s.matchAll(/\(((?:\\.|[^\\()])*)\)\s*(?:Tj|')|\[((?:\((?:\\.|[^\\()])*\)|[^\]])*)\]\s*TJ|(T\*|Td|TD|ET)/g)) out += x[3] ? '\n' : (x[1] ?? [...x[2].matchAll(/\(((?:\\.|[^\\()])*)\)/g)].map((y) => y[1]).join('')).replace(/\\([()\\])/g, '$1').replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))); if (out.length > MAX_TEXT) break;
  }
  return out.replace(/\n{2,}/g, '\n').trim();
}
