//! D-09. Puts a checked update in place and brings the previous version back when the new one doesn’t start twice.
//! The core has already checked the signature of the release and that the version is not older than this one.
use agentut_core::{fail, update::{Guard, Start}, Fail, Res, VERSION};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

/// Each start of a new version counts as failed until its window has shown the first picture.
pub fn starting(dir: &Path) {
    let mut g = Guard::load(dir); if g.installing.is_none() { return; } let s = g.starting(VERSION); let _ = g.save(dir);
    if let Start::GoBack(b) = s { if go_back(&b).is_ok() { std::process::exit(0); } }
}
#[allow(dead_code)]
fn no(m: &str) -> Fail { fail("update", m) }
#[allow(dead_code)]
fn updates() -> PathBuf { crate::app::data_dir().join("updates") }
/// Two attempts, up to a minute each. The core writes that the version works right after the first picture.
#[allow(dead_code)]
fn follow(open: impl Fn() -> bool, back: impl Fn(&Path) -> Res<()>) {
    for _ in 0..agentut_core::update::TRIES { open(); for _ in 0..120 { std::thread::sleep(std::time::Duration::from_millis(500)); if Guard::load(&updates()).installing.is_none() { return; } } }
    let mut g = Guard::load(&updates()); let (Some(v), Some(b)) = (g.installing.take(), g.backup.clone()) else { return }; g.bad.push(v.clone()); g.came_back = Some(v); g.tries = 0; let _ = g.save(&updates()); if back(&b).is_ok() { open(); }
}

