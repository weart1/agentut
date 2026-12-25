//! Starts one microVM for one task and stands between it and the platform.
//!
//! The file is owned by root and has the setuid bit (mode 4750, group of the workers): the jailer needs root to build
//! its walls. Two processes work here:
//!   * the front gives up all rights at once, then only copies lines between the worker and the guest;
//!   * the guard keeps root, starts the jailer and removes the machine when the front is gone, for any reason.
//! The worker can kill the front with a usual SIGKILL, and the guard notices it through a pipe.

#[cfg(not(feature = "emulator"))]
use agentut_vm::GUEST_MB;
use agentut_vm::{machine, plain_path, Note, Runtime, Task, DATA_PORT, EXIT_BROKEN, EXIT_MEMORY, EXIT_START, MAX_PACKAGE, MAX_STDERR, NOTE_PORT};
use sha2::{Digest, Sha256};
use std::fs::{self, File, Permissions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::fs::{chown, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{exit, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const HOME: &str = "/opt/agentut"; // firecracker, jailer, kernels and root file systems: written by root only
const JAILS: &str = "/srv/jailer";
const STATE: &str = "/var/lib/agentut-vm";
#[cfg(not(feature = "emulator"))]
const EMPTY_NET: &str = "/run/netns/agentut-none";
const FIRST_UID: u32 = 700_000;
const UIDS: u32 = 60_000;
const START_SECONDS: u64 = 20;
const LONGEST: Duration = Duration::from_secs(20 * 60); // the platform stops a task much earlier

struct Args { kernel: PathBuf, rootfs: PathBuf, task: Task, sha: String, fd: RawFd }
type Res<T> = Result<T, String>;
fn io_err(what: &str) -> impl Fn(io::Error) -> String + '_ { move |e| format!("{what}: {e}") }

fn args() -> Res<Args> {
    let mut a = std::env::args().skip(1); let mut m = std::collections::HashMap::new(); let mut closed = false;
    while let Some(k) = a.next() { if k == "--no-network" { closed = true; continue; } let v = a.next().ok_or(format!("{k} has no value"))?; if !["--kernel", "--rootfs", "--memory", "--cpus", "--disk", "--runtime", "--entry", "--package-sha256", "--package"].contains(&k.as_str()) || m.insert(k.clone(), v).is_some() { return Err(format!("{k} is not possible here")); } }
    if !closed { return Err("--no-network is required: a machine never has a network".into()); }
    let get = |k: &str| m.get(k).cloned().ok_or(format!("{k} is missing")); let number = |k: &str, from: u64, to: u64| get(k)?.parse::<u64>().ok().filter(|v| (from..=to).contains(v)).ok_or(format!("{k} has to be from {from} to {to}"));
    if get("--cpus")? != "1" { return Err("--cpus has to be 1".into()); }
    let sha = get("--package-sha256")?; if sha.len() != 64 || !sha.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()) { return Err("--package-sha256 is not a SHA-256".into()); }
    let entry = get("--entry")?; if !plain_path(&entry) { return Err("--entry is not a plain path".into()); }
    let fd = get("--package")?.strip_prefix("/dev/fd/").and_then(|x| x.parse::<RawFd>().ok()).filter(|x| (3..64).contains(x)).ok_or("--package has to be an open file, such as /dev/fd/3")?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
    let task = Task { runtime: Runtime::parse(&get("--runtime")?).ok_or("--runtime has to be node or python")?, entry, size: 0, memory_mb: number("--memory", 128, 4096)?, disk_mb: number("--disk", 64, 10_240)?, now };
    Ok(Args { kernel: image(&get("--kernel")?)?, rootfs: image(&get("--rootfs")?)?, task, sha, fd })
}
/// The worker chooses an image, but only among the files that root has put into /opt/agentut.
fn image(p: &str) -> Res<PathBuf> {
    let real = fs::canonicalize(p).map_err(io_err(p))?; let m = fs::metadata(&real).map_err(io_err(p))?;
    if cfg!(feature = "emulator") { return Ok(real); }
    if !real.starts_with(HOME) || m.uid() != 0 || m.mode() & 0o022 != 0 || !m.is_file() { return Err(format!("{p} is not an image of the platform")); } Ok(real)
}
fn random() -> Res<[u8; 12]> { let mut b = [0u8; 12]; File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).map_err(io_err("random"))?; Ok(b) }

#[cfg_attr(feature = "emulator", allow(dead_code))]
struct Jail { id: String, uid: u32, dir: PathBuf, root: PathBuf, slot: PathBuf, data: UnixListener, note: UnixListener }
impl Jail {
    fn build(a: &mut Args) -> Res<Self> {
        let mut raw = Vec::new(); unsafe { File::from_raw_fd(a.fd) }.take(MAX_PACKAGE + 1).read_to_end(&mut raw).map_err(io_err("package"))?;
        if raw.len() as u64 > MAX_PACKAGE { return Err("The package is too large".into()); }
        if format!("{:x}", Sha256::digest(&raw)) != a.sha { return Err("Package hash does not match".into()); }
        a.task.size = raw.len() as u64; raw.resize(raw.len().next_multiple_of(4096), 0);
        for d in [JAILS, STATE] { fs::create_dir_all(d).map_err(io_err(d))?; fs::set_permissions(d, Permissions::from_mode(0o711)).map_err(io_err(d))?; }
        // Every machine gets a user of its own, so a broken one can't touch its neighbours.
        let (uid, slot) = loop { let r = random()?; let uid = FIRST_UID + u32::from_le_bytes([r[0], r[1], r[2], r[3]]) % UIDS; let slot = Path::new(STATE).join(format!("uid-{uid}")); match fs::create_dir(&slot) { Ok(()) => break (uid, slot), Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue, Err(e) => return Err(format!("slot: {e}")) } };
        let id: String = random()?.iter().map(|b| format!("{b:02x}")).collect(); let dir = Path::new(JAILS).join("firecracker").join(&id); let root = dir.join("root");
        let made = (|| {
            fs::create_dir_all(&root).map_err(io_err("jail"))?; fs::set_permissions(&dir, Permissions::from_mode(0o711)).map_err(io_err("jail"))?;
            for (from, name) in [(&a.kernel, "kernel"), (&a.rootfs, "rootfs")] { let to = root.join(name); if fs::hard_link(from, &to).is_err() { fs::copy(from, &to).map_err(io_err(name))?; } }
            put(&root.join("package"), &raw)?; put(&root.join("vm.json"), machine(&a.task).to_string().as_bytes())?;
            scratch(a.task.disk_mb, &root.join("scratch"), uid)?;
            let listen = |port: u32| { let p = root.join(format!("v.sock_{port}")); let l = UnixListener::bind(&p).map_err(io_err("socket"))?; chown(&p, Some(uid), Some(uid)).and_then(|()| fs::set_permissions(&p, Permissions::from_mode(0o600))).map_err(io_err("socket"))?; l.set_nonblocking(true).map_err(io_err("socket"))?; Ok::<_, String>(l) };
            Ok((listen(DATA_PORT)?, listen(NOTE_PORT)?))
        })();
        match made { Ok((data, note)) => Ok(Self { id, uid, dir, root, slot, data, note }), Err(e) => { let _ = fs::remove_dir_all(&dir); let _ = fs::remove_dir(&slot); Err(e) } }
    }
    fn remove(&self) {
        for _ in 0..20 { if fs::remove_dir_all(&self.dir).is_ok() || !self.dir.exists() { break; } std::thread::sleep(Duration::from_millis(50)); }
        let _ = fs::remove_dir(Path::new("/sys/fs/cgroup/firecracker").join(&self.id)); let _ = fs::remove_dir(&self.slot);
    }
}
fn put(p: &Path, data: &[u8]) -> Res<()> { fs::OpenOptions::new().write(true).create_new(true).mode(0o444).open(p).and_then(|mut f| f.write_all(data)).map_err(io_err("jail file")) }
/// An empty disk is formatted once per size and copied without its holes, which takes a few milliseconds.
fn scratch(mb: u64, to: &Path, uid: u32) -> Res<()> {
    let ready = Path::new(STATE).join(format!("scratch-{mb}.ext4"));
    if !ready.exists() {
        let r = random()?; let new = Path::new(STATE).join(format!("new-{:02x}{:02x}{:02x}", r[0], r[1], r[2])); File::create(&new).and_then(|f| f.set_len(mb << 20)).map_err(io_err("scratch"))?;
        let ok = Command::new("/usr/sbin/mkfs.ext4").env_clear().args(["-q", "-F", "-m", "0", "-O", "^has_journal", "-E", "lazy_itable_init=1,nodiscard,root_owner=0:0"]).arg(&new).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(io_err("mkfs.ext4"))?;
        if !ok.success() { let _ = fs::remove_file(&new); return Err("The disk could not be formatted".into()); } fs::rename(&new, &ready).map_err(io_err("scratch"))?;
    }
    let ok = Command::new("/usr/bin/cp").env_clear().args(["--sparse=always", "--reflink=auto"]).arg(&ready).arg(to).stdin(Stdio::null()).status().map_err(io_err("cp"))?; if !ok.success() { return Err("The disk could not be copied".into()); }
    chown(to, Some(uid), Some(uid)).and_then(|()| fs::set_permissions(to, Permissions::from_mode(0o600))).map_err(io_err("scratch"))
}

fn pipe() -> Res<(OwnedFd, OwnedFd)> { let mut p = [0; 2]; if unsafe { libc::pipe2(p.as_mut_ptr(), libc::O_CLOEXEC) } < 0 { return Err("pipe".into()); } Ok(unsafe { (OwnedFd::from_raw_fd(p[0]), OwnedFd::from_raw_fd(p[1])) }) }
/// Waits until one of the files has news. Returns a flag for each.
fn wait(fds: &[RawFd], ms: i32) -> Vec<bool> { let mut p: Vec<_> = fds.iter().map(|fd| libc::pollfd { fd: *fd, events: libc::POLLIN, revents: 0 }).collect(); unsafe { libc::poll(p.as_mut_ptr(), p.len() as _, ms) }; p.iter().map(|x| x.revents != 0).collect() }

fn main() {
    if unsafe { libc::geteuid() } != 0 { eprintln!("agentut-vm has to be installed with the setuid bit, see docs/runbooks/sandbox.md"); exit(EXIT_START); }
    for (k, _) in std::env::vars_os() { if k != "AGENTUT_VM_DEBUG" { std::env::remove_var(k); } }
    unsafe { libc::umask(0o077); }
    let real = unsafe { (libc::getuid(), libc::getgid()) };
    let started = (|| { let mut a = args()?; let j = Jail::build(&mut a)?; let life = pipe()?; let bad = pipe()?; Ok::<_, String>((a, j, life, bad)) })();
    let (a, jail, (life_in, life_out), (bad_in, bad_out)) = match started { Ok(x) => x, Err(e) => { eprintln!("The sandbox did not start: {e}"); exit(EXIT_START); } };
    match unsafe { libc::fork() } {
        -1 => { jail.remove(); eprintln!("The sandbox did not start: fork"); exit(EXIT_START); }
        0 => { // the guard is not a child of the worker, so nothing that happens to the worker reaches it
            unsafe { libc::setsid(); if libc::fork() != 0 { libc::_exit(0); } } drop(life_out); let _ = std::env::set_current_dir("/");
            let null = File::options().read(true).write(true).open("/dev/null").expect("/dev/null"); for fd in 0..3 { unsafe { libc::dup2(null.as_raw_fd(), fd); } }
            if let Err(e) = guard(&a, &jail, &life_in) { let _ = File::from(bad_out).write_all(e.as_bytes()); } jail.remove(); exit(0);
        }
        first => { let mut s = 0; unsafe { libc::waitpid(first, &mut s, 0); } }
    }
    drop(life_in); drop(bad_out);
    unsafe { libc::setgroups(0, std::ptr::null()); if libc::setresgid(real.1, real.1, real.1) != 0 || libc::setresuid(real.0, real.0, real.0) != 0 { exit(EXIT_START); } libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL); libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0); }
    let code = front(&jail, File::from(bad_in)).unwrap_or_else(|e| { eprintln!("The sandbox did not start: {e}"); EXIT_START }); drop(life_out); exit(code);
}

