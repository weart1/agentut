#!/usr/bin/env bash
# Builds everything a worker host needs to run agents: the launcher, the system of the guest and its kernel.
#   infra/sandbox/build.sh [kernel|vm|rootfs|all]      results are in infra/sandbox/out
# Needs Docker, Rust with the musl target, squashfs-tools and, for the kernel, the usual build tools.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); out=$here/out; mkdir -p "$out"
arch=${ARCH:-$(uname -m)}; target=$arch-unknown-linux-musl
kernel_version=${KERNEL_VERSION:-6.1.158}

vm() {
  cargo build --locked --release --target "$target" --manifest-path "$here/vm/Cargo.toml"
  install -m 0755 "$here/vm/target/$target/release/agentut-vm" "$here/vm/target/$target/release/agentut-init" "$out/"
}
rootfs() {
  [ -x "$out/agentut-init" ] || vm
  # shellcheck disable=SC2086
  docker build ${DOCKER_ARGS:-} -f "$here/rootfs/Dockerfile" --output "type=tar,dest=$out/rootfs.tar" "$root"
  rm -f "$out/rootfs.squashfs"
  mksquashfs - "$out/rootfs.squashfs" -tar -comp zstd -b 128K -no-xattrs -mkfs-time 0 -all-time 0 -quiet -no-progress < "$out/rootfs.tar"
  rm -f "$out/rootfs.tar"
}
kernel() {
  # The settings start from the ones Firecracker is tested with; config.agentut switches off what an agent never needs.
  local work; work=$(mktemp -d); trap 'rm -rf "$work"' RETURN
  curl -fsSL "https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-$kernel_version.tar.xz" -o "$work/linux.tar.xz"
  echo "${KERNEL_SHA256:?set the SHA-256 of the kernel archive from kernel.org} $work/linux.tar.xz" | sha256sum -c -
  tar xf "$work/linux.tar.xz" -C "$work"
  curl -fsSL "https://raw.githubusercontent.com/firecracker-microvm/firecracker/v${FIRECRACKER_VERSION:-1.16.0}/resources/guest_configs/microvm-kernel-ci-$arch-6.1.config" -o "$work/base"
  cd "$work/linux-$kernel_version"; scripts/kconfig/merge_config.sh -m "$work/base" "$here/kernel/config.agentut"; make olddefconfig
  "$here/kernel/check.sh" .config
  make -j"$(nproc)" vmlinux; install -m 0644 vmlinux "$out/vmlinux"
}
case ${1:-all} in kernel) kernel ;; vm) vm ;; rootfs) rootfs ;; all) vm; rootfs; kernel ;; *) echo "kernel, vm, rootfs or all"; exit 2 ;; esac
(cd "$out" && sha256sum agentut-vm agentut-init rootfs.squashfs vmlinux 2>/dev/null > SHA256SUMS) || true; cat "$out/SHA256SUMS"
