//! The first process of the guest. It mounts the disks, unpacks the package, starts the agent without any rights,
//! carries its input and output to the host and switches the machine off. If the host goes away, the guest ends too.

use agentut_vm::{Note, Runtime, Task, DATA_PORT, MAX_STDERR, NOTE_PORT};
use std::ffi::CString;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Component, Path};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

const APP: &str = "/run/work/app";
const GROUPS: &str = "/run/work/groups";
const AGENT: &str = "/run/work/groups/agent";
const NOBODY: u32 = 65534;

fn main() {
    let result = start();
    if let Err(e) = &result { eprintln!("agentut-init: {e}"); if let Ok(mut n) = connect(NOTE_PORT) { let _ = say(&mut n, &Note::Error(e.to_string())); thread::sleep(std::time::Duration::from_millis(50)); } }
    off();
}
/// A restart is how a guest ends a Firecracker machine.
fn off() -> ! { unsafe { libc::sync(); libc::reboot(libc::LINUX_REBOOT_CMD_RESTART); } loop { thread::park(); } }

fn check(r: libc::c_int, what: &str) -> io::Result<()> { if r < 0 { let e = io::Error::last_os_error(); Err(io::Error::new(e.kind(), format!("{what}: {e}"))) } else { Ok(()) } }
fn mount(from: &str, to: &str, kind: &str, flags: libc::c_ulong, data: &str) -> io::Result<()> {
    fs::create_dir_all(to).ok(); let c = |s: &str| CString::new(s).unwrap(); let (a, b, k, d) = (c(from), c(to), c(kind), c(data));
    check(unsafe { libc::mount(a.as_ptr(), b.as_ptr(), k.as_ptr(), flags, d.as_ptr().cast()) }, &format!("mount {to}"))
}

fn start() -> io::Result<()> {
    let safe = libc::MS_NOSUID | libc::MS_NODEV | libc::MS_NOEXEC;
    mount("proc", "/proc", "proc", safe, "hidepid=2")?;
    let t = Task::from_args(&fs::read_to_string("/proc/cmdline")?).ok_or_else(|| io::Error::other("the settings are not readable"))?;
    let _ = mount("dev", "/dev", "devtmpfs", libc::MS_NOSUID | libc::MS_NOEXEC, "mode=0755");
    let now = libc::timeval { tv_sec: t.now as i64, tv_usec: 0 }; unsafe { libc::settimeofday(&now, std::ptr::null()); }
    for (k, v) in [("user/max_user_namespaces", "0"), ("kernel/unprivileged_bpf_disabled", "1"), ("kernel/io_uring_disabled", "2"), ("kernel/dmesg_restrict", "1"), ("kernel/kptr_restrict", "2"), ("kernel/perf_event_paranoid", "3"), ("vm/overcommit_memory", "0"), ("vm/panic_on_oom", "0")] { let _ = fs::write(format!("/proc/sys/{k}"), v); }
    mount("/dev/vdc", "/run/work", "ext4", libc::MS_NOSUID | libc::MS_NODEV | libc::MS_NOATIME, "")?;
    fs::create_dir_all(APP)?; fs::create_dir_all("/run/work/tmp")?; std::os::unix::fs::chown("/run/work/tmp", Some(NOBODY), Some(NOBODY))?;
    unpack(&t)?;
    // The agent lives in a group of its own with the promised memory, the rest of the machine stays for the system.
    mount("none", GROUPS, "cgroup2", safe, "")?; let _ = fs::write(format!("{GROUPS}/cgroup.subtree_control"), "+memory +pids"); fs::create_dir_all(AGENT)?;
    fs::write(format!("{AGENT}/memory.max"), (t.memory_mb << 20).to_string())?; let _ = fs::write(format!("{AGENT}/memory.oom.group"), "1"); let _ = fs::write(format!("{AGENT}/pids.max"), "128");
    unsafe { libc::mlockall(libc::MCL_CURRENT | libc::MCL_FUTURE); }
    mount(APP, "/app", "none", libc::MS_BIND, "")?; mount("none", "/app", "none", libc::MS_BIND | libc::MS_REMOUNT | libc::MS_RDONLY | libc::MS_NOSUID | libc::MS_NODEV, "")?;
    mount("/run/work/tmp", "/tmp", "none", libc::MS_BIND, "")?; // the rest of the disk stays closed: /run/work belongs to root
    fs::set_permissions("/run/work", std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    let data = connect(DATA_PORT)?; let note = Arc::new(Mutex::new(connect(NOTE_PORT)?));
    run(&t, data, note)
}

/// The package was checked by the launcher. The paths are checked again, because this code runs as root of the guest.
fn unpack(t: &Task) -> io::Result<()> {
    let disk = File::open("/dev/vdb")?.take(t.size); let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(disk)); let mut total = 0u64;
    for e in tar.entries()? {
        let mut e = e?; let path = e.path()?.into_owned(); if e.header().entry_type().is_dir() { continue; }
        if !e.header().entry_type().is_file() || !path.components().all(|c| matches!(c, Component::Normal(_))) { return Err(io::Error::other("a wrong path in the package")); }
        total += e.header().size()?; if total > 200 << 20 { return Err(io::Error::other("the package is too large")); }
        let mine = path.starts_with("node_modules/@agentut") || path.starts_with("agentut"); if mine { continue; } // the platform brings its own SDK
        let to = Path::new(APP).join(&path); fs::create_dir_all(to.parent().unwrap())?; let mut f = File::create(&to)?; io::copy(&mut e, &mut f)?;
    }
    let (from, to) = match t.runtime { Runtime::Node => ("/srv/sdk/sdk", "node_modules/@agentut/sdk"), Runtime::Python => ("/srv/sdk/sdk-python/agentut", "agentut") };
    copy(Path::new(from), &Path::new(APP).join(to))
}
fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?; for e in fs::read_dir(from)? { let e = e?; let to = to.join(e.file_name()); if e.file_type()?.is_dir() { copy(&e.path(), &to)?; } else { fs::copy(e.path(), to)?; } } Ok(())
}