// ---- the guard ----
fn guard(a: &Args, j: &Jail, life: &OwnedFd) -> Res<()> {
    let mut vm = launch(a, j)?; let end = Instant::now() + LONGEST;
    while !vm.over() { if wait(&[life.as_raw_fd()], 250)[0] || Instant::now() > end { break; } }
    let early = vm.over(); vm.kill(); if early { return Err("the machine stopped".into()); } Ok(())
}
#[cfg(not(feature = "emulator"))]
struct Vm(OwnedFd);
#[cfg(not(feature = "emulator"))]
impl Vm {
    fn over(&mut self) -> bool { wait(&[self.0.as_raw_fd()], 0)[0] }
    /// The first process of a PID namespace takes everything inside with it.
    fn kill(&mut self) { unsafe { libc::syscall(libc::SYS_pidfd_send_signal, self.0.as_raw_fd(), libc::SIGKILL, 0usize, 0); } wait(&[self.0.as_raw_fd()], 3000); }
}
#[cfg(not(feature = "emulator"))]
fn launch(a: &Args, j: &Jail) -> Res<Vm> {
    let memory = (a.task.memory_mb + GUEST_MB + 64) << 20; let uid = j.uid.to_string();
    let out = Command::new(format!("{HOME}/bin/jailer")).env_clear().args(["--id", &j.id, "--exec-file", &format!("{HOME}/bin/firecracker"), "--uid", &uid, "--gid", &uid, "--chroot-base-dir", JAILS, "--netns", EMPTY_NET, "--new-pid-ns", "--cgroup-version", "2",
        "--cgroup", &format!("memory.max={memory}"), "--cgroup", "memory.swap.max=0", "--cgroup", "cpu.max=100000 100000", "--cgroup", "pids.max=16", "--resource-limit", "no-file=64", "--resource-limit", &format!("fsize={}", a.task.disk_mb << 20), "--", "--no-api", "--config-file", "/vm.json", "--level", "Error"])
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).output().map_err(io_err("jailer"))?;
    if !out.status.success() { return Err(format!("the jailer refused: {}", String::from_utf8_lossy(&out.stderr).chars().take(500).collect::<String>())); }
    let pid: i32 = fs::read_to_string(j.root.join("firecracker.pid")).map_err(io_err("pid"))?.trim().parse().map_err(|_| "pid")?;
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) }; if fd < 0 { return Err("the machine stopped".into()); } Ok(Vm(unsafe { OwnedFd::from_raw_fd(fd as RawFd) }))
}
/// For hosts without KVM: the same files, sockets and guest, but QEMU counts every instruction. Never part of a release build.
#[cfg(feature = "emulator")]
struct Vm(Vec<std::process::Child>);
#[cfg(feature = "emulator")]
impl Vm {
    fn over(&mut self) -> bool { !matches!(self.0[1].try_wait(), Ok(None)) }
    fn kill(&mut self) { for c in &mut self.0 { let _ = c.kill(); let _ = c.wait(); } }
}
#[cfg(feature = "emulator")]
fn launch(a: &Args, j: &Jail) -> Res<Vm> {
    let r = j.root.display(); let log = File::create(format!("/tmp/agentut-vm-{}.log", j.id)).map_err(io_err("log"))?; let m = machine(&a.task); let mb = m["machine-config"]["mem_size_mib"].as_u64().unwrap();
    let bus = Command::new(std::env::var("AGENTUT_VM_DEBUG").unwrap_or("vhost-device-vsock".into())).args(["--vm", &format!("guest-cid=3,uds-path={r}/v.sock,socket={r}/vhost.sock")]).stdout(Stdio::null()).stderr(log.try_clone().unwrap()).spawn().map_err(io_err("vhost-device-vsock"))?;
    for _ in 0..100 { if j.root.join("vhost.sock").exists() { break; } std::thread::sleep(Duration::from_millis(20)); }
    let line = m["boot-source"]["boot_args"].as_str().unwrap().replace("8250.nr_uarts=0 quiet loglevel=0", "console=ttyS0").replace("reboot=k", "reboot=t no_timer_check tsc_early_khz=1000000 lpj=1000000"); // without them the emulated kernel sometimes waits for its clock forever
    let drive = |id: &str, ro: &str| ["-drive".to_string(), format!("id={id},file={r}/{id},format=raw,if=none,readonly={ro}"), "-device".into(), format!("virtio-blk-device,drive={id}")];
    let q = Command::new("/usr/bin/qemu-system-x86_64").args(["-M", "microvm,acpi=on,rtc=on,memory-backend=mem", "-accel", "tcg", "-cpu", "max", "-m", &mb.to_string(), "-smp", "1", "-nodefaults", "-no-user-config", "-display", "none", "-serial", "stdio", "-no-reboot", "-object", &format!("memory-backend-memfd,id=mem,size={mb}M,share=on"), "-kernel", &format!("{r}/kernel"), "-append", &line])
        .args(drive("rootfs", "on")).args(drive("package", "on")).args(drive("scratch", "off")).args(["-chardev", &format!("socket,id=bus,path={r}/vhost.sock"), "-device", "vhost-user-vsock-device,chardev=bus", "-device", "virtio-rng-device"]).stdin(Stdio::null()).stdout(log.try_clone().unwrap()).stderr(log).spawn().map_err(io_err("qemu"))?;
    Ok(Vm(vec![bus, q]))
}

