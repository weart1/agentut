#!/usr/bin/env bash
# Packs one archive with everything a worker machine needs: the worker, Node.js, the sandbox and its installer.
#   infra/sandbox/build.sh all && infra/sandbox/bundle.sh worker.tar.gz
# The same sources give the same archive, so two people can compare what they have built.
set -euo pipefail
to=${1:?name of the archive}; here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); work=$(mktemp -d)
version=${FIRECRACKER_VERSION:-1.16.0}; arch=${ARCH:-$(uname -m)}
for f in agentut-vm rootfs.squashfs vmlinux; do [ -s "$here/out/$f" ] || { echo "There is no $f in infra/sandbox/out: run infra/sandbox/build.sh all first"; exit 1; }; done

# shellcheck disable=SC2086
docker build ${DOCKER_ARGS:-} -f "$root/infra/docker/Dockerfile" --target worker-files --output "type=local,dest=$work" "$root"
mkdir -p "$work/sandbox/out"; cp "$here/out/agentut-vm" "$here/out/rootfs.squashfs" "$here/out/vmlinux" "$work/sandbox/out/"; cp -R "$here/host" "$work/sandbox/host"
# A machine that starts at night must not depend on GitHub, so Firecracker travels with the rest.
file=firecracker-v$version-$arch.tgz
curl -fsSL "https://github.com/firecracker-microvm/firecracker/releases/download/v$version/$file" -o "$work/sandbox/out/$file"
(cd "$work/sandbox/out" && awk -v f="$file" '$2 == f' "$here/host/firecracker.sha256" | sha256sum --check --strict - && sha256sum -- * > "$work/sums" && mv "$work/sums" SHA256SUMS)
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -C "$work" -cf - bin sandbox ssl worker | gzip -n -6 > "$to"
echo "$(sha256sum "$to" | cut -d' ' -f1)  $to  $(du -h "$to" | cut -f1)"