fn connect(port: u32) -> io::Result<File> {
    unsafe {
        let fd = libc::socket(libc::AF_VSOCK, libc::SOCK_STREAM | libc::SOCK_CLOEXEC, 0); check(fd, "vsock")?; let fd = OwnedFd::from_raw_fd(fd);
        let mut a: libc::sockaddr_vm = std::mem::zeroed(); a.svm_family = libc::AF_VSOCK as _; a.svm_cid = libc::VMADDR_CID_HOST; a.svm_port = port;
        let mut last = None; for _ in 0..200 { if libc::connect(fd.as_raw_fd(), (&a as *const libc::sockaddr_vm).cast(), std::mem::size_of_val(&a) as _) == 0 { return Ok(File::from(fd)); } last = Some(io::Error::last_os_error()); thread::sleep(std::time::Duration::from_millis(5)); }
        Err(last.unwrap())
    }
}
fn say(to: &mut File, n: &Note) -> io::Result<()> { let mut l = serde_json::to_vec(n)?; l.push(b'\n'); to.write_all(&l) }

fn run(t: &Task, data: File, note: Arc<Mutex<File>>) -> io::Result<()> {
    let entry = format!("/app/{}", t.entry); let mut c = match t.runtime {
        Runtime::Node => { let mut c = Command::new("/usr/local/bin/node"); c.args([&format!("--max-old-space-size={}", t.memory_mb * 7 / 10), "--disable-proto=throw", "--no-addons", &entry]); c }
        Runtime::Python => { let mut c = Command::new("/usr/bin/python3"); c.args(["-B", "-u", "-s", &entry]); c }
    };
    c.env_clear().envs([("PATH", "/usr/local/bin:/usr/bin:/bin"), ("HOME", "/tmp"), ("LANG", "C.UTF-8"), ("AGENTUT", "1"), ("PYTHONPATH", "/app"), ("NODE_ENV", "production")]).current_dir("/tmp").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let fsize = t.disk_mb << 20;
    let group = File::options().write(true).open(format!("{AGENT}/cgroup.procs"))?;
    unsafe { c.pre_exec(move || {
        (&group).write_all(b"0")?; libc::setsid(); check(libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0), "no_new_privs")?;
        for cap in 0..64 { libc::prctl(libc::PR_CAPBSET_DROP, cap, 0, 0, 0); }
        for (what, v) in [(libc::RLIMIT_NPROC, 128), (libc::RLIMIT_NOFILE, 256), (libc::RLIMIT_CORE, 0), (libc::RLIMIT_FSIZE, fsize), (libc::RLIMIT_MEMLOCK, 65536)] { let l = libc::rlimit { rlim_cur: v, rlim_max: v }; check(libc::setrlimit(what as _, &l), "limits")?; }
        let _ = fs::write("/proc/self/oom_score_adj", "1000"); // under pressure the agent ends first, never the first process
        check(libc::setgroups(0, std::ptr::null()), "groups")?; check(libc::setresgid(NOBODY, NOBODY, NOBODY), "group")?; check(libc::setresuid(NOBODY, NOBODY, NOBODY), "user")
    }); }
    let mut child = c.spawn().map_err(|e| io::Error::other(format!("the agent did not start: {e}")))?; let pid = child.id() as i32;
    let mut input = child.stdin.take().unwrap(); let mut from_host = data.try_clone()?;
    // The host closes its side only when the task is over or the launcher has died. In both cases nothing is left to do here.
    thread::spawn(move || { let mut b = [0u8; 65536]; loop { match from_host.read(&mut b) { Ok(0) | Err(_) => off(), Ok(n) => if input.write_all(&b[..n]).is_err() { let mut rest = [0u8; 4096]; while matches!(from_host.read(&mut rest), Ok(n) if n > 0) {} off() } } } });
    let mut out = child.stdout.take().unwrap(); let mut to_host = data; let mut err = child.stderr.take().unwrap(); let n2 = note.clone();
    let a = thread::spawn(move || io::copy(&mut out, &mut to_host).unwrap_or(0));
    let b = thread::spawn(move || { let mut b = [0u8; 4096]; let mut sent = 0; while let Ok(n) = err.read(&mut b) { if n == 0 { break; } if sent < MAX_STDERR { sent += n; let _ = say(&mut n2.lock().unwrap(), &Note::Stderr(String::from_utf8_lossy(&b[..n]).into_owned())); } } });
    // Without swap a full machine reads its programs from the disk again and again instead of ending the task, so the
    // limit is also watched from outside.
    let full = Arc::new(AtomicBool::new(false)); let f2 = full.clone(); let limit = (t.memory_mb << 20) / 100 * 95;
    thread::spawn(move || loop { thread::sleep(std::time::Duration::from_millis(50)); if anon() > limit { f2.store(true, Ordering::SeqCst); let _ = fs::write(format!("{AGENT}/cgroup.kill"), "1"); return; } });
    let mut status = 0; let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    loop { let mut u: libc::rusage = unsafe { std::mem::zeroed() }; let mut s = 0; let got = unsafe { libc::wait4(-1, &mut s, 0, &mut u) }; if got == pid { status = s; usage = u; break; } if got < 0 && io::Error::last_os_error().raw_os_error() != Some(libc::EINTR) { break; } }
    unsafe { libc::kill(-1, libc::SIGKILL); } // helpers the agent has left behind keep its output open
    let bytes = a.join().unwrap_or(0); let _ = b.join(); let s = std::process::ExitStatus::from_raw(status); let time = |t: libc::timeval| (t.tv_sec * 1000 + t.tv_usec / 1000) as u64;
    say(&mut note.lock().unwrap(), &Note::Exit { code: s.code().unwrap_or_else(|| 128 + s.signal().unwrap_or(0)), oom: full.load(Ordering::SeqCst) || oom_kills() > 0, peak_mb: number("memory.peak").map_or(usage.ru_maxrss as u64 / 1024, |b| b >> 20), cpu_ms: time(usage.ru_utime) + time(usage.ru_stime), bytes })?;
    // The host reads the last line and closes the connection, which switches this machine off. Two seconds are enough for that.
    thread::sleep(std::time::Duration::from_secs(2)); Ok(())
}
fn line(file: &str, key: &str) -> u64 { fs::read_to_string(format!("{AGENT}/{file}")).ok().and_then(|s| s.lines().find_map(|l| l.strip_prefix(key)).and_then(|x| x.trim().parse().ok())).unwrap_or(0) }
fn number(file: &str) -> Option<u64> { fs::read_to_string(format!("{AGENT}/{file}")).ok()?.trim().parse().ok() }
fn anon() -> u64 { line("memory.stat", "anon ") + line("memory.stat", "shmem ") }
fn oom_kills() -> u64 { line("memory.events", "oom_kill ") }
