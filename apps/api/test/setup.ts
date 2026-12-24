/** Prepares the template databases once per run. */
export default async function prepare() {
  Object.assign(process.env, { DATABASE_URL: 'postgres://agentut_app:app_dev@localhost:5432/agentut_test', DATABASE_SERVICE_URL: 'postgres://agentut_service:service_dev@localhost:5432/agentut_test', DATABASE_VAULT_URL: 'postgres://agentut_vault:vault_dev@localhost:5432/agentut_test', CONTENT_DB_US: 'postgres://agentut_service:service_dev@localhost:5432/agentut_test_us', CONTENT_DB_EU: 'postgres://agentut_service:service_dev@localhost:5432/agentut_test_eu' });
  const { setup } = await import('../src/scripts/db.js'); await setup(true);
}
