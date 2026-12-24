import { connect } from 'node:net';
import { Injectable } from '@nestjs/common';
import { isExecutableName } from '@agentut/shared';
import { config, isProd } from '../core/config.js';
import { sniff } from './media.js';

const EICAR = Buffer.from('WDVPIVAlQEFQWzRcUFpYNTQoUF4pN0NDKTd9JEVJQ0FSLVNUQU5EQVJELUFOVElWSVJVUy1URVNULUZJTEUhJEgrSCo=', 'base64');
const OK = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'text/plain', 'application/zip', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'video/webm', 'video/mp4']);
/** Checks a file before anybody can open it: its real type, programs inside, macros and known viruses. */
@Injectable()
export class FileScanner {
  async check(name: string, b: Buffer): Promise<{ ok: true; mime: string } | { ok: false; reason: string }> {
    const mime = sniff(b) ?? 'application/octet-stream'; if (isExecutableName(name) || mime === 'application/x-executable') return { ok: false, reason: 'Programs can’t be sent' }; if (!OK.has(mime)) return { ok: false, reason: 'Send a picture, PDF, table, document or text' };
    if (b.includes(EICAR)) return { ok: false, reason: 'File not sent: it may be harmful' };
    if (mime === 'application/zip') { const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase(); if (!['docx', 'xlsx', 'pptx', 'odt', 'ods', 'zip'].includes(ext ?? '')) return { ok: false, reason: 'The file does not match its name' }; if (b.includes(Buffer.from('vbaProject.bin'))) return { ok: false, reason: 'Documents with macros can’t be sent' }; if (/\.(?:exe|dll|scr|bat|cmd|ps1|vbs|js|jar|msi|apk|sh)PK/i.test(b.toString('latin1').replace(/[^\x20-\x7e]/g, ''))) return { ok: false, reason: 'The archive holds a program' }; }
    const text = b.toString('latin1', 0, Math.min(b.length, 4_000_000)); if (mime === 'application/pdf' && /\/(?:JavaScript|JS|Launch|EmbeddedFile)\b/.test(text)) return { ok: false, reason: 'The PDF holds scripts or other files' }; if (mime === 'text/plain' && /<script\b|<svg\b/i.test(text)) return { ok: false, reason: 'File not sent: it may be harmful' };
    if (config.CLAMAV_HOST) { const v = await this.clam(b).catch(() => 'unavailable'); if (v === 'unavailable' && isProd) return { ok: false, reason: 'The file check is not available. Try again in a few minutes' }; if (v && v !== 'unavailable') return { ok: false, reason: 'File not sent: it may be harmful' }; } else if (isProd) return { ok: false, reason: 'The file check is not available. Try again in a few minutes' };
    return { ok: true, mime };
  }
  /** ClamAV over its own protocol. The answer is the name of the virus or null. */
  private clam(b: Buffer): Promise<string | null> {
    const [host, port] = config.CLAMAV_HOST!.split(':');
    return new Promise((done, fail) => { const s = connect(Number(port ?? 3310), host); let out = ''; s.setTimeout(20_000, () => s.destroy(new Error('timeout'))); s.on('error', fail); s.on('data', (d) => { out += d; }); s.on('close', () => { const m = /stream: (.+) FOUND/.exec(out); if (m) done(m[1]); else if (/stream: OK/.test(out)) done(null); else fail(new Error('scan')); }); s.on('connect', () => { s.write('zINSTREAM\0'); for (let i = 0; i < b.length; i += 65536) { const part = b.subarray(i, i + 65536); const n = Buffer.alloc(4); n.writeUInt32BE(part.length); s.write(n); s.write(part); } s.write(Buffer.alloc(4)); }); });
  }
}
