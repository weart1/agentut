import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import type { Region } from '@agentut/shared';
import { config } from './config.js';
import { open, seal } from './crypto.js';
import { Vault } from './vault.js';

export const ownerOf = (r: { user_id?: string | null; org_id?: string | null }): string => (r.org_id ? `org:${r.org_id}` : `user:${r.user_id}`);

/**
 * Letters, chats, files and run data. Each region is a separate database, so content of a European
 * customer is physically stored in the EU. Blobs are encrypted with the key of their owner.
 */
@Injectable()
export class ContentStore implements OnModuleDestroy {
  readonly pools: Record<Region, pg.Pool> = {
    us: new pg.Pool({ connectionString: config.CONTENT_DB_US, max: 10 }),
    eu: new pg.Pool({ connectionString: config.CONTENT_DB_EU, max: 10 }),
  };
  constructor(private readonly vault: Vault) {}

  async put(region: Region, owner: string, kind: string, data: unknown, opts: { days?: number } = {}): Promise<string> {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data ?? null));
    const sealed = seal(await this.vault.dataKey(owner), raw, `${owner}:${kind}`);
    const r = await this.pools[region].query('insert into content (owner, kind, sealed, size, expires_at) values ($1, $2, $3, $4, $5) returning id', [owner, kind, sealed, raw.length, opts.days ? new Date(Date.now() + opts.days * 86400_000) : null]);
    return r.rows[0].id;
  }
  /** The owner is part of the lookup: a reference alone never opens someone else's content. */
  async raw(region: Region, owner: string, id: string | null | undefined): Promise<Buffer | null> {
    if (!id) return null;
    const r = (await this.pools[region].query('select kind, sealed from content where id = $1 and owner = $2', [id, owner])).rows[0];
    if (!r) return null;
    return open(await this.vault.dataKey(owner), r.sealed, `${owner}:${r.kind}`);
  }
  async get<T = any>(region: Region, owner: string, id: string | null | undefined): Promise<T | null> { const b = await this.raw(region, owner, id); return b ? JSON.parse(b.toString()) as T : null; }
  async remove(region: Region, owner: string, ids: (string | null | undefined)[]): Promise<void> {
    const list = ids.filter(Boolean) as string[];
    if (list.length) await this.pools[region].query('delete from content where id = any($1) and owner = $2', [list, owner]);
  }
  async removeOwner(owner: string): Promise<number> { let n = 0; for (const p of Object.values(this.pools)) n += (await p.query('delete from content where owner = $1', [owner])).rowCount ?? 0; return n; }
  async purgeExpired(now: Date): Promise<number> { let n = 0; for (const p of Object.values(this.pools)) n += (await p.query('delete from content where expires_at < $1', [now])).rowCount ?? 0; return n; }
  async usage(owner: string): Promise<{ region: Region; items: number; bytes: number }[]> {
    return Promise.all((Object.keys(this.pools) as Region[]).map(async (region) => { const r = (await this.pools[region].query('select count(*)::int as items, coalesce(sum(size),0)::bigint as bytes from content where owner = $1', [owner])).rows[0]; return { region, items: r.items, bytes: Number(r.bytes) }; }));
  }
  async onModuleDestroy() { await Promise.all(Object.values(this.pools).map((p) => p.end())); }
}
