//! The walls around the process of a local agent. The agent is a WebAssembly module and can only ask the app;
//! this is the second wall, in case somebody breaks out of the module: no files, no network, no other programs.
use crate::{fail, Fail, Res};
use std::fs::File;
use std::path::Path;

/// A running process of an agent with the two pipes that are its only way out.
pub struct Child { pub input: File, pub output: File, pub pid: u32, inner: Inner }
fn cannot() -> Fail { fail("isolation", "This computer couldn’t close the agent off from the system, so the agent doesn’t start") }

#[cfg(unix)]
type Inner = std::process::Child;
#[cfg(unix)]
impl Child {
    pub fn start(exe: &Path, args: &[&str]) -> Res<Self> {
        use std::os::fd::OwnedFd; use std::process::{Command, Stdio};
        let mut c = Command::new(exe).args(args).env_clear().current_dir("/").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|_| cannot())?;
        let input = File::from(OwnedFd::from(c.stdin.take().ok_or_else(cannot)?)); let output = File::from(OwnedFd::from(c.stdout.take().ok_or_else(cannot)?));
        Ok(Self { input, output, pid: c.id(), inner: c })
    }
    pub fn kill(&mut self) { let _ = self.inner.kill(); let _ = self.inner.wait(); }
}

/// Called inside the process after the module was received and before one line of it runs.
#[cfg(target_os = "macos")]
pub fn lock() -> Res<()> {
    use std::ffi::{c_char, c_int, CString};
    extern "C" { fn sandbox_init(profile: *const c_char, flags: u64, error: *mut *mut c_char) -> c_int; }
    let p = CString::new("(version 1)(deny default)").map_err(|_| cannot())?; let mut e: *mut c_char = std::ptr::null_mut();
    // SAFETY: the profile is a valid text and the system only writes the address of its message.
    if unsafe { sandbox_init(p.as_ptr(), 0, &mut e) } == 0 { Ok(()) } else { Err(cannot()) }
}
#[cfg(target_os = "linux")]
pub fn lock() -> Res<()> {
    use landlock::{Access, AccessFs, AccessNet, Compatible, CompatLevel, Ruleset, RulesetAttr, RulesetCreatedAttr, ABI};
    // Everything is handled and nothing is allowed. Old kernels without this wall still have the module itself.
    let r = Ruleset::default().set_compatibility(CompatLevel::BestEffort).handle_access(AccessFs::from_all(ABI::V5)).and_then(|r| r.handle_access(AccessNet::from_all(ABI::V5))).and_then(|r| r.create()).and_then(|r| r.no_new_privs(true).restrict_self());
    r.map(|_| ()).map_err(|_| cannot())
}
/// On Windows the walls stand before the process starts: see `start`.
#[cfg(windows)]
pub fn lock() -> Res<()> { Ok(()) }

#[cfg(windows)]
pub struct Inner { process: windows::Win32::Foundation::HANDLE, job: windows::Win32::Foundation::HANDLE }
// SAFETY: handles of the kernel may be used from any thread.
#[cfg(windows)]
unsafe impl Send for Inner {}
#[cfg(windows)]
impl Child {
    /// An AppContainer without any capability: it sees no files of the person and has no network. A job on top
    /// limits the memory, forbids child processes and ends the agent together with the app.
    pub fn start(exe: &Path, args: &[&str]) -> Res<Self> { win::start(exe, args).map_err(|_| cannot()) }
    pub fn kill(&mut self) { unsafe { let _ = windows::Win32::System::Threading::TerminateProcess(self.inner.process, 1); } }
}
#[cfg(windows)]
impl Drop for Inner { fn drop(&mut self) { unsafe { let _ = windows::Win32::Foundation::CloseHandle(self.job); let _ = windows::Win32::Foundation::CloseHandle(self.process); } } }
#[cfg(windows)]
mod win {
    use super::{Child, Inner};
    use std::fs::File;
    use std::os::windows::{ffi::OsStrExt, io::FromRawHandle};
    use std::path::Path;
    use windows::core::{Result, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, SetHandleInformation, HANDLE, HANDLE_FLAGS, HANDLE_FLAG_INHERIT};
    use windows::Win32::Security::Isolation::{CreateAppContainerProfile, DeriveAppContainerSidFromAppContainerName};
    use windows::Win32::Security::{FreeSid, SECURITY_ATTRIBUTES, SECURITY_CAPABILITIES};
    use windows::Win32::System::JobObjects::*;
    use windows::Win32::System::Pipes::CreatePipe;
    use windows::Win32::System::Threading::*;

