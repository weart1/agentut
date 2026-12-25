//! What the core asks the system to do.
use crate::{app, confirm, notice, tray, updater, watch};
use agentut_core::{fail, host::Shell, settings::Settings, Res};
use serde_json::{json, Value};
use std::{path::{Path, PathBuf}, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

pub struct System { app: AppHandle, text: Mutex<Option<String>>, shortcut: Mutex<Option<Shortcut>> }
impl System {
    pub fn new(app: AppHandle) -> Self { Self { app, text: Mutex::default(), shortcut: Mutex::default() } }
    pub fn take(&self, t: Option<String>) { *self.text.lock().unwrap() = t; }
    fn site_windows(&self) -> Vec<tauri::WebviewWindow> { self.app.webview_windows().into_iter().filter(|(l, _)| l.starts_with("site")).map(|(_, w)| w).collect() }
}
impl Shell for System {
    fn pick_folder(&self) -> Option<PathBuf> {
        let mut d = self.app.dialog().file().set_title("Choose a folder for the agent"); if let Some(w) = self.app.get_webview_window("main") { d = d.set_parent(&w); } d.blocking_pick_folder().and_then(|p| p.into_path().ok())
    }
    fn open_browser(&self, url: &str) -> bool { open_url(url) }
    /// Cabinets of suppliers and companies. The window has no rights in the app, keeps nothing on the disk and never leaves the site.
    fn open_site(&self, url: &str) {
        let (Ok(u), Ok(site)) = (Url::parse(url), Url::parse(&app::site())) else { return }; let a = self.app.clone(); let label = format!("site-{}", agentut_core::new_id());
        let inside = move |u: &Url| if u.host_str() == site.host_str() && u.scheme() == site.scheme() { true } else { if u.scheme() == "https" { open_url(u.as_str()); } false };
        let _ = self.app.run_on_main_thread(move || { let _ = WebviewWindowBuilder::new(&a, label, WebviewUrl::External(u)).title("Agentut").inner_size(1280.0, 860.0).incognito(true).on_navigation(inside).build(); });
    }
    fn reveal(&self, path: &Path) { reveal(path); }
    fn confirm(&self, reason: &str) -> Res<()> { confirm::ask(&self.app, reason) }
    fn notify(&self, title: &str, body: &str, link: &str) { let sound = self.app.try_state::<app::Core>().is_some_and(|c| c.0.settings().sound); notice::show(&self.app, title, body, link, sound); }
    fn emit(&self, kind: &str, data: Value) {
        if kind == "tray" { tray::show(&self.app, &data); } if kind == "signed_out" { for w in self.site_windows() { let _ = w.destroy(); } }
        // The cabinets of the site hold more than our window, so they hide together with it.
        if kind == "locked" { for w in self.site_windows() { let _ = if data["on"] == true { w.hide() } else { w.show() }; } }
        // Pages of the site in our windows hear nothing.
        for l in ["main", "quick"] { let _ = self.app.emit_to(l, "host", json!({ "kind": kind, "data": data })); }
    }
    fn selection(&self) -> Option<String> { self.text.lock().unwrap().take() }
    fn use_settings(&self, s: &Settings) -> Res<()> {
        let auto = self.app.autolaunch(); if s.welcomed && !cfg!(debug_assertions) && auto.is_enabled().ok() != Some(s.open_at_login) { let _ = if s.open_at_login { auto.enable() } else { auto.disable() }; }
        let want: Option<Shortcut> = if s.quick_call { Some(s.shortcut.parse().map_err(|_| fail("invalid_input", "This shortcut can’t be used"))?) } else { None };
        let mut now = self.shortcut.lock().unwrap(); if *now == want { return Ok(()); } let g = self.app.global_shortcut(); if let Some(old) = now.take() { let _ = g.unregister(old); }
        if let Some(w) = want { g.register(w).map_err(|_| fail("shortcut_taken", "Another program already uses this shortcut"))?; *now = Some(w); } Ok(())
    }
    fn install(&self, file: &Path, version: &str) -> Res<()> { updater::install(&self.app, file, version) }
    fn close_window(&self) { if let Some(w) = self.app.get_webview_window("main") { let _ = w.hide(); } }
    fn close_quick(&self) { if let Some(w) = self.app.get_webview_window("quick") { let _ = w.hide(); } }
    fn quit(&self) { app::quit(&self.app, true); }
    fn idle(&self) -> Option<i64> { watch::idle() }
    fn weak(&self) -> Option<&'static str> { watch::weak() }
}

#[cfg(target_os = "macos")]
fn open_url(url: &str) -> bool { std::process::Command::new("/usr/bin/open").arg(url).status().is_ok_and(|s| s.success()) }
#[cfg(target_os = "macos")]
fn reveal(p: &Path) { let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(p).status(); }
#[cfg(target_os = "linux")]
fn open_url(url: &str) -> bool { std::process::Command::new("xdg-open").arg(url).status().is_ok_and(|s| s.success()) }
#[cfg(target_os = "linux")]
fn reveal(p: &Path) { if let Some(d) = p.parent() { let _ = std::process::Command::new("xdg-open").arg(d).status(); } }
#[cfg(windows)]
fn open_url(url: &str) -> bool {
    use windows::{core::{w, HSTRING, PCWSTR}, Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}};
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL).0 as isize > 32 }
}
#[cfg(windows)]
fn reveal(p: &Path) {
    use windows::{core::HSTRING, Win32::{System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED}, UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems}}};
    unsafe { let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED); let i = ILCreateFromPathW(&HSTRING::from(p.as_os_str())); if !i.is_null() { let _ = SHOpenFolderAndSelectItems(i, None, 0); ILFree(Some(i)); } }
}
