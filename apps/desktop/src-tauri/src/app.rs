//! Windows of the app, one instance, links `agentut://` and the only command of the windows.
use crate::{keys, shell::System, tray, updater};
use agentut_core::{host::{Host, Options}, places::Places, policy::Policy, signature::Trusted, trash::SystemTrash, Fail};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::{atomic::{AtomicI64, Ordering::Relaxed}, Arc}, time::Duration};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::ShortcutState;

pub struct Core(pub Arc<Host>, pub Arc<System>);
/// When the quick call was used. Its window takes memory, so it goes away after two minutes of rest.
static QUICK: AtomicI64 = AtomicI64::new(0);
fn rest(app: &AppHandle) {
    let Some(w) = app.get_webview_window("quick") else { return }; if w.is_visible().unwrap_or(false) { QUICK.store(agentut_core::now(), Relaxed); } else if agentut_core::now() - QUICK.load(Relaxed) > 120_000 { let _ = w.destroy(); }
}

/// An address of the platform. A build for people always has them inside; a build for work may take them from the environment.
fn address(name: &str, inside: Option<&'static str>, or: &str) -> String { if cfg!(debug_assertions) { if let Ok(v) = std::env::var(name) { return v; } } inside.unwrap_or(or).to_string() }
pub fn site() -> String { address("AGENTUT_SITE", option_env!("AGENTUT_SITE_URL"), "https://agentut.com") }
pub fn data_dir() -> PathBuf {
    if cfg!(debug_assertions) { if let Some(d) = std::env::var_os("AGENTUT_DATA") { return d.into(); } }
    dirs::data_local_dir().unwrap_or_else(std::env::temp_dir).join(if cfg!(windows) { "Agentut" } else { "com.digitaldemons.agentut" })
}
fn computer() -> String {
    #[cfg(target_os = "macos")]
    let n = std::process::Command::new("/usr/sbin/scutil").args(["--get", "ComputerName"]).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    #[cfg(not(target_os = "macos"))]
    let n = std::env::var("COMPUTERNAME").or_else(|_| std::fs::read_to_string("/etc/hostname").map(|s| s.trim().to_string())).ok();
    n.filter(|s| !s.is_empty()).map(|s| s.chars().take(60).collect()).unwrap_or_else(|| "My computer".into())
}

/// The core may wait for the network or for the person, so it never works on the thread of the window.
#[tauri::command]
async fn host(core: State<'_, Core>, name: String, args: Value) -> Result<Value, Fail> {
    let h = core.0.clone(); tauri::async_runtime::spawn_blocking(move || h.call(&name, &args)).await.unwrap_or_else(|_| Err(agentut_core::fail("app", "Something went wrong in the app. Nothing was changed")))
}

pub fn show_main(app: &AppHandle) {
    let w = app.get_webview_window("main").or_else(|| main_window(app, true).ok()); let Some(w) = w else { return }; let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus();
}
/// Opens a screen of the main window: from a message, the icon near the clock or a link.
pub fn show_at(app: &AppHandle, path: &str) { show_main(app); let _ = app.emit_to("main", "host", json!({ "kind": "open", "data": { "path": path } })); }
fn ours(u: &Url) -> bool { matches!((u.scheme(), u.host_str()), ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))) || (cfg!(debug_assertions) && u.host_str() == Some("localhost") && u.port() == Some(4610)) }
fn main_window(app: &AppHandle, visible: bool) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title("Agentut").inner_size(1280.0, 800.0).min_inner_size(960.0, 600.0).visible(visible).on_navigation(ours).build()
}
/// D-03. The selected text is read before our window takes the focus.
fn quick(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("quick") { if w.is_visible().unwrap_or(false) { let _ = w.hide(); return; } }
    let core = app.state::<Core>(); if core.0.settings().take_selection { core.1.take(crate::selection::read(&data_dir())); }
    let w = app.get_webview_window("quick").or_else(|| WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("index.html#/quick".into())).title("Agentut quick call").inner_size(680.0, 320.0).resizable(false).decorations(false).always_on_top(true).skip_taskbar(true).visible(false).on_navigation(ours).build().ok());
    QUICK.store(agentut_core::now(), Relaxed); if let Some(w) = w { let _ = w.center(); let _ = w.show(); let _ = w.set_focus(); let _ = app.emit_to("quick", "host", json!({ "kind": "quick", "data": null })); }
}
/// “agentut:/approvals/…” comes from the site and from messages in the mail, “agentut://open?to=/…” from other programs. Only a path of Agentut is taken from it.
fn link(app: &AppHandle, u: &Url) {
    let to = u.query_pairs().find(|(k, _)| k == "to").map(|(_, v)| v.to_string()).unwrap_or_else(|| match u.host_str() { Some(h) if !h.is_empty() => format!("/{h}{}", u.path()), _ => u.path().to_string() });
    if to.starts_with('/') && !to.starts_with("//") && to.len() < 300 && !to.contains(['\\', '\n']) { show_at(app, &to); } else { show_main(app); }
}
/// Quit from the menu: a ready update is installed on the way out.
pub fn quit(app: &AppHandle, sure: bool) {
    let core = app.state::<Core>(); if !sure && core.0.working() > 0 { show_main(app); let _ = app.emit_to("main", "host", json!({ "kind": "closing", "data": { "working": core.0.working(), "quit": true } })); return; }
    if core.0.update_waits() && core.0.update_install().is_ok() { return; } app.exit(0);
}

