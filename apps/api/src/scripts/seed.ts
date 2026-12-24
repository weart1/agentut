/** Fills an empty development database with the demo catalog. It goes through the real API, so the data obeys every rule. */
if (process.env.NODE_ENV === 'production') { console.error('Demo data is not available in production'); process.exit(1); }
Object.assign(process.env, { INLINE_WORKER: 'false', DEV_LOGIN: 'true', PAYMENT_MODE: 'sandbox', NODE_ENV: 'test' });
const { Stand } = await import('./stand.js'); const { seed } = await import('../demo/seed.js');
const from = Date.now(); const k = new Stand(); await k.up();
try {
  if ((await k.db.s.one('select 1 from agents limit 1'))) { console.error('This database is not empty. Start with: pnpm db:reset'); process.exitCode = 1; }
  else { const r = await seed(k, (s) => console.log(`${((Date.now() - from) / 1000).toFixed(1).padStart(6)} s  ${s}`)); console.log(`Ready in ${((Date.now() - from) / 1000).toFixed(0)} s: ${r.agents} agents, ${r.buyers} buyers, ${r.orders} orders, ${r.runs} tasks`); }
} finally { await k.back(); await k.down(); }
