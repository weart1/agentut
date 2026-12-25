//! What the launcher and the guest agree on.
//!
//! The guest calls the host over vsock: port 52 carries the JSON lines of the agent, port 53 carries `Note` lines.
//! Firecracker shows each guest port as a Unix socket next to its own (`v.sock_52`), and only the launcher listens there.

use serde::{Deserialize, Serialize};

pub const DATA_PORT: u32 = 52;
pub const NOTE_PORT: u32 = 53;
/// Exit codes of the launcher that mean something to the platform. Other codes come from the agent itself.
pub const EXIT_MEMORY: i32 = 86;
pub const EXIT_START: i32 = 87;
/// The machine fell silent in the middle of a task: its kernel or Firecracker itself broke. The platform treats it as an attempt to get out.
pub const EXIT_BROKEN: i32 = 88;
pub const MAX_PACKAGE: u64 = 60 * 1024 * 1024;
pub const MAX_STDERR: usize = 20_000;
/// Memory of the guest itself: its kernel, the first process and the page tables.
pub const GUEST_MB: u64 = 96;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Runtime { Node, Python }
impl Runtime {
    pub fn parse(s: &str) -> Option<Self> { match s { "node" => Some(Self::Node), "python" => Some(Self::Python), _ => None } }
    pub fn name(self) -> &'static str { match self { Self::Node => "node", Self::Python => "python" } }
}

/// What the guest tells about the process of the agent.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Note {
    Stderr(String),
    Error(String),
    /// `bytes` is the length of the whole output: the two connections are not ordered between themselves.
    Exit { code: i32, oom: bool, peak_mb: u64, cpu_ms: u64, bytes: u64 },
}

/// The entry goes to the command line of the kernel, so only plain relative paths are possible.
pub fn plain_path(p: &str) -> bool {
    !p.is_empty() && p.len() <= 200 && !p.starts_with('/') && p.chars().all(|c| c.is_ascii_alphanumeric() || "._-/".contains(c)) && p.split('/').all(|x| !x.is_empty() && x != "." && x != "..")
}

/// Settings of the guest, passed on the command line of its kernel.
#[derive(Debug, Clone, PartialEq)]
pub struct Task { pub runtime: Runtime, pub entry: String, pub size: u64, pub memory_mb: u64, pub disk_mb: u64, pub now: u64 }
impl Task {
    pub fn to_args(&self) -> String { format!("agentut.runtime={} agentut.entry={} agentut.size={} agentut.memory={} agentut.disk={} agentut.now={}", self.runtime.name(), self.entry, self.size, self.memory_mb, self.disk_mb, self.now) }
    pub fn from_args(line: &str) -> Option<Self> {
        let get = |k: &str| line.split_ascii_whitespace().find_map(|x| x.strip_prefix("agentut.").and_then(|x| x.strip_prefix(k)).and_then(|x| x.strip_prefix('=')));
        let entry = get("entry")?; if !plain_path(entry) { return None; }
        let n = |k: &str| get(k).and_then(|x| x.parse::<u64>().ok());
        Some(Self { runtime: Runtime::parse(get("runtime")?)?, entry: entry.into(), size: n("size")?, memory_mb: n("memory")?, disk_mb: n("disk")?, now: n("now")? })
    }
}

/// The description of one machine for Firecracker. There is no network device at all.
pub fn machine(t: &Task) -> serde_json::Value {
    let drive = |id: &str, file: &str, root: bool, ro: bool| serde_json::json!({ "drive_id": id, "path_on_host": file, "is_root_device": root, "is_read_only": ro, "cache_type": "Unsafe",
        "rate_limiter": { "bandwidth": { "size": 100 << 20, "one_time_burst": 200 << 20, "refill_time": 1000 }, "ops": { "size": 5000, "one_time_burst": 20000, "refill_time": 1000 } } });
    serde_json::json!({
        "boot-source": { "kernel_image_path": "/kernel", "boot_args": format!("{} {}", KERNEL_ARGS, t.to_args()) },
        "drives": [drive("root", "/rootfs", true, true), drive("package", "/package", false, true), drive("scratch", "/scratch", false, false)],
        "machine-config": { "vcpu_count": 1, "mem_size_mib": t.memory_mb + GUEST_MB, "smt": false },
        "vsock": { "guest_cid": 3, "uds_path": "/v.sock" },
        "entropy": {},
    })
}
pub const KERNEL_ARGS: &str = "reboot=k panic=1 pci=off 8250.nr_uarts=0 quiet loglevel=0 random.trust_cpu=on i8042.noaux i8042.nomux i8042.dumbkbd root=/dev/vda ro rootfstype=squashfs init=/sbin/agentut-init";

#[cfg(test)]
mod tests {
    use super::*;
    fn task() -> Task { Task { runtime: Runtime::Node, entry: "dist/index.js".into(), size: 1234, memory_mb: 512, disk_mb: 1024, now: 1_700_000_000 } }

    #[test]
    fn settings_survive_the_command_line() {
        let line = format!("{KERNEL_ARGS} {}", task().to_args()); assert_eq!(Task::from_args(&line), Some(task()));
        assert_eq!(Task::from_args("agentut.runtime=ruby agentut.entry=a agentut.size=1 agentut.memory=1 agentut.disk=1 agentut.now=1"), None);
    }
    #[test]
    fn an_entry_cannot_add_settings_or_leave_the_package() {
        for bad in ["", "/etc/passwd", "../x.js", "a/../b.js", "a b.js", "a.js init=/bin/sh", "a//b.js", "./a.js", "a\nb", "ä.js"] { assert!(!plain_path(bad), "{bad:?}"); }
        for good in ["index.js", "dist/index.js", "main.py", "a-b_c.1/x.js"] { assert!(plain_path(good), "{good:?}"); }
    }
    #[test]
    fn a_machine_has_no_network_and_one_writable_disk() {
        let m = machine(&task()); assert!(m.get("network-interfaces").is_none()); assert!(m.get("mmds-config").is_none());
        let writable: Vec<_> = m["drives"].as_array().unwrap().iter().filter(|d| d["is_read_only"] == false).map(|d| d["drive_id"].as_str().unwrap()).collect(); assert_eq!(writable, ["scratch"]);
        assert_eq!(m["machine-config"]["vcpu_count"], 1); assert_eq!(m["machine-config"]["mem_size_mib"], 512 + GUEST_MB);
    }
}
