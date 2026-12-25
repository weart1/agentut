//! The signature of the program itself. A build with a wrong one doesn’t start, and an update with a wrong one is not installed.
use std::path::Path;

/// Set in the release build. A build for work has no signature, so there is nothing to compare.
const TEAM: Option<&str> = option_env!("AGENTUT_TEAM_ID");

#[cfg(target_os = "macos")]
fn rule() -> Option<security_framework::os::macos::code_signing::SecRequirement> { format!("anchor apple generic and identifier \"com.digitaldemons.agentut\" and certificate leaf[subject.OU] = \"{}\"", TEAM?).parse().ok() }
#[cfg(target_os = "macos")]
pub fn this_app() -> bool { use security_framework::os::macos::code_signing::{Flags, SecCode}; if TEAM.is_none() { return true; } rule().is_some_and(|r| SecCode::for_self(Flags::NONE).and_then(|c| c.check_validity(Flags::NONE, &r)).is_ok()) }
/// Checks every file inside the bundle.
#[cfg(target_os = "macos")]
pub fn file(p: &Path) -> bool {
    use core_foundation::url::CFURL; use security_framework::os::macos::code_signing::{Flags, SecStaticCode}; if TEAM.is_none() { return cfg!(debug_assertions); }
    rule().zip(CFURL::from_path(p, true)).is_some_and(|(r, u)| SecStaticCode::from_path(&u, Flags::NONE).and_then(|c| c.check_validity(Flags::CHECK_ALL_ARCHITECTURES | Flags::CHECK_NESTED_CODE | Flags::STRICT_VALIDATE, &r)).is_ok())
}
#[cfg(target_os = "macos")]
pub fn refuse() { let _ = std::process::Command::new("/usr/bin/osascript").args(["-e", "display alert \"Agentut can’t be opened\" message \"This copy was changed after Digital Demons LLC signed it. Delete it and download the app from agentut.com.\" as critical"]).status(); }

#[cfg(windows)]
pub fn this_app() -> bool { TEAM.is_none() || std::env::current_exe().is_ok_and(|p| file(&p)) }
/// The file has a right signature and the name in the certificate is ours.
#[cfg(windows)]
pub fn file(p: &Path) -> bool {
    use windows::{core::{HSTRING, PCWSTR}, Win32::{Foundation::HWND, Security::{Cryptography::{CertGetNameStringW, CERT_NAME_SIMPLE_DISPLAY_TYPE}, WinTrust::*}}}; if TEAM.is_none() { return cfg!(debug_assertions); }
    let name = HSTRING::from(p.as_os_str()); let mut f = WINTRUST_FILE_INFO { cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32, pcwszFilePath: PCWSTR(name.as_ptr()), ..Default::default() };
    let mut d = WINTRUST_DATA { cbStruct: size_of::<WINTRUST_DATA>() as u32, dwUIChoice: WTD_UI_NONE, fdwRevocationChecks: WTD_REVOKE_WHOLECHAIN, dwUnionChoice: WTD_CHOICE_FILE, dwStateAction: WTD_STATEACTION_VERIFY, dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL, Anonymous: WINTRUST_DATA_0 { pFile: &mut f }, ..Default::default() }; let mut act = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    unsafe {
        let right = WinVerifyTrust(HWND::default(), &mut act, &mut d as *mut _ as _) == 0;
        let who = (|| { let s = WTHelperGetProvSignerFromChain(WTHelperProvDataFromStateData(d.hWVTStateData), 0, false, 0).as_ref()?; let c = s.pasCertChain.as_ref()?.pCert; let mut b = [0u16; 256]; let n = CertGetNameStringW(c, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, None, Some(&mut b)); Some(String::from_utf16_lossy(&b[..(n as usize).saturating_sub(1)])) })();
        d.dwStateAction = WTD_STATEACTION_CLOSE; WinVerifyTrust(HWND::default(), &mut act, &mut d as *mut _ as _); right && who.as_deref() == Some(agentut_core::PUBLISHER)
    }
}
#[cfg(windows)]
pub fn refuse() { use windows::{core::w, Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR}}; unsafe { MessageBoxW(None, w!("This copy was changed after Digital Demons LLC signed it. Remove it and download the app from agentut.com."), w!("Agentut can’t be opened"), MB_ICONERROR); } }

#[cfg(target_os = "linux")]
pub fn this_app() -> bool { true }
#[cfg(target_os = "linux")]
#[allow(dead_code)]
pub fn file(_: &Path) -> bool { let _ = TEAM; false }
#[cfg(target_os = "linux")]
pub fn refuse() {}