#[cfg(target_os = "macos")]
mod here {
    use super::*; use std::{fs, process::Command};
    fn bundle() -> Res<PathBuf> { std::env::current_exe()?.ancestors().find(|a| a.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf).ok_or_else(|| no("This copy of the app can’t update itself")) }
    fn copy(from: &Path, to: &Path) -> Res<()> { if to.exists() { fs::remove_dir_all(to)?; } if let Some(p) = to.parent() { fs::create_dir_all(p)?; } if Command::new("/usr/bin/ditto").arg(from).arg(to).status()?.success() { Ok(()) } else { Err(no("The app can’t be copied. Check the free space on the disk")) } }
    /// Renames inside one folder, so there is no moment without a whole app for long.
    fn swap(new: &Path, app: &Path) -> Res<()> { let old = app.with_extension("old"); if old.exists() { fs::remove_dir_all(&old)?; } fs::rename(app, &old)?; if let Err(e) = fs::rename(new, app) { let _ = fs::rename(&old, app); return Err(e.into()); } let _ = fs::remove_dir_all(old); Ok(()) }
    pub fn install(app: &AppHandle, file: &Path, version: &str) -> Res<()> {
        let at = bundle()?; let near = at.parent().ok_or_else(|| no("This copy of the app can’t update itself"))?.join(format!(".agentut-{version}")); if near.exists() { fs::remove_dir_all(&near)?; }
        fs::create_dir(&near).map_err(|_| no("The app can’t change its own folder. Move Agentut to Applications, or ask the administrator of this computer"))?;
        let r = (|| -> Res<()> {
            tar::Archive::new(flate2::read::GzDecoder::new(fs::File::open(file)?)).unpack(&near)?; let new = near.join("Agentut.app"); if !crate::seal::file(&new) { return Err(no("The signature of the update is wrong, so it was not installed")); }
            let keep = updates().join("previous/Agentut.app"); copy(&at, &keep)?; let mut g = Guard::load(&updates()); g.begin(VERSION, version, keep.clone()); g.save(&updates())?; swap(&new, &at)?;
            Command::new(keep.join("Contents/MacOS/agentut")).arg("--after-update").arg(std::process::id().to_string()).arg(&at).spawn()?; Ok(())
        })(); let _ = fs::remove_dir_all(&near); r?; app.exit(0); Ok(())
    }
    pub fn back(keep: &Path, at: &Path) -> Res<()> { if !crate::seal::file(keep) { return Err(no("The copy of the previous version was changed")); } let near = at.with_extension("back"); copy(keep, &near)?; swap(&near, at) }
    pub fn go_back(keep: &Path) -> Res<()> { let at = bundle()?; back(keep, &at)?; Command::new("/usr/bin/open").arg("-n").arg(&at).spawn()?; Ok(()) }
    pub fn watch(a: &[String]) {
        let [pid, at, ..] = a else { return }; let at = PathBuf::from(at); for _ in 0..120 { if !Command::new("/bin/kill").args(["-0", pid]).status().is_ok_and(|s| s.success()) { break; } std::thread::sleep(std::time::Duration::from_millis(500)); }
        follow(|| Command::new("/usr/bin/open").arg("-n").arg(&at).status().is_ok_and(|s| s.success()), |b| back(b, &at));
    }
}
#[cfg(windows)]
mod here {
    use super::*; use std::{fs, process::Command}; use windows::{core::{w, HSTRING, PCWSTR}, Win32::{Foundation::CloseHandle, System::Threading::*, UI::{Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW}, WindowsAndMessaging::SW_HIDE}}};
    fn dir() -> Res<PathBuf> { Ok(std::env::current_exe()?.parent().ok_or_else(|| no("This copy of the app can’t update itself"))?.to_path_buf()) }
    fn copy(from: &Path, to: &Path) -> Res<()> { fs::create_dir_all(to)?; for e in fs::read_dir(from)? { let e = e?; let t = to.join(e.file_name()); if e.file_type()?.is_dir() { copy(&e.path(), &t)?; } else { fs::copy(e.path(), t)?; } } Ok(()) }
    /// Starts a program and waits for it. With `admin` Windows asks the person and shows our name from the signature.
    fn run(exe: &Path, args: &str, admin: bool) -> bool {
        let (f, a) = (HSTRING::from(exe.as_os_str()), HSTRING::from(args)); let mut i = SHELLEXECUTEINFOW { cbSize: size_of::<SHELLEXECUTEINFOW>() as u32, fMask: SEE_MASK_NOCLOSEPROCESS, lpVerb: if admin { w!("runas") } else { w!("open") }, lpFile: PCWSTR(f.as_ptr()), lpParameters: PCWSTR(a.as_ptr()), nShow: SW_HIDE.0, ..Default::default() };
        unsafe { if ShellExecuteExW(&mut i).is_err() || i.hProcess.is_invalid() { return false; } WaitForSingleObject(i.hProcess, 600_000); let mut c = 1; let _ = GetExitCodeProcess(i.hProcess, &mut c); let _ = CloseHandle(i.hProcess); c == 0 }
    }
    pub fn install(app: &AppHandle, file: &Path, version: &str) -> Res<()> {
        let setup = updates().join(format!("agentut-{version}-setup.exe")); fs::copy(file, &setup)?; if !crate::seal::file(&setup) { let _ = fs::remove_file(&setup); return Err(no("The signature of the update is wrong, so it was not installed")); }
        let keep = updates().join("previous"); if keep.exists() { fs::remove_dir_all(&keep)?; } copy(&dir()?, &keep)?; let mut g = Guard::load(&updates()); g.begin(VERSION, version, keep.clone()); g.save(&updates())?;
        Command::new(keep.join("agentut.exe")).arg("--after-update").arg(std::process::id().to_string()).arg(dir()?).arg(&setup).spawn()?; app.exit(0); Ok(())
    }
    pub fn go_back(keep: &Path) -> Res<()> { let to = dir()?; let was = keep.join("agentut.exe"); if !crate::seal::file(&was) { return Err(no("The copy of the previous version was changed")); } Command::new(&was).arg("--after-update").arg(std::process::id().to_string()).arg(&to).spawn()?; Ok(()) }
    fn back(keep: &Path, to: &Path) -> Res<()> { if run(&keep.join("agentut.exe"), &format!("--put-back \"{}\" \"{}\"", keep.display(), to.display()), true) { Ok(()) } else { Err(no("The previous version didn’t return")) } }
    pub fn watch(a: &[String]) {
        let [pid, to, rest @ ..] = a else { return }; let to = PathBuf::from(to); let exe = to.join("agentut.exe"); if let Ok(p) = pid.parse() { unsafe { if let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, p) { WaitForSingleObject(h, 60_000); let _ = CloseHandle(h); } } } let open = || Command::new(&exe).spawn().is_ok();
        let Some(setup) = rest.first() else { let g = Guard::load(&updates()); if let Some(k) = g.backup { let _ = back(&k, &to); } open(); return; };
        // The person may refuse the question of Windows. Then the version that worked goes on, and the update is offered again.
        if run(Path::new(setup), "/S /UPDATE", false) { follow(open, |b| back(b, &to)); } else { let mut g = Guard::load(&updates()); g.installing = None; let _ = g.save(&updates()); open(); } let _ = fs::remove_file(setup);
    }
    /// Works with the rights of an administrator, so it believes only files with our signature, and checks them after they are out of reach.
    pub fn put_back(a: &[String]) {
        let ok = (|| -> Res<()> { let [from, to, ..] = a else { return Err(no("No folder")) }; let (from, to) = (Path::new(from), Path::new(to)); if std::env::var_os("ProgramFiles").is_none_or(|p| !to.starts_with(p)) { return Err(no("Not our folder")); }
            let t = to.join("agentut.exe.back"); fs::copy(from.join("agentut.exe"), &t)?; if !crate::seal::file(&t) { let _ = fs::remove_file(&t); return Err(no("The copy of the previous version was changed")); } let exe = to.join("agentut.exe"); let old = to.join("agentut.exe.old"); let _ = fs::remove_file(&old); fs::rename(&exe, &old)?; fs::rename(&t, &exe)?; let _ = fs::remove_file(&old); Ok(()) })();
        std::process::exit(if ok.is_ok() { 0 } else { 1 });
    }
}
#[cfg(target_os = "linux")]
mod here {
    use super::*;
    pub fn install(_: &AppHandle, _: &Path, _: &str) -> Res<()> { Err(no("Updates are installed on macOS and Windows")) }
    pub fn go_back(_: &Path) -> Res<()> { Err(no("Updates are installed on macOS and Windows")) }
    pub fn watch(_: &[String]) {}
}
pub use here::{install, watch};
#[cfg(windows)]
pub use here::put_back;
use here::go_back;
