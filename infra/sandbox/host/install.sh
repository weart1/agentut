#!/usr/bin/env bash
# Prepares a machine with KVM for running agents. Run as root on Ubuntu 24.04 or Amazon Linux 2023, again after every update.
#   sudo infra/sandbox/host/install.sh [folder with agentut-vm, rootfs.squashfs, vmlinux, SHA256SUMS]
set -euo pipefail
from=${1:-$(cd "$(dirname "$0")/../out" && pwd)}; here=$(cd "$(dirname "$0")" && pwd); arch=$(uname -m)
version=${FIRECRACKER_VERSION:-1.16.0}
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
[ -e /dev/kvm ] || { echo "This machine has no /dev/kvm: agents can't run here"; exit 1; }
[ -e /sys/fs/cgroup/cgroup.controllers ] || { echo "cgroup v2 is required"; exit 1; }
(cd "$from" && sha256sum --check --strict SHA256SUMS)

getent group agentut-worker >/dev/null || groupadd --system agentut-worker
id agentut-worker >/dev/null 2>&1 || useradd --system --gid agentut-worker --home-dir /var/lib/agentut-worker --create-home --shell /usr/sbin/nologin agentut-worker
install -d -o root -g root -m 0755 /opt/agentut /opt/agentut/bin /opt/agentut/images
install -d -o root -g root -m 0711 /srv/jailer /var/lib/agentut-vm
install -d -o root -g root -m 0750 /var/log/agentut

# Firecracker and its jailer come from the official release, and the digest is written in this repository.
now=$(/opt/agentut/bin/firecracker --version 2>/dev/null | head -1 || true)
if [ "$now" != "Firecracker v$version" ]; then
  work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
  file=firecracker-v$version-$arch.tgz; if [ -f "$from/$file" ]; then cp "$from/$file" "$work/"; else curl -fsSL "https://github.com/firecracker-microvm/firecracker/releases/download/v$version/$file" -o "$work/$file"; fi
  sum=$(awk -v f="$file" '$2 == f { print $1 }' "$here/firecracker.sha256"); [ -n "$sum" ] || { echo "Add the SHA-256 of $file to infra/sandbox/host/firecracker.sha256 first"; exit 1; }
  echo "$sum  $work/$file" | sha256sum --check --strict -
  tar xzf "$work/$file" -C "$work"
  install -o root -g root -m 0755 "$work/release-v$version-$arch/firecracker-v$version-$arch" /opt/agentut/bin/firecracker
  install -o root -g root -m 0755 "$work/release-v$version-$arch/jailer-v$version-$arch" /opt/agentut/bin/jailer
fi
install -o root -g agentut-worker -m 4750 "$from/agentut-vm" /opt/agentut/bin/agentut-vm
for f in rootfs.squashfs vmlinux; do install -o root -g root -m 0444 "$from/$f" "/opt/agentut/images/$f.new"; mv "/opt/agentut/images/$f.new" "/opt/agentut/images/$f"; done

install -m 0644 "$here/99-agentut-vm.conf" /etc/sysctl.d/; sysctl --quiet --system
install -m 0644 "$here/agentut-vm-host.service" "$here/agentut-worker.service" /etc/systemd/system/
# Neighbours could read each other's secrets through shared cores and shared pages.
[ -e /sys/devices/system/cpu/smt/control ] && echo off > /sys/devices/system/cpu/smt/control || true
[ -e /sys/kernel/mm/ksm/run ] && echo 0 > /sys/kernel/mm/ksm/run || true
printf "/var/log/agentut/*.log {\n  daily\n  rotate 7\n  compress\n  copytruncate\n  missingok\n}\n" > /etc/logrotate.d/agentut
systemctl daemon-reload; systemctl enable --now agentut-vm-host.service
echo "Ready: $(/opt/agentut/bin/firecracker --version | head -1)"
