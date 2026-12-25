//! D-04. The icon near the clock: who works, what waits and what is ready. A dot on it means that a decision is needed.
use crate::app::{self, Core};
use serde_json::Value;
use tauri::{image::Image, include_image, menu::{Menu, MenuItem, PredefinedMenuItem}, tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent}, AppHandle, Manager};

const QUIET: Image<'static> = if cfg!(target_os = "macos") { include_image!("icons/tray-mac.png") } else { include_image!("icons/tray.png") };
const DOT: Image<'static> = if cfg!(target_os = "macos") { include_image!("icons/tray-mac-dot.png") } else { include_image!("icons/tray-dot.png") };

pub fn make(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id("tray").icon(QUIET).tooltip("Agentut").menu(&menu(app, &Value::Null)?).show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_tray_icon_event(|t, e| if !cfg!(target_os = "macos") && matches!(e, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) { app::show_main(t.app_handle()); })
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => app::show_main(app), "review" => app::show_at(app, "/approvals"), "quit" => app::quit(app, false),
            // “Pause all” touches only the agents of this person, on this computer and in the cloud.
            k @ ("pause" | "resume") => { let core = app.state::<Core>().0.clone(); let name = format!("{k}_all"); std::thread::spawn(move || { let _ = core.call(&name, &Value::Null); core.tray(); }); }
            id => if let Some((k, id)) = id.split_once(':') { app::show_at(app, &format!("/{k}/{id}")); },
        }).build(app).map(|t| draw(&t, QUIET))
}
/// On a Mac the icon is a template, so the system paints it for a light and a dark menu bar.
fn draw(t: &tauri::tray::TrayIcon, i: Image<'static>) { let _ = if cfg!(target_os = "macos") { t.set_icon_templated(Some(i)) } else { t.set_icon(Some(i)) }; }
fn menu(app: &AppHandle, s: &Value) -> tauri::Result<Menu<tauri::Wry>> {
    let m = Menu::new(app)?; let line = || PredefinedMenuItem::separator(app); let item = |id: String, text: &str, on: bool| MenuItem::with_id(app, id, text, on, None::<&str>); let name = |v: &Value| v["agent"].as_str().unwrap_or("Agent").replace('&', "&&");
    m.append(&item("open".into(), "Open Agentut", true)?)?; if s["signed_in"] != true { m.append(&line()?)?; m.append(&item("quit".into(), "Quit", true)?)?; return Ok(m); }
    let n = s["waiting"].as_u64().unwrap_or(0); m.append(&item("review".into(), &if n > 0 { format!("Review approvals ({n})") } else { "Review approvals".into() }, true)?)?; m.append(&line()?)?;
    let none = vec![]; let list = |k: &str| s[k].as_array().unwrap_or(&none).clone(); let live = list("working");
    m.append(&item("t1".into(), if live.is_empty() { "No agent works now" } else { "Working now" }, false)?)?; for r in &live { m.append(&item(format!("agent:{}", r["installation_id"].as_str().unwrap_or("")), &name(r), true)?)?; }
    let done = list("results"); if !done.is_empty() { m.append(&line()?)?; m.append(&item("t2".into(), "Last results", false)?)?; for r in done.iter().take(3) { m.append(&item(format!("run:{}", r["id"].as_str().unwrap_or("")), &name(r), true)?)?; } }
    m.append(&line()?)?; m.append(&item("pause".into(), "Pause all", true)?)?; if s["paused"].as_u64().unwrap_or(0) > 0 { m.append(&item("resume".into(), "Resume all", true)?)?; }
    m.append(&line()?)?; m.append(&item("quit".into(), "Quit", true)?)?; Ok(m)
}
pub fn show(app: &AppHandle, s: &Value) {
    let (a, s) = (app.clone(), s.clone()); let _ = app.run_on_main_thread(move || {
        let Some(t) = a.tray_by_id("tray") else { return }; let n = s["waiting"].as_u64().unwrap_or(0); if let Ok(m) = menu(&a, &s) { let _ = t.set_menu(Some(m)); }
        draw(&t, if n > 0 { DOT } else { QUIET }); let _ = t.set_tooltip(Some(match n { 0 => "Agentut".to_string(), 1 => "Agentut. 1 decision waits for you".into(), n => format!("Agentut. {n} decisions wait for you") }));
    });
}
