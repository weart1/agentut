//! Settings that a company sets for its computers: a profile of MDM on a Mac, Intune or group policies on Windows.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "PascalCase")]
pub struct Policy {
    pub company: Option<String>,
    /// The key from the company cabinet. It proves that the computer is managed.
    #[serde(skip_serializing)]
    pub device_key: Option<String>,
    pub local_agents: Option<bool>,
    pub open_at_login: Option<bool>,
    pub quick_call: Option<bool>,
    pub shortcut: Option<String>,
    pub proxy: Option<String>,
    pub update_delay_days: Option<u32>,
    pub diagnostics: Option<bool>,
    pub lock_minutes: Option<u32>,
}
impl Policy {
    pub fn delay(&self) -> u32 { self.update_delay_days.unwrap_or(0).min(30) }
    /// Names of settings that the person sees but can’t change.
    pub fn locked(&self) -> Vec<&'static str> {
        [("local_agents", self.local_agents.is_some()), ("open_at_login", self.open_at_login.is_some()), ("quick_call", self.quick_call.is_some()), ("shortcut", self.shortcut.is_some()), ("proxy", self.proxy.is_some()), ("updates", self.update_delay_days.is_some()), ("diagnostics", self.diagnostics.is_some()), ("lock_minutes", self.lock_minutes.is_some())].into_iter().filter(|x| x.1).map(|x| x.0).collect()
    }
    /// Reads a place that only an administrator can change.
    pub fn load() -> Self { read().unwrap_or_default() }
}

#[cfg(target_os = "macos")]
fn read() -> Option<Policy> {
    let user = std::env::var("USER").unwrap_or_default();
    [format!("/Library/Managed Preferences/{user}/com.digitaldemons.agentut.plist"), "/Library/Managed Preferences/com.digitaldemons.agentut.plist".into()].iter().find_map(|p| plist::from_file(p).ok())
}
#[cfg(windows)]
fn read() -> Option<Policy> {
    use windows::core::HSTRING; use windows::Win32::Foundation::ERROR_SUCCESS; use windows::Win32::System::Registry::*;
    let key = HSTRING::from(r"Software\Policies\Digital Demons\Agentut");
    let text = |n: &str| unsafe { let mut b = [0u16; 512]; let mut s = 1024u32; (RegGetValueW(HKEY_LOCAL_MACHINE, &key, &HSTRING::from(n), RRF_RT_REG_SZ, None, Some(b.as_mut_ptr() as _), Some(&mut s)) == ERROR_SUCCESS).then(|| String::from_utf16_lossy(&b[..(s as usize / 2).saturating_sub(1)])) };
    let number = |n: &str| unsafe { let mut v = 0u32; let mut s = 4u32; (RegGetValueW(HKEY_LOCAL_MACHINE, &key, &HSTRING::from(n), RRF_RT_REG_DWORD, None, Some(&mut v as *mut _ as _), Some(&mut s)) == ERROR_SUCCESS).then_some(v) };
    let yes = |n: &str| number(n).map(|v| v != 0);
    Some(Policy { company: text("Company"), device_key: text("DeviceKey"), local_agents: yes("LocalAgents"), open_at_login: yes("OpenAtLogin"), quick_call: yes("QuickCall"), shortcut: text("Shortcut"), proxy: text("Proxy"), update_delay_days: number("UpdateDelayDays"), diagnostics: yes("Diagnostics"), lock_minutes: number("LockMinutes") })
}
#[cfg(not(any(target_os = "macos", windows)))]
fn read() -> Option<Policy> { serde_json::from_slice(&std::fs::read("/etc/agentut/policy.json").ok()?).ok() }