pub fn run(hidden: bool) {
    let data = data_dir(); if std::fs::create_dir_all(&data).is_err() { return; } updater::starting(&data.join("updates"));
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| if !args.iter().any(|a| a.starts_with("agentut:")) { show_main(app); }))
        .plugin(tauri_plugin_deep_link::init()).plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, _, e| if e.state() == ShortcutState::Pressed { let a = app.clone(); let _ = app.run_on_main_thread(move || quick(&a)); }).build())
        .invoke_handler(tauri::generate_handler![host])
        .setup(move |app| {
            let h = app.handle().clone(); let system = Arc::new(System::new(h.clone())); let exe = std::env::current_exe()?;
            let core = Host::new(Options {
                places: Places::of_this_computer(data.clone()), data: data.clone(), api: address("AGENTUT_API", option_env!("AGENTUT_API_URL"), "https://api.agentut.com"), site: site(), exe, exe_args: vec!["--agent-host".into()], device_name: computer(),
                shell: system.clone(), keys: keys::here(), trash: Arc::new(SystemTrash), trusted: Trusted::built_in(), policy: Policy::load(),
                updates: agentut_core::update::key().map(|k| (option_env!("AGENTUT_UPDATE_URL").unwrap_or("https://downloads.agentut.com/desktop/feed.json").to_string(), k.to_string())),
            }).map_err(|e| e.message)?;
            app.manage(Core(core.clone(), system)); tray::make(&h)?; crate::notice::ready(&h); main_window(&h, !hidden)?;
            let l = h.clone(); app.deep_link().on_open_url(move |e| if let Some(u) = e.urls().first() { link(&l, u); });
            #[cfg(all(debug_assertions, any(windows, target_os = "linux")))]
            let _ = app.deep_link().register_all();
            std::thread::spawn(move || loop { core.tick(); let a = h.clone(); let _ = h.run_on_main_thread(move || rest(&a)); std::thread::sleep(Duration::from_secs(5)); }); Ok(())
        })
        .on_window_event(|w, e| match (w.label(), e) {
            // Closing the window doesn’t stop the cloud. Agents on this computer stop, so the person is asked first (D-02).
            ("main", WindowEvent::CloseRequested { api, .. }) => { api.prevent_close(); let n = w.state::<Core>().0.working(); if n > 0 { let _ = w.app_handle().emit_to("main", "host", json!({ "kind": "closing", "data": { "working": n } })); } else { let _ = w.hide(); } }
            ("quick", WindowEvent::Focused(false)) => { let _ = w.hide(); }
            _ => {}
        })
        .build(tauri::generate_context!()).expect("the window system starts");
    app.run(|app, e| match e {
        RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_main(app),
        _ => { let _ = app; }
    });
}
