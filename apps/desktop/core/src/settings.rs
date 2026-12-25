//! Settings of the app (D-10). They stay after signing out, so they never hold anything personal.
use crate::policy::Policy;
use crate::Res;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub welcomed: bool,
    pub open_at_login: bool,
    pub quick_call: bool,
    pub shortcut: String,
    /// Take the selected text of the other program into the quick call.
    pub take_selection: bool,
    pub notify_approvals: bool,
    pub notify_results: bool,
    pub sound: bool,
    /// "system", "none" or an address.
    pub proxy: String,
    pub side_panel: bool,
    /// Minutes without a touch of the computer until the window locks. Zero means never.
    pub lock_minutes: u32,
}
impl Default for Settings {
    fn default() -> Self { Self { welcomed: false, open_at_login: false, quick_call: true, shortcut: "Alt+Space".into(), take_selection: true, notify_approvals: true, notify_results: true, sound: false, proxy: "system".into(), side_panel: true, lock_minutes: 15 } }
}
/// Offered when another program already uses the shortcut.
pub const OTHER_SHORTCUTS: [&str; 4] = ["Alt+Space", "Ctrl+Shift+Space", "Ctrl+Alt+A", "Alt+Shift+Space"];

impl Settings {
    pub fn load(dir: &Path) -> Self { std::fs::read(dir.join("settings.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
    pub fn save(&self, dir: &Path) -> Res<()> { let t = dir.join("settings.json.tmp"); std::fs::write(&t, serde_json::to_vec_pretty(self)?)?; std::fs::rename(t, dir.join("settings.json"))?; Ok(()) }
    /// The company has the last word.
    pub fn with(mut self, p: &Policy) -> Self {
        if let Some(v) = p.open_at_login { self.open_at_login = v; } if let Some(v) = p.quick_call { self.quick_call = v; } if let Some(v) = &p.shortcut { self.shortcut = v.clone(); } if let Some(v) = &p.proxy { self.proxy = v.clone(); } if let Some(v) = p.lock_minutes { self.lock_minutes = v; } self
    }
}
