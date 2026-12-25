#!/usr/bin/env bash
# A server of a cloud does not give superuser rights to anybody. This makes such an administrator on an empty server,
# prepares the databases twice as this person, fills them with the demo shop and looks at the result.
#   infra/docker/managed-check.sh localhost:5433
set -euo pipefail
host=${1:?host and port of an empty PostgreSQL with postgres:postgres}; cd "$(dirname "$0")/../../apps/api"
export DATABASE_ADMIN_URL="postgres://cloud_admin:cloud_dev@$host/postgres"
export DATABASE_URL="postgres://agentut_app:app_dev@$host/cloud" DATABASE_SERVICE_URL="postgres://agentut_service:service_dev@$host/cloud" DATABASE_VAULT_URL="postgres://agentut_vault:vault_dev@$host/cloud"
export CONTENT_DB_US="postgres://agentut_service:service_dev@$host/cloud_us" CONTENT_DB_EU="postgres://agentut_service:service_dev@$host/cloud_eu"
psql "postgres://postgres:postgres@$host/postgres" -v ON_ERROR_STOP=1 -qc "create role cloud_admin login password 'cloud_dev' createdb createrole"
npx tsc -p tsconfig.build.json
node dist/scripts/db.js migrate
node dist/scripts/db.js migrate
DEMO_DAYS=2 node dist/scripts/seed.js | tail -1
[ "$(psql "$DATABASE_URL" -Atc 'select count(*) from users')" = 0 ] || { echo "The role of the API sees people of others"; exit 1; }
[ "$(psql "$DATABASE_SERVICE_URL" -Atc 'select count(*) > 50 from users')" = t ] || { echo "The demo shop is empty"; exit 1; }
echo "An administrator without superuser rights is enough"
