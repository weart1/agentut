//! Touch ID or the password on a Mac, Windows Hello on Windows. The core signs with the key of the computer only after this.
use agentut_core::{fail, Fail, Res};
use tauri::AppHandle;

/// There is no sensor and no password: the window asks for a code from the email instead.
fn other_way() -> Fail { fail("confirm_email", "Confirm it’s you with a code from the email") }
#[cfg(any(windows, target_os = "macos"))]
fn no() -> Fail { fail("cancelled", "You didn’t confirm this action") }

#[cfg(target_os = "macos")]
pub fn ask(_: &AppHandle, reason: &str) -> Res<()> {
    use block2::RcBlock; use objc2::runtime::Bool; use objc2_foundation::{NSError, NSString}; use objc2_local_authentication::{LAContext, LAPolicy};
    let c = unsafe { LAContext::new() }; let p = LAPolicy::DeviceOwnerAuthentication; if unsafe { c.canEvaluatePolicy_error(p) }.is_err() { return Err(other_way()); }
    let (tx, rx) = std::sync::mpsc::channel(); let done = RcBlock::new(move |ok: Bool, _: *mut NSError| { let _ = tx.send(ok.as_bool()); });
    // The system writes “Agentut is trying to …”, so the reason starts with a small letter.
    let mut r = reason.chars(); let text: String = r.next().map(|x| x.to_lowercase().chain(r).collect()).unwrap_or_default(); unsafe { c.evaluatePolicy_localizedReason_reply(p, &NSString::from_str(&text), &done) };
    if rx.recv_timeout(std::time::Duration::from_secs(120)).unwrap_or(false) { Ok(()) } else { Err(no()) }
}
#[cfg(windows)]
pub fn ask(app: &AppHandle, reason: &str) -> Res<()> {
    use tauri::Manager; use windows::{core::{factory, HSTRING}, Security::Credentials::UI::{UserConsentVerificationResult as Answer, UserConsentVerifier, UserConsentVerifierAvailability}, Win32::System::WinRT::IUserConsentVerifierInterop};
    let can = UserConsentVerifier::CheckAvailabilityAsync().and_then(|a| a.get()).map_err(|_| other_way())?; if can != UserConsentVerifierAvailability::Available { return Err(other_way()); }
    let w = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false)).or_else(|| app.get_webview_window("main")).ok_or_else(other_way)?; let hwnd = w.hwnd().map_err(|_| other_way())?;
    let a: windows_future::IAsyncOperation<Answer> = factory::<UserConsentVerifier, IUserConsentVerifierInterop>().and_then(|f| unsafe { f.RequestVerificationForWindowAsync(windows::Win32::Foundation::HWND(hwnd.0), &HSTRING::from(reason)) }).map_err(|_| other_way())?;
    match a.get() { Ok(Answer::Verified) => Ok(()), Ok(Answer::DeviceNotPresent | Answer::NotConfiguredForUser | Answer::DisabledByPolicy) => Err(other_way()), _ => Err(no()) }
}
#[cfg(target_os = "linux")]
pub fn ask(_: &AppHandle, _: &str) -> Res<()> { Err(other_way()) }
