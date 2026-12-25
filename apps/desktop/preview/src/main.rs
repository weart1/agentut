//! The window of the desktop app in a browser, on top of the real core. Only for tests: what the system does
//! (choosing a folder, Touch ID, notifications) is written down and answered by the test itself.
use agentut_core::host::{Host, Options, Shell};
use agentut_core::places::Places;
use agentut_core::policy::Policy;
use agentut_core::settings::Settings;
use agentut_core::signature::Trusted;
use agentut_core::store::MemoryKeys;
use agentut_core::trash::FolderTrash;
use agentut_core::{fail, Res};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tiny_http::{Header, Method, Request, Response, Server};

#[derive(Default)]
struct Fake { events: Mutex<Vec<Value>>, came: Condvar, log: Mutex<Vec<Value>>, set: Mutex<Value> }
impl Fake {
    fn wrote(&self, what: &str, v: Value) { self.log.lock().unwrap().push(json!({ "what": what, "v": v })); }
    fn told(&self, k: &str) -> Value { self.set.lock().unwrap()[k].clone() }
}
impl Shell for Fake {
    fn pick_folder(&self) -> Option<PathBuf> { self.told("folder").as_str().map(PathBuf::from) }
    fn open_browser(&self, url: &str) -> bool { self.wrote("browser", json!(url)); self.told("no_browser") != true }
    fn open_site(&self, url: &str) { self.wrote("site", json!(url)); }
    fn reveal(&self, p: &Path) { self.wrote("reveal", json!(p)); }
    fn confirm(&self, why: &str) -> Res<()> { self.wrote("confirm", json!(why)); match self.told("confirm").as_str() { Some("no") => Err(fail("cancelled", "You didn’t confirm this action")), Some("none") => Err(fail("confirm_email", "Confirm it’s you with a code from the email")), _ => Ok(()) } }
    fn notify(&self, title: &str, body: &str, link: &str) { self.wrote("notify", json!({ "title": title, "body": body, "link": link })); }
    fn emit(&self, kind: &str, data: Value) { self.events.lock().unwrap().push(json!({ "kind": kind, "data": data })); self.came.notify_all(); }
    fn selection(&self) -> Option<String> { self.told("selection").as_str().map(String::from) }
    fn use_settings(&self, s: &Settings) -> Res<()> { if self.told("taken").as_str() == Some(s.shortcut.as_str()) { return Err(fail("shortcut_taken", "Another program already uses this shortcut")); } self.wrote("settings", json!(s)); Ok(()) }
    fn install(&self, file: &Path, version: &str) -> Res<()> { self.wrote("install", json!({ "file": file, "version": version })); Ok(()) }
    fn close_window(&self) { self.wrote("close", json!("window")); }
    fn close_quick(&self) { self.wrote("close", json!("quick")); }
    fn quit(&self) { self.wrote("quit", json!(true)); }
    fn idle(&self) -> Option<i64> { self.told("idle").as_i64() }
    fn weak(&self) -> Option<&'static str> { std::env::var_os("PREVIEW_WEAK").map(|_| "System Integrity Protection is off on this Mac, so any program can change Agentut.") }
}

