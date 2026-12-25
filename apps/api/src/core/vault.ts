import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { config } from './config.js';
import { open, seal } from './crypto.js';
import { ApiError } from './errors.js';

/** The company took the right to its key back, or the key is switched off. Nothing of the company can be read then, by anybody. */
export class OwnerKeyClosed extends ApiError { constructor() { super(409, 'own_key_closed', 'The encryption key of your company doesn’t answer. Until it is open again, nobody can read this'); } }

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
    const region = this.id.split(':')[3]; const url = config.KMS_ENDPOINT ?? `https://kms.${region}.amazonaws.com/`; const payload = JSON.stringify(body);
    const headers = await signAws({ service: 'kms', region, method: 'POST', url, body: payload, headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `TrentService.${action}` } });
    const r = await fetch(url, { method: 'POST', headers, body: payload, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`KMS ${action} failed with ${r.status}`);
    return r.json();
  }
  async wrap(k: Buffer, ctx: string) { return Buffer.from((await this.call('Encrypt', { KeyId: this.id, Plaintext: k.toString('base64'), EncryptionContext: { owner: ctx } })).CiphertextBlob, 'base64'); }
  async unwrap(w: Buffer, ctx: string) { return Buffer.from((await this.call('Decrypt', { KeyId: this.id, CiphertextBlob: w.toString('base64'), EncryptionContext: { owner: ctx } })).Plaintext, 'base64'); }
}

/**
 * Secrets have their own schema and their own database role.
 * `owner` is `user:<id>`, `org:<id>`, `supplier:<id>` or `platform`; each owner has a separate data key.
 * It is wrapped with the key of the platform and, if a company asks, once more with a key of the company in its own
 * Amazon account: then both are needed, and the company can close its data for everybody at any moment.
 */
@Injectable()
export class Vault implements OnModuleDestroy {
  private readonly pool = new pg.Pool({ connectionString: config.DATABASE_VAULT_URL, max: 5 });
  private readonly kms: Kms = config.KMS_KEY_ARN ? new AwsKms(config.KMS_KEY_ARN) : new LocalKms();
  private readonly cache = new Map<string, { key: Buffer; until: number }>();

  async dataKey(owner: string): Promise<Buffer> {
    const hit = this.cache.get(owner);
    if (hit && hit.until > Date.now()) return hit.key;
    let row = await this.row(owner);
    if (!row) {
      const wrapped = await this.kms.wrap(randomBytes(32), owner);
      await this.pool.query('insert into vault.data_keys (owner, wrapped, kek_id) values ($1, $2, $3) on conflict do nothing', [owner, wrapped, this.kms.id]);
      row = await this.row(owner);
    }
    const key = await this.opened(row, owner);
    this.cache.set(owner, { key, until: Date.now() + 60_000 });
    if (this.cache.size > 5000) this.cache.delete(this.cache.keys().next().value!);
    return key;
  }
  private async row(owner: string): Promise<{ wrapped: Buffer; outer_key: string | null }> { return (await this.pool.query('select wrapped, outer_key from vault.data_keys where owner = $1', [owner])).rows[0]; }
  private async opened(row: { wrapped: Buffer; outer_key: string | null }, owner: string) {
    const inner = row.outer_key ? await new AwsKms(row.outer_key).unwrap(row.wrapped, owner).catch(() => { throw new OwnerKeyClosed(); }) : row.wrapped; return this.kms.unwrap(inner, owner);
  }
  /** Puts the key of a company around its data key, or takes it off. The old key has to be open, the new one has to work both ways. */
  async lockWith(owner: string, arn: string | null): Promise<void> {
    await this.dataKey(owner); const row = await this.row(owner); let wrapped = await this.kms.wrap(await this.opened(row, owner), owner);
    if (arn) { const k = new AwsKms(arn); const plain = wrapped; wrapped = await k.wrap(plain, owner); if (!plain.equals(await k.unwrap(wrapped, owner))) throw new Error('The key returned something else'); }
    const r = await this.pool.query('update vault.data_keys set wrapped = $2, outer_key = $3, kek_id = $4, rotated_at = now() where owner = $1 and wrapped = $5', [owner, wrapped, arn, this.kms.id, row.wrapped]); if (!r.rowCount) throw new Error('The key was changed at the same time');
  }
  /** Asks the key itself, past the memory of this process. */
  async answers(owner: string): Promise<boolean> { const row = await this.row(owner); if (!row) return true; try { await this.opened(row, owner); return true; } catch (e) { if (!(e instanceof OwnerKeyClosed)) throw e; this.cache.delete(owner); return false; } }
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
