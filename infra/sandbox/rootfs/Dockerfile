# The read-only system of the guest: Node.js, Python, both SDKs and the first process. Nothing else is needed to run
# an agent, so there is no package manager, no shell tools for the network and no setuid file.
# build.sh turns it into a squashfs image.
ARG NODE_IMAGE=node:22-bookworm-slim
ARG WORKER_IMAGE=ubuntu:24.04
FROM ${NODE_IMAGE} AS node
RUN npm install --global --no-fund --no-audit pnpm@10.28.0
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/sdk packages/sdk
RUN pnpm install --frozen-lockfile --filter @agentut/sdk && pnpm --filter @agentut/sdk run build

FROM ${WORKER_IMAGE} AS system
RUN apt-get update && apt-get install -y --no-install-recommends python3 libstdc++6 ca-certificates
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /src/packages/sdk/dist /srv/sdk/sdk/dist
COPY packages/sdk/package.json /srv/sdk/sdk/
COPY packages/sdk-python/agentut /srv/sdk/sdk-python/agentut
COPY infra/sandbox/out/agentut-init /sbin/agentut-init
RUN set -eu; chmod 0755 /sbin/agentut-init; \
  rm -rf /var/lib/apt /var/cache /var/log /usr/share/doc /usr/share/man /usr/share/info /usr/share/locale /usr/share/perl* /usr/lib/x86_64-linux-gnu/perl* /usr/lib/aarch64-linux-gnu/perl* /root /home /srv/sdk/sdk-python/agentut/__pycache__; \
  find / -xdev -perm /6000 -type f -delete; \
  rm -f /usr/bin/apt* /usr/bin/dpkg* /usr/bin/perl* /usr/sbin/useradd /usr/sbin/adduser; \
  mkdir -p /app /run/work /proc /dev /sys /tmp /root; printf 'root:x:0:0::/root:/usr/sbin/nologin\nnobody:x:65534:65534::/tmp:/usr/sbin/nologin\n' > /etc/passwd; printf 'root:x:0:\nnogroup:x:65534:\n' > /etc/group; rm -f /etc/shadow* /etc/gshadow*; \
  python3 -c 'import json, ssl, asyncio'; /usr/local/bin/node -e 'process.exit(0)'

FROM scratch
COPY --from=system / /
