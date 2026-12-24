import { Controller, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Api, uuid } from '../core/api.js';
import { ContentStore } from '../core/content.js';
import { C, In, Res, type Ctx } from '../core/context.js';
import { Db } from '../core/db.js';
import { bad, notFound } from '../core/errors.js';

/** The kind of a file is taken from its first bytes, never from the name or the browser. */
export function sniff(b: Buffer): string | null {
  if (b.length < 12) return b.length && !b.includes(0) ? 'text/plain' : null; const h = b.toString('latin1', 0, 12);
  if (h.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'; if (h.startsWith('\xff\xd8\xff')) return 'image/jpeg'; if (h.startsWith('RIFF') && h.slice(8) === 'WEBP') return 'image/webp'; if (h.startsWith('GIF8')) return 'image/gif';
  if (h.startsWith('%PDF-')) return 'application/pdf'; if (h.startsWith('PK\x03\x04')) return 'application/zip'; if (h.slice(4, 8) === 'ftyp') return 'video/mp4'; if (h.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg'; if (h.startsWith('OggS')) return 'audio/ogg'; if (h.startsWith('\x1aE\xdf\xa3')) return 'video/webm'; if (h.startsWith('RIFF') && h.slice(8) === 'WAVE') return 'audio/wav';
  if (h.startsWith('MZ') || h.startsWith('\x7fELF') || h.startsWith('#!') || /^(?:\xcf\xfa\xed\xfe|\xca\xfe\xba\xbe)/.test(h)) return 'application/x-executable'; return b.subarray(0, 4096).includes(0) ? 'application/octet-stream' : 'text/plain';
}
/** Removes camera data such as the place where a photo was taken. The picture itself is not touched. */
export function stripMeta(b: Buffer, mime: string): Buffer {
  if (mime === 'image/jpeg') { const out = [b.subarray(0, 2)]; let i = 2; while (i + 4 <= b.length && b[i] === 0xff) { const k = b[i + 1]; if (k === 0xda) break; const n = b.readUInt16BE(i + 2) + 2; if (!((k >= 0xe1 && k <= 0xef && k !== 0xe2 && k !== 0xee) || k === 0xfe)) out.push(b.subarray(i, i + n)); i += n; } out.push(b.subarray(i)); return Buffer.concat(out); }
  if (mime === 'image/png') { const out = [b.subarray(0, 8)]; let i = 8; while (i + 12 <= b.length) { const n = b.readUInt32BE(i) + 12; if (!['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'].includes(b.toString('latin1', i + 4, i + 8))) out.push(b.subarray(i, i + n)); i += n; } return Buffer.concat(out); }
  if (mime === 'image/webp') { const out: Buffer[] = []; let i = 12; while (i + 8 <= b.length) { const n = b.readUInt32LE(i + 4); const len = 8 + n + (n % 2); const id = b.toString('latin1', i, i + 4); if (id !== 'EXIF' && id !== 'XMP ') out.push(b.subarray(i, i + len)); i += len; } const body = Buffer.concat(out); const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length + 4, 4); head.write('WEBP', 8, 'latin1'); if (body.toString('latin1', 0, 4) === 'VP8X') body[8] &= ~0x0c; return Buffer.concat([head, body]); }
  return b;
}

@Injectable()
export class Media {
  constructor(private readonly content: ContentStore) {}
  async save(base64: string, maxBytes = 5_000_000): Promise<string> {
    const b = Buffer.from(base64, 'base64'); if (b.length > maxBytes) throw bad('too_large', `The picture can be up to ${Math.round(maxBytes / 1_000_000)} MB`); const mime = sniff(b); if (!mime || !['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw bad('wrong_type', 'Use a PNG, JPG or WebP picture');
    return `/api/v1/media/${await this.content.put('us', 'platform', 'media', stripMeta(b, mime))}`;
  }
}
@Controller()
export class MediaController {
  constructor(private readonly media: Media, private readonly content: ContentStore, private readonly db: Db) {}
  @Api({ m: 'POST', path: '/v1/media', access: 'user', status: 201, limit: 30, summary: 'Upload a public picture for a listing or a profile', body: z.strictObject({ content_base64: z.string().max(7_000_000) }) })
  async upload(@C() _ctx: Ctx, @In() i: any) { return { url: await this.media.save(i.body.content_base64) }; }
  @Api({ m: 'GET', path: '/v1/media/:id', access: 'public', raw: true, summary: 'A public picture', params: z.object({ id: uuid }) })
  async get(@In() i: any, @Res() res: Response) {
    const url = `/api/v1/media/${i.params.id}`; const b = await this.content.raw('us', 'platform', i.params.id); const mime = b && sniff(b); if (!b || !mime || !mime.startsWith('image/') || !url) throw notFound('This picture');
    res.setHeader('content-type', mime); res.setHeader('cache-control', 'public, max-age=31536000, immutable'); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('content-security-policy', "default-src 'none'"); res.end(b);
  }
}