// ---- the front ----
fn front(j: &Jail, mut bad: File) -> Res<i32> {
    let wait_seconds = if cfg!(feature = "emulator") { START_SECONDS * 12 } else { START_SECONDS }; let end = Instant::now() + Duration::from_secs(wait_seconds); let (mut data, mut note): (Option<UnixStream>, Option<UnixStream>) = (None, None);
    while data.is_none() || note.is_none() {
        let told = note.as_ref().map_or(-1, |n| n.as_raw_fd()); let now = wait(&[j.data.as_raw_fd(), j.note.as_raw_fd(), bad.as_raw_fd(), told], 200);
        if now[0] && data.is_none() { data = j.data.accept().ok().map(|x| x.0); } if now[1] && note.is_none() { note = j.note.accept().ok().map(|x| x.0); }
        // The two connections may arrive in any order. A message without the first one means that the guest could not begin.
        if let (true, None, Some(n)) = (now[3], &data, &note) { n.set_nonblocking(false).ok(); let mut l = String::new(); let _ = BufReader::new(n.take(65_536)).read_line(&mut l); return Err(match serde_json::from_str(&l) { Ok(Note::Error(e)) => e.chars().take(500).collect(), _ => "the guest did not answer".into() }); }
        if now[2] { let mut e = String::new(); let _ = bad.read_to_string(&mut e); return Err(if e.is_empty() { "the machine stopped".into() } else { e }); }
        if Instant::now() > end { return Err(format!("no answer from the guest in {wait_seconds} seconds")); }
    }
    let (data, note) = (data.unwrap(), note.unwrap()); for s in [&data, &note] { s.set_nonblocking(false).map_err(io_err("socket"))?; }
    let mut to_guest = data.try_clone().map_err(io_err("socket"))?; std::thread::spawn(move || { let _ = io::copy(&mut io::stdin().lock(), &mut to_guest); });
    let copied = Arc::new(AtomicU64::new(0)); let c2 = copied.clone(); let mut from_guest = data;
    std::thread::spawn(move || { let mut out = io::stdout().lock(); let mut b = vec![0u8; 65536]; while let Ok(n) = from_guest.read(&mut b) { if n == 0 || out.write_all(&b[..n]).and_then(|()| out.flush()).is_err() { break; } c2.fetch_add(n as u64, Ordering::SeqCst); } });
    // Everything the guest says is data of a stranger: each line and the whole text have limits.
    let mut lines = BufReader::new(note); let mut left = MAX_STDERR;
    loop {
        let mut l = Vec::new(); let n = (&mut lines).take(131_072).read_until(b'\n', &mut l).unwrap_or(0); if n == 0 { return Ok(EXIT_BROKEN); }
        match serde_json::from_slice(&l) {
            Ok(Note::Stderr(s)) => { let s: String = s.chars().take(left).collect(); left -= s.chars().count(); let _ = io::stderr().write_all(s.as_bytes()); }
            Ok(Note::Error(e)) => return Err(e.chars().take(500).collect()),
            Ok(Note::Exit { code, oom, peak_mb, cpu_ms, bytes }) => {
                let end = Instant::now() + Duration::from_secs(5); while copied.load(Ordering::SeqCst) < bytes && Instant::now() < end { std::thread::sleep(Duration::from_millis(2)); }
                eprintln!("\nagentut-vm {}", serde_json::json!({ "peak_mb": peak_mb.min(65_536), "cpu_ms": cpu_ms.min(86_400_000), "oom": oom })); return Ok(if oom { EXIT_MEMORY } else { code.clamp(0, 255) });
            }
            Err(_) => return Ok(EXIT_BROKEN),
        }
    }
}
