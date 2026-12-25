//! Two questions to the system: how long nobody has touched the computer, and does the system still protect programs.

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" { fn CGEventSourceSecondsSinceLastEventType(state: i32, kind: u32) -> f64; }

/// Milliseconds since the last touch of the keyboard or the mouse in any program.
#[cfg(target_os = "macos")]
pub fn idle() -> Option<i64> {
    // The state of the whole session (0) and any kind of event (all bits). It needs no permission: the system tells only the time.
    let s = unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) }; (s.is_finite() && s >= 0.0).then_some((s * 1000.0) as i64)
}
#[cfg(windows)]
pub fn idle() -> Option<i64> {
    use windows::Win32::{System::SystemInformation::GetTickCount, UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO}};
    let mut i = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 }; unsafe { GetLastInputInfo(&mut i).as_bool().then(|| i64::from(GetTickCount().wrapping_sub(i.dwTime))) }
}
#[cfg(target_os = "linux")]
pub fn idle() -> Option<i64> { None }

/// On a Mac the protection of the system can be switched off only from the recovery mode.
#[cfg(target_os = "macos")]
pub fn weak() -> Option<&'static str> {
    let o = std::process::Command::new("/usr/bin/csrutil").arg("status").output().ok()?;
    String::from_utf8_lossy(&o.stdout).contains("status: disabled").then_some("System Integrity Protection is off on this Mac, so any program can change Agentut.")
}
/// In the test mode Windows starts drivers that nobody has signed.
#[cfg(windows)]
pub fn weak() -> Option<&'static str> {
    use windows::{core::w, Win32::{Foundation::ERROR_SUCCESS, System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ}}};
    let mut b = [0u16; 1024]; let mut n = size_of_val(&b) as u32; let r = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, w!(r"SYSTEM\CurrentControlSet\Control"), w!("SystemStartOptions"), RRF_RT_REG_SZ, None, Some(b.as_mut_ptr() as _), Some(&mut n)) };
    (r == ERROR_SUCCESS && String::from_utf16_lossy(&b[..(n as usize / 2).min(b.len())]).to_uppercase().contains("TESTSIGNING")).then_some("Windows works in the test mode, so programs without a signature can change Agentut.")
}
#[cfg(target_os = "linux")]
pub fn weak() -> Option<&'static str> { None }
