#!/usr/bin/env bash
# Puts the demo of Agentut on a server that already has other projects.
#   bash install.sh agentut.site      first time, and again to update
#   bash install.sh agentut.site keys asks for the key of the language model (agents think with it) and the keys of Google and GitHub
# It writes only to /opt/agentut and to Docker, takes no port, and does not touch nginx, PM2 or other databases.
set -euo pipefail
DOMAIN=${1:-agentut.site}; DIR=${AGENTUT_DIR:-/opt/agentut}; REPO=weart1/agentut
FILES=${AGENTUT_FILES:-https://github.com/$REPO/releases/download/server}
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }; stop() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

say '1/5 Checking the server'
[ "$(id -u)" = 0 ] || stop 'run it as root'
[ "$(uname -m)" = x86_64 ] || stop 'an x86-64 server is needed'
[[ $DOMAIN =~ ^[a-z0-9.-]+\.[a-z]+$ ]] || stop 'the domain looks wrong'
docker compose version >/dev/null 2>&1 || stop 'Docker with Compose is needed'
if [ "${2:-}" = keys ]; then
  [ -f "$DIR/.env" ] || stop 'install the demo first'; cd "$DIR"; umask 077
  echo "Addresses for Google (Authorized redirect URIs):"; echo "  https://$DOMAIN/api/v1/auth/oauth/google/callback"; echo "  https://$DOMAIN/api/v1/connections/google/callback"
  echo "Addresses for GitHub (Redirect URIs, without wildcard matching):"; echo "  https://$DOMAIN/api/v1/auth/oauth/github/callback"; echo "  https://$DOMAIN/api/v1/connections/github/callback"; echo; echo 'ANTHROPIC_API_KEY comes from console.anthropic.com. Without it agents answer in practice mode.'; echo 'Paste a key and press Enter. Secrets stay invisible. Enter alone keeps what is there.'
  for name in ANTHROPIC_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET; do
    case $name in *SECRET|*KEY) read -rsp "$name: " value; echo ;; *) read -rp "$name: " value ;; esac
    value=$(printf %s "$value" | tr -d '[:space:]'); [ -n "$value" ] || continue
    [[ $value =~ ^[A-Za-z0-9._-]{8,200}$ ]] || stop "$name does not look like a key, nothing of it was saved"
    { grep -v "^$name=" .env || true; echo "$name=$value"; } > .env.new; mv .env.new .env
  done
  docker compose up -d --no-deps --wait api worker; say 'Done. What the server has now:'
  docker compose exec -T api node -e 'for (const k of ["ANTHROPIC_API_KEY","GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","GITHUB_CLIENT_ID","GITHUB_CLIENT_SECRET"]) console.log(k, process.env[k] ? "OK" : "NO")'; exit 0
fi
if [ -z "$(docker ps -q --filter label=com.docker.compose.project=agentut)" ]; then
  if [ ! -d "$DIR" ] && docker volume inspect agentut_db >/dev/null 2>&1; then stop 'Docker already has a volume called agentut_db, and it is not ours'; fi
  free=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo); [ "$free" -ge 1700 ] || stop "only $free MB of memory is free, 1700 is needed so that the other projects keep theirs"
  echo "Memory free: $free MB"
fi
disk=$(df -Pm /var/lib/docker | awk 'NR==2 {print $4}'); [ "$disk" -ge 6000 ] || stop "only $disk MB of disk is free, 6000 is needed"
echo "Disk free: $disk MB"

say '2/5 Downloading'
umask 077; mkdir -p "$DIR/cloudflared"; cd "$DIR"
for f in compose.yml Caddyfile images.tar.gz SHA256SUMS; do curl -fsSL --retry 3 -o "new-$f" "$FILES/$f" || stop "cannot download $f"; done
sed 's/  /  new-/' new-SHA256SUMS | sha256sum -c --quiet - || stop 'a downloaded file is damaged, run it again'
for f in compose.yml Caddyfile; do mv "new-$f" "$f"; done; chmod 644 Caddyfile
nice -n 15 docker load -q -i new-images.tar.gz; rm -f new-images.tar.gz new-SHA256SUMS

if [ ! -f .env ]; then
  password=$(openssl rand -hex 8); hash=$(docker run --rm caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 caddy hash-password --plaintext "$password" 2>/dev/null)
  cat > .env.new <<EOF
DOMAIN=$DOMAIN
DB_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
KMS_LOCAL_KEY=$(openssl rand -base64 32)
GATE_USER=demo
GATE_PASSWORD=$password
GATE_HASH='$hash'
GATE_COOKIE=agt_gate_$(openssl rand -hex 24)
ANTHROPIC_API_KEY=
EOF
  mv .env.new .env
fi

say '3/5 Starting (the first time takes a few minutes)'
if [ ! -f .filled ]; then docker compose run --rm -e SEED=1 prepare || stop 'the demo data was not written, see the lines above'; touch .filled; fi
docker compose up -d --wait --wait-timeout 300 || { docker compose ps -a; stop 'not everything started, see: cd /opt/agentut && docker compose logs'; }
docker compose run --rm --no-deps prepare node dist/scripts/banners.js # new banners in a demo that was filled earlier
docker compose up -d --force-recreate --no-deps --wait gate # an update can bring new rules of the gate

say '4/5 Connecting the domain'
cf() { docker run --rm -i --user 0:0 -e HOME=/home -v "$DIR/cloudflared:/home/.cloudflared" cloudflare/cloudflared:2026.12.2@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4 tunnel "$@"; }
if [ ! -f cloudflared/cert.pem ]; then echo "Open the link below, choose $DOMAIN and press Authorize. This window waits."; cf login || true; fi
[ -s cloudflared/cert.pem ] || stop 'Cloudflare was not connected. Run the same command again, everything else is ready'
if [ ! -f cloudflared/tunnel.json ]; then cf create --credentials-file /home/.cloudflared/tunnel.json "agentut-$(openssl rand -hex 3)"; fi
id=$(sed -n 's/.*"TunnelID":"\([0-9a-f-]*\)".*/\1/p' cloudflared/tunnel.json); [ -n "$id" ] || stop 'the tunnel was not made'
cat > cloudflared/config.yml <<EOF
tunnel: $id
credentials-file: /etc/cloudflared/tunnel.json
ingress:
  - hostname: $DOMAIN
    service: http://gate:8080
  - hostname: app.$DOMAIN
    service: http://gate:8080
  - hostname: console.$DOMAIN
    service: http://gate:8080
  - hostname: status.$DOMAIN
    service: http://gate:8080
  - service: http_status:404
EOF
for h in "$DOMAIN" "app.$DOMAIN" "console.$DOMAIN" "status.$DOMAIN"; do cf route dns "$id" "$h" || echo "The record $h was not made. If it exists already, look at it in Cloudflare."; done
docker compose --profile tunnel up -d --force-recreate --no-deps tunnel # an update can bring a new address

say '5/5 Done'
. ./.env
echo "Site:     https://$DOMAIN"; echo "App:      https://app.$DOMAIN"; echo "Console:  https://console.$DOMAIN"; echo "Status:   https://status.$DOMAIN"
echo "Name:     $GATE_USER"; echo "Password: $GATE_PASSWORD"
echo; docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}'; free -m | head -2
