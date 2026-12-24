import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { config } from './config.js';
import { open, seal } from './crypto.js';

export interface Kms { id: string; wrap(key: Buffer, ctx: string): Promise<Buffer>; unwrap(wrapped: Buffer, ctx: string): Promise<Buffer> }

class LocalKms implements Kms {
  id = 'local'; private readonly kek = Buffer.from(config.KMS_LOCAL_KEY, 'base64');
  constructor() { if (this.kek.length !== 32) throw new Error('KMS_LOCAL_KEY must be 32 bytes in base64'); }
  async wrap(k: Buffer, ctx: string) { return seal(this.kek, k, `kek:${ctx}`); }
  async unwrap(w: Buffer, ctx: string) { return open(this.kek, w, `kek:${ctx}`); }
}
/** AWS KMS through its JSON API; the process gets short-lived credentials from its role. */
class AwsKms implements Kms {
  constructor(public readonly id: string) {}
  private async call(action: string, body: Record<string, unknown>): Promise<any> {
    const { signAws } = await import('./aws.js');
    const region = this.id.split(':')[3]; const url = `https://kms.${region}.amazonaws.com/`; const payload = JSON.stringify(body);
    const headers = await signAws({ service: 'kms', region, method: 'POST', url, body: payload, headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `TrentService.${action}` } });
    const r = await fetch(url, { method: 'POST', headers, body: payload });
    if (!r.ok) throw new Error(`KMS ${action} failed with ${r.status}`);
    return r.json();
  }
  async wrap(k: Buffer, ctx: string) { return Buffer.from((await this.call('Encrypt', { KeyId: this.id, Plaintext: k.toString('base64'), EncryptionContext: { owner: ctx } })).CiphertextBlob, 'base64'); }
  async unwrap(w: Buffer, ctx: string) { return Buffer.from((await this.call('Decrypt', { KeyId: this.id, CiphertextBlob: w.toString('base64'), EncryptionContext: { owner: ctx } })).Plaintext, 'base64'); }
}

/**
 * Secrets have their own schema and their own database role.
 * `owner` is `user:<id>`, `org:<id>`, `supplier:<id>` or `platform`; each owner has a separate data key.
 */
@Injectable()
export class Vault implements OnModuleDestroy {
  private readonly pool = new pg.Pool({ connectionString: config.DATABASE_VAULT_URL, max: 5 });
  private readonly kms: Kms = config.KMS_KEY_ARN ? new AwsKms(config.KMS_KEY_ARN) : new LocalKms();
  private readonly cache = new Map<string, { key: Buffer; until: number }>();

  async dataKey(owner: string): Promise<Buffer> {
    const hit = this.cache.get(owner);
    if (hit && hit.until > Date.now()) return hit.key;
    let row = (await this.pool.query('select wrapped from vault.data_keys where owner = $1', [owner])).rows[0];
    if (!row) {
      const wrapped = await this.kms.wrap(randomBytes(32), owner);
      await this.pool.query('insert into vault.data_keys (owner, wrapped, kek_id) values ($1, $2, $3) on conflict do nothing', [owner, wrapped, this.kms.id]);
      row = (await this.pool.query('select wrapped from vault.data_keys where owner = $1', [owner])).rows[0];
    }
    const key = await this.kms.unwrap(row.wrapped, owner);
    this.cache.set(owner, { key, until: Date.now() + 60_000 });
    if (this.cache.size > 5000) this.cache.delete(this.cache.keys().next().value!);
    return key;
  }
  async put(owner: string, kind: string, secret: string): Promise<string> {
    const sealed = seal(await this.dataKey(owner), Buffer.from(secret), `${owner}:${kind}`);
    return (await this.pool.query('insert into vault.secrets (owner, kind, sealed) values ($1, $2, $3) returning id', [owner, kind, sealed])).rows[0].id;
  }
  async get(id: string): Promise<string> {
    const r = (await this.pool.query('select owner, kind, sealed from vault.secrets where id = $1', [id])).rows[0];
    if (!r) throw new Error('Secret is gone');
    return open(await this.dataKey(r.owner), r.sealed, `${r.owner}:${r.kind}`).toString();
  }
  async replace(id: string, secret: string): Promise<void> {
    const r = (await this.pool.query('select owner, kind from vault.secrets where id = $1', [id])).rows[0];
    if (!r) throw new Error('Secret is gone');
    await this.pool.query('update vault.secrets set sealed = $2, created_at = now() where id = $1', [id, seal(await this.dataKey(r.owner), Buffer.from(secret), `${r.owner}:${r.kind}`)]);
  }
  async remove(id: string | null | undefined): Promise<void> { if (id) await this.pool.query('delete from vault.secrets where id = $1', [id]); }
  /** Crypto-shredding: without the key, copies of the data in backups are noise. */
  async destroyOwner(owner: string): Promise<void> {
    await this.pool.query('delete from vault.secrets where owner = $1', [owner]);
    await this.pool.query('delete from vault.data_keys where owner = $1', [owner]);
    this.cache.delete(owner);
  }
  async onModuleDestroy() { await this.pool.end(); }
}
