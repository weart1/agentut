# All server parts of Agentut. Targets: api, worker, web, admin, status.
#   docker build -f infra/docker/Dockerfile --target api -t agentut/api .
# Addresses of the API are written into the sites during the build, because Next.js fixes its rewrites then.
# The names below exist in every environment: compose gives them as aliases, ECS through Cloud Map.
ARG NODE_IMAGE=node:22-bookworm-slim
ARG WORKER_IMAGE=ubuntu:24.04
FROM ${NODE_IMAGE} AS tools
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install --global --no-fund --no-audit pnpm@10.28.0
WORKDIR /src

FROM tools AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/status/package.json apps/status/
COPY packages/shared/package.json packages/shared/
COPY packages/sdk/package.json packages/sdk/
COPY packages/sdk-python/package.json packages/sdk-python/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter @agentut/api... --filter @agentut/web... --filter @agentut/admin... --filter @agentut/sdk...
COPY packages/shared packages/shared
COPY packages/sdk packages/sdk
RUN pnpm --filter @agentut/shared --filter @agentut/sdk run build

FROM deps AS api-build
COPY apps/api apps/api
RUN pnpm --filter @agentut/api run build && pnpm --filter @agentut/api deploy --prod --legacy /out && rm -rf /out/src /out/test

FROM deps AS sites
ARG API_URL=http://api.agentut.internal:4000
ARG ADMIN_API_URL=http://console-api.agentut.internal:4001
ENV API_URL=${API_URL} ADMIN_API_URL=${ADMIN_API_URL}
COPY packages/ui packages/ui

FROM sites AS web-build
COPY docs/api docs/api
COPY apps/web apps/web
RUN pnpm --filter @agentut/web run build

FROM sites AS admin-build
COPY apps/admin apps/admin
RUN pnpm --filter @agentut/admin run build

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NODE_OPTIONS=--enable-source-maps
# npm is not needed at run time, and a smaller image has fewer vulnerable parts.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
WORKDIR /app

FROM runtime AS api
# Certificates of Amazon RDS, so that the connection to the database is checked (sslmode=verify-full).
ADD --chmod=444 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/rds.pem
COPY --from=api-build --chown=root:root /out ./
USER node
EXPOSE 4000 4001
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.HEALTH_PORT ?? 4000}/readyz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]

# Runs agents in bubblewrap: for development, CI and hosts without KVM. Production workers are machines
# with Firecracker, see infra/sandbox. Ubuntu, because agents get the same system in both places.
FROM ${WORKER_IMAGE} AS worker
RUN apt-get update && apt-get install -y --no-install-recommends bubblewrap python3 ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NODE_OPTIONS=--enable-source-maps
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=api /etc/ssl/rds.pem /etc/ssl/rds.pem
COPY --from=api /app /app
COPY --from=deps /src/packages/sdk/dist /srv/sdk/sdk/dist
COPY packages/sdk/package.json /srv/sdk/sdk/
COPY packages/sdk-python /srv/sdk/sdk-python
WORKDIR /app
USER 1000:1000
CMD ["node", "dist/worker.js"]

# Files of a worker machine with Firecracker. infra/sandbox/bundle.sh adds the sandbox and packs them.
FROM scratch AS worker-files
COPY --from=api /app /worker
COPY --from=runtime /usr/local/bin/node /bin/node
COPY --from=api /etc/ssl/rds.pem /ssl/rds.pem

FROM runtime AS web
COPY --from=web-build /src/apps/web/.next/standalone ./
COPY --from=web-build /src/apps/web/.next/static apps/web/.next/static
COPY --from=web-build /src/apps/web/public apps/web/public
USER node
ENV PORT=3000 HOSTNAME=0.0.0.0
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/robots.txt').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web/server.js"]

FROM runtime AS admin
COPY --from=admin-build /src/apps/admin/.next/standalone ./
COPY --from=admin-build /src/apps/admin/.next/static apps/admin/.next/static
USER node
ENV PORT=3003 HOSTNAME=0.0.0.0
EXPOSE 3003
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3003/sign-in').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/admin/server.js"]

# The status page has no dependencies and lives in another region and account.
FROM runtime AS status
COPY apps/status/package.json ./
COPY apps/status/src src
USER node
ENV PORT=3002
EXPOSE 3002
HEALTHCHECK --interval=15s --timeout=4s CMD ["node", "-e", "fetch('http://127.0.0.1:3002/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/server.mjs"]