fn main() {
    if std::env::args().any(|a| a == "--agent-host") { std::process::exit(agentut_core::agent::host_main()); }
    let env = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.into()); let dir = PathBuf::from(env("PREVIEW_DATA", "/tmp/agentut-preview")); let home = PathBuf::from(env("PREVIEW_HOME", dir.join("home").to_str().unwrap()));
    let data = dir.join("app"); for d in [&data, &home] { std::fs::create_dir_all(d).expect("a folder for the data"); } let home = home.canonicalize().unwrap();
    let shell = Arc::new(Fake::default()); *shell.set.lock().unwrap() = json!({});
    let policy: Policy = std::env::var("PREVIEW_POLICY").ok().and_then(|p| serde_json::from_str(&p).ok()).unwrap_or_default();
    let host = Host::new(Options {
        places: Places { home, data: data.clone(), system: vec!["/etc".into(), "/usr".into()] }, data, api: env("PREVIEW_API", "http://localhost:4000"), site: env("PREVIEW_SITE", "http://localhost:3000"),
        exe: std::env::current_exe().unwrap(), exe_args: vec!["--agent-host".into()], device_name: env("PREVIEW_NAME", "Test computer"), shell: shell.clone(), keys: Arc::new(MemoryKeys::default()), trash: Arc::new(FolderTrash(dir.join("Trash"))),
        trusted: Trusted::built_in(), policy, updates: std::env::var("PREVIEW_UPDATES").ok().zip(std::env::var("PREVIEW_UPDATE_KEY").ok()),
    }).expect("the core starts");
    let ui = PathBuf::from(env("PREVIEW_UI", "ui/dist")); let at = format!("127.0.0.1:{}", env("PREVIEW_PORT", "4600")); let server = Arc::new(Server::http(&at).expect("a free port")); println!("http://{at}");
    { let h = host.clone(); std::thread::spawn(move || loop { h.tick(); std::thread::sleep(Duration::from_secs(5)); }); }
    let threads: Vec<_> = (0..24).map(|_| { let (s, h, f, ui) = (server.clone(), host.clone(), shell.clone(), ui.clone()); std::thread::spawn(move || while let Ok(r) = s.recv() { answer(r, &h, &f, &ui); }) }).collect(); for t in threads { let _ = t.join(); }
}
fn answer(mut r: Request, host: &Arc<Host>, shell: &Arc<Fake>, ui: &Path) {
    let url = r.url().to_string(); let kind = |k: &str| Header::from_bytes("content-type", k).unwrap(); let out = |v: Value| Response::from_data(v.to_string()).with_header(Header::from_bytes("content-type", "application/json").unwrap());
    if *r.method() == Method::Post || url.starts_with("/host/") {
        // A page of another site can't set this header without asking first, and it gets no permission.
        if !r.headers().iter().any(|h| h.field.equiv("x-agentut-preview")) { let _ = r.respond(Response::from_string("No").with_status_code(403)); return; }
        let mut b = String::new(); let _ = r.as_reader().take(32 << 20).read_to_string(&mut b); let v: Value = serde_json::from_str(&b).unwrap_or(Value::Null);
        let a = match url.split('?').next().unwrap_or("") {
            "/host/call" => match host.call(v["name"].as_str().unwrap_or(""), &v["args"]) { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "fail": e }) },
            "/host/events" => { let from = v["from"].as_u64().unwrap_or(0) as usize; let l = shell.events.lock().unwrap(); let (l, _) = shell.came.wait_timeout_while(l, Duration::from_secs(20), |l| l.len() <= from).unwrap(); json!({ "items": l.get(from..).unwrap_or(&[]), "next": l.len() }) }
            "/host/test" => { for (k, x) in v.as_object().into_iter().flatten() { shell.set.lock().unwrap()[k.as_str()] = x.clone(); } if let Some(k) = v["emit"].as_str() { shell.emit(k, v["data"].clone()); } json!(*shell.log.lock().unwrap()) }
            _ => json!({ "fail": { "status": 404, "code": "not_found", "message": "Unknown address" } }),
        };
        let _ = r.respond(out(a)); return;
    }
    let p = url.split(['?', '#']).next().unwrap_or("/").trim_start_matches('/'); let p = if p.is_empty() || p.contains("..") { "index.html" } else { p }; let f = ui.join(p);
    let k = match f.extension().and_then(|e| e.to_str()) { Some("html") => "text/html; charset=utf-8", Some("js") => "text/javascript", Some("css") => "text/css", Some("woff2") => "font/woff2", Some("svg") => "image/svg+xml", Some("png") => "image/png", _ => "application/octet-stream" };
    let _ = match std::fs::read(&f) { Ok(b) => r.respond(Response::from_data(b).with_header(kind(k))), Err(_) => r.respond(Response::from_string("Not found").with_status_code(404)) };
}
