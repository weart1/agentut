//! The report for support. The person reads it before it goes (D-10). It holds numbers and codes only: no names of
//! files or agents, no paths, no texts.
use crate::{now, VERSION};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::Mutex;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Trouble { pub at: i64, pub place: String, pub code: String }
#[derive(Default)]
pub struct Troubles(Mutex<VecDeque<Trouble>>);
impl Troubles {
    /// Only the code of an error is kept. Its sentence can hold a name.
    pub fn add(&self, place: &str, code: &str) { let mut q = self.0.lock().unwrap(); if q.len() >= 50 { q.pop_front(); } let clean = |s: &str| s.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-' | ' ')).take(60).collect(); q.push_back(Trouble { at: now(), place: clean(place), code: clean(code) }); }
    pub fn list(&self) -> Vec<Trouble> { self.0.lock().unwrap().iter().cloned().collect() }
}
#[derive(Clone, Debug, Serialize)]
pub struct Report { pub app: String, pub system: String, pub processor: String, pub memory_mb: u64, pub free_memory_mb: u64, pub open_minutes: i64, pub local_agents: usize, pub folders: usize, pub plans_waiting: usize, pub runs_to_undo: usize, pub shortcut_works: bool, pub proxy: String, pub managed: bool, pub last_update_check: Option<i64>, pub errors: Vec<Trouble> }
pub fn system() -> (String, String, u64, u64) {
    let mut s = sysinfo::System::new(); s.refresh_memory();
    (format!("{} {}", sysinfo::System::name().unwrap_or_else(|| std::env::consts::OS.into()), sysinfo::System::os_version().unwrap_or_default()).trim().to_string(), std::env::consts::ARCH.into(), s.total_memory() >> 20, s.available_memory() >> 20)
}
pub fn app() -> String { format!("Agentut {VERSION}") }
