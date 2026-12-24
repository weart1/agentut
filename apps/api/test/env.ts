import pg from 'pg';
import { afterAll } from 'vitest';

/** Every test file works in its own copy of the prepared databases, so files run side by side. */
const id = `agentut_t_${process.pid}_${Date.now().toString(36)}`; const admin = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres'; const names = ['', '_us', '_eu'];
async function sql(f: (c: pg.Client) => Promise<unknown>) { const c = new pg.Client({ connectionString: admin }); await c.connect(); try { await f(c); } finally { await c.end(); } }
await sql(async (c) => { await c.query('select pg_advisory_lock(777)'); for (const n of names) await c.query(`create database ${id}${n} template agentut_test${n}`); });
const host = new URL(admin).host; const url = (role: string, n: string) => `postgres://${role}:${role.split('_')[1]}_dev@${host}/${id}${n}`;
Object.assign(process.env, { NODE_ENV: 'test', DATABASE_URL: url('agentut_app', ''), DATABASE_SERVICE_URL: url('agentut_service', ''), DATABASE_VAULT_URL: url('agentut_vault', ''), CONTENT_DB_US: url('agentut_service', '_us'), CONTENT_DB_EU: url('agentut_service', '_eu'), TEST_DB: id, PAYMENT_MODE: 'sandbox', INLINE_WORKER: 'false', DEV_LOGIN: 'true' });
afterAll(async () => { await sql(async (c) => { for (const n of names) await c.query(`drop database if exists ${id}${n} with (force)`); }); });