    pub fn start(exe: &Path, args: &[&str]) -> Result<Child> {
        unsafe {
            let name = HSTRING::from("DigitalDemons.Agentut.LocalAgent");
            let sid = CreateAppContainerProfile(&name, &name, &HSTRING::from("One local agent of Agentut"), None).or_else(|_| DeriveAppContainerSidFromAppContainerName(&name))?;
            let caps = SECURITY_CAPABILITIES { AppContainerSid: sid, ..Default::default() };
            let sa = SECURITY_ATTRIBUTES { nLength: size_of::<SECURITY_ATTRIBUTES>() as u32, bInheritHandle: true.into(), ..Default::default() };
            let (mut ir, mut iw, mut or, mut ow) = (HANDLE::default(), HANDLE::default(), HANDLE::default(), HANDLE::default());
            CreatePipe(&mut ir, &mut iw, Some(&sa), 0)?; CreatePipe(&mut or, &mut ow, Some(&sa), 0)?;
            for h in [iw, or] { SetHandleInformation(h, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0))?; }
            let mut size = 0; let _ = InitializeProcThreadAttributeList(None, 2, None, &mut size); let mut buf = vec![0u8; size]; let list = LPPROC_THREAD_ATTRIBUTE_LIST(buf.as_mut_ptr() as _);
            InitializeProcThreadAttributeList(Some(list), 2, None, &mut size)?;
            UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize, Some(&caps as *const _ as _), size_of::<SECURITY_CAPABILITIES>(), None, None)?;
            // Only these two handles go to the agent, whatever else the app has open.
            let give = [ir, ow]; UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize, Some(give.as_ptr() as _), size_of_val(&give), None, None)?;
            let mut si = STARTUPINFOEXW::default(); si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32; si.StartupInfo.dwFlags = STARTF_USESTDHANDLES; si.StartupInfo.hStdInput = ir; si.StartupInfo.hStdOutput = ow; si.lpAttributeList = list;
            let mut line: Vec<u16> = std::iter::once('"' as u16).chain(exe.as_os_str().encode_wide()).chain("\"".encode_utf16()).chain(args.iter().flat_map(|a| format!(" {a}").encode_utf16().collect::<Vec<_>>())).chain(Some(0)).collect();
            let mut pi = PROCESS_INFORMATION::default(); let empty: [u16; 2] = [0, 0];
            let made = CreateProcessW(PCWSTR::null(), Some(PWSTR(line.as_mut_ptr())), None, None, true, EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT, Some(empty.as_ptr() as _), None, &si.StartupInfo, &mut pi);
            DeleteProcThreadAttributeList(list); let _ = CloseHandle(ir); let _ = CloseHandle(ow); FreeSid(sid); made?;
            let job = CreateJobObjectW(None, None)?; let mut l = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            l.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_PROCESS_MEMORY; l.BasicLimitInformation.ActiveProcessLimit = 1; l.ProcessMemoryLimit = 512 << 20;
            let r = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &l as *const _ as _, size_of_val(&l) as u32).and_then(|_| AssignProcessToJobObject(job, pi.hProcess));
            if let Err(e) = r { let _ = TerminateProcess(pi.hProcess, 1); return Err(e); }
            ResumeThread(pi.hThread); let _ = CloseHandle(pi.hThread);
            Ok(Child { input: File::from_raw_handle(iw.0), output: File::from_raw_handle(or.0), pid: pi.dwProcessId, inner: Inner { process: pi.hProcess, job } })
        }
    }
}
