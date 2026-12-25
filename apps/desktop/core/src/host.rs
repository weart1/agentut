//! Joins everything together. The window calls `Host::call("name", {...})`, the system calls `tick` in the background.
use crate::agent::{self, Limits, Stop};
use crate::client::{ended, Client};
use crate::folder::Folder;
use crate::grants::{give, refresh, Grant};
use crate::idle::Idle;
use crate::places::Places;
use crate::plan::{self, Op, Opened, Plan, Status, Wish};
use crate::policy::Policy;
use crate::report::{Report, Troubles};
use crate::settings::{Settings, OTHER_SHORTCUTS};
use crate::signature::{check, Signed, Trusted};
use crate::store::{random, Keys, Store};
use crate::trash::Trash;
use crate::undo::{self, Journal, State};
use crate::update::{self, Guard, Offer};
use crate::{fail, new_id, now, Fail, Res, DAY, PUBLISHER, VERSION};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

/// What only the system can do: windows, the clipboard, Touch ID and Windows Hello.
pub trait Shell: Send + Sync {
    fn pick_folder(&self) -> Option<PathBuf>;
    fn open_browser(&self, url: &str) -> bool;
    /// The site in a window of the app: the cabinets of suppliers and companies.
    fn open_site(&self, url: &str);
    fn reveal(&self, path: &Path);
    /// Touch ID, Windows Hello or the password of the computer.
    fn confirm(&self, reason: &str) -> Res<()>;
    fn notify(&self, title: &str, body: &str, link: &str);
    fn emit(&self, kind: &str, data: Value);
    fn selection(&self) -> Option<String>;
    /// Hides the main window. The app stays near the clock.
    fn close_window(&self) {}
    fn close_quick(&self) {}
    fn quit(&self) {}
    /// Registers the shortcut and the start at login. The error `shortcut_taken` means that another program has it.
    fn use_settings(&self, s: &Settings) -> Res<()>;
    /// How long nobody has touched the keyboard and the mouse, in milliseconds. `None` where the system doesn’t tell.
    fn idle(&self) -> Option<i64> { None }
    /// The protection that the system itself has switched off, in words for a person. Money can’t be taken out from such a computer.
    fn weak(&self) -> Option<&'static str> { None }
    /// Keeps a copy of this version, starts the installer and closes the app.
    fn install(&self, file: &Path, version: &str) -> Res<()>;
}
pub struct Options {
    pub data: PathBuf, pub api: String, pub site: String, pub places: Places, pub exe: PathBuf, pub exe_args: Vec<String>, pub device_name: String,
    pub shell: Arc<dyn Shell>, pub keys: Arc<dyn Keys>, pub trash: Arc<dyn Trash>, pub trusted: Trusted, pub policy: Policy,
    /// The address of the feed and the key of releases. Without them the app doesn’t look for updates.
    pub updates: Option<(String, String)>,
}

/// A local agent as the platform described it the last time.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct LocalAgent { installation_id: String, agent_id: String, name: String, slug: String, icon: String, cover: String, supplier: String, version_id: String, version: String, manifest: Value, package_hash: String, signature_build: String, signature_release: String, allowed: bool, reason: Option<String>, latest: Option<String>, status: String, accesses: Vec<String> }
impl LocalAgent { fn signed(&self) -> Signed { Signed { agent_id: self.agent_id.clone(), version: self.version.clone(), package_hash: self.package_hash.clone(), manifest: self.manifest.clone(), signature_build: self.signature_build.clone(), signature_release: self.signature_release.clone() } } }
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Agents { at: i64, items: Vec<LocalAgent> }

#[derive(Clone, Debug, Serialize, Deserialize)]
struct LocalRun { id: String, installation_id: String, agent: String, task: String, status: String, progress: String, started_at: i64, finished_at: Option<i64>, error: Option<String>, output: Option<String>, plan_id: Option<String>, /** Started without a network, the platform learns about it later. */ offline: bool }
/// Something the platform still has to hear. The key stays the same for all repeats (APP-9).
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Late { key: String, path: String, body: Value, /** For a task that started offline: the first request makes the run, the next ones need its number. */ run_of: Option<String> }

pub struct Host {
    o: Options, pub store: Arc<Store>, pub client: Client, settings: Mutex<Settings>, troubles: Troubles, opened_at: i64,
    /// One lock for each list on the disk, so two threads never lose a change of the other.
    lists: Mutex<()>, running: Mutex<HashMap<String, Stop>>, sign_in: Mutex<Option<(String, String)>>, shortcut_ok: Mutex<bool>, seen: Mutex<HashSet<String>>, offer: Mutex<Option<Offer>>, load: Mutex<sysinfo::System>, updating: Mutex<()>, /** What the icon near the clock knows now. */ near: Mutex<Value>, news_at: Mutex<i64>, idle: Mutex<Idle>, weak: OnceLock<Option<&'static str>>,
}
/// Works while the window is locked: nothing of this shows what the account holds.
const WHILE_LOCKED: [&str; 13] = ["state", "touch", "lock", "unlock", "confirm.email", "sign_out", "started", "news", "wake", "pause_all", "window.close", "quick.close", "quit"];
const RUN_LIFE: i64 = DAY;
const CLOSED: &str = "The app was closed before the agent finished";
/// How long a local agent may work without asking the platform if it is still allowed.
const OFFLINE_TRUST: i64 = 3 * DAY;

fn text(v: &Value, k: &str) -> Res<String> { v[k].as_str().map(String::from).ok_or_else(|| fail("invalid_input", "This request can’t be read")) }

impl Host {
    pub fn new(o: Options) -> Res<Arc<Self>> {
        let store = Arc::new(Store::new(o.data.clone(), o.keys.clone())?); let settings = Settings::load(&o.data); let eff = settings.clone().with(&o.policy);
        let client = Client::new(o.api.clone(), store.clone(), &eff.proxy, o.device_name.clone(), o.policy.device_key.clone());
        let h = Arc::new(Self { client, settings: Mutex::new(settings), troubles: Troubles::default(), opened_at: now(), lists: Mutex::new(()), running: Mutex::default(), sign_in: Mutex::default(), shortcut_ok: Mutex::new(true), seen: Mutex::default(), offer: Mutex::default(), load: Mutex::new(sysinfo::System::new()), updating: Mutex::default(), near: Mutex::new(Value::Null), news_at: Mutex::new(0), idle: Mutex::new(Idle { last: store.get("seen_at").unwrap_or_else(now), locked: store.get("window_locked").unwrap_or(false) }), weak: OnceLock::new(), store, o });
        h.wake(); Ok(h)
    }
    /// After a start: finishes what was cut off.
    fn wake(&self) {
        self.edit("undo", |l: &mut Vec<Journal>| { for j in l.iter_mut() { undo::recover(j); } l.retain(|j| now() - j.at < undo::KEEP); });
        let mut cut = vec![]; self.edit("runs", |l: &mut Vec<LocalRun>| { for r in l.iter_mut().filter(|r| ["starting", "working"].contains(&r.status.as_str())) { r.status = "stopped".into(); r.error = Some(CLOSED.into()); r.finished_at = Some(now()); cut.push(r.id.clone()); } });
        // The platform hears about it as soon as there is a network, so the task doesn’t stay “working”.
        self.edit("late", |l: &mut Vec<Late>| for id in &cut { l.push(Late { key: new_id(), path: format!("/v1/runs/{id}/finish"), body: json!({ "ok": false, "error": CLOSED, "code": "app" }), run_of: None }); });
        if self.o.shell.use_settings(&self.settings()).is_err() { *self.shortcut_ok.lock().unwrap() = false; }
    }
    pub fn settings(&self) -> Settings { self.settings.lock().unwrap().clone().with(&self.o.policy) }
    fn list<T: for<'a> Deserialize<'a>>(&self, name: &str) -> Vec<T> { self.store.get(name).unwrap_or_default() }
    fn edit<T: Serialize + for<'a> Deserialize<'a>, R>(&self, name: &str, f: impl FnOnce(&mut Vec<T>) -> R) -> R { let _g = self.lists.lock().unwrap(); let mut l: Vec<T> = self.store.get(name).unwrap_or_default(); let r = f(&mut l); if self.store.put(name, &l).is_err() { self.troubles.add(name, "not_saved"); } r }
    fn changed(&self, what: &str) { self.o.shell.emit("changed", json!({ "what": what })); }
    /// The server ended the session: everything of this account leaves the computer (APP-4).
    fn gone(&self, why: &str) { self.stop_all(); self.client.forget(); self.store.wipe(); self.idle.lock().unwrap().open(now()); self.seen.lock().unwrap().clear(); self.near_is(json!({ "signed_in": false })); self.o.shell.emit("signed_out", json!({ "why": why })); }
    fn hear<T>(&self, r: Res<T>) -> Res<T> { if let Err(e) = &r { if e.code == "signed_out" { self.gone("Your session on this computer has ended"); } } r }

    // ---- the lock of the window ----
    /// Asks the system when somebody was here last. `touch` comes from the window, for systems that don’t tell.
    fn locked(&self, touch: bool) -> bool {
        if !self.client.signed_in() { return false; } let minutes = self.settings().lock_minutes; let mut i = self.idle.lock().unwrap(); let was = i.last;
        let last = if touch { now() } else { self.o.shell.idle().map(|ms| now() - ms).unwrap_or(i.last) }; let just = i.seen(last, now(), minutes); let r = *i; drop(i);
        if just { self.lock(); } else if r.last - was > 20_000 { let _ = self.store.put("seen_at", &r.last); } r.locked
    }
    fn lock(&self) { self.idle.lock().unwrap().locked = true; let _ = self.store.put("window_locked", &true); self.o.shell.emit("locked", json!({ "on": true })); }
    fn open(&self) { self.idle.lock().unwrap().open(now()); let _ = self.store.put("window_locked", &false); let _ = self.store.put("seen_at", &now()); self.o.shell.emit("locked", json!({ "on": false })); }
    fn weak(&self) -> Option<&'static str> { *self.weak.get_or_init(|| self.o.shell.weak()) }
    /// The platform hears once in a session that the system has no protection, and closes payouts for this computer.
    fn tell_weak(&self) {
        if self.weak().is_none() || self.store.get("weak_told").unwrap_or(false) { return; }
        let r = self.client.post("/v1/auth/device/check", json!({})).and_then(|c| self.client.post("/v1/auth/device/check/finish", json!({ "id": c["id"], "broken": true }))); if r.is_ok() { let _ = self.store.put("weak_told", &true); }
    }

    // ---- requests of the window ----
    pub fn call(self: &Arc<Self>, name: &str, a: &Value) -> Res<Value> {
        let r = self.route(name, a); if let Err(e) = &r { if !["offline", "invalid_input", "cancelled"].contains(&e.code.as_str()) { self.troubles.add(name, &e.code); } } r
    }
    fn route(self: &Arc<Self>, name: &str, a: &Value) -> Res<Value> {
        let ok = Ok(json!({ "ok": true })); if !WHILE_LOCKED.contains(&name) && self.locked(false) { return Err(fail("locked", "Agentut is locked. Open it to continue")); }
        match name {
            "state" => Ok(self.state()),
            "sign_in.start" => self.sign_in_start(), "sign_in.check" => self.sign_in_check(), "sign_in.open" => { let u = text(a, "url")?; Ok(json!({ "opened": self.site_url(&u) && self.o.shell.open_browser(&u) })) }
            "sign_out" => { let _ = self.client.post("/v1/auth/logout", json!({ "audience": "app" })); self.gone(""); ok }
            "api" => self.api(a), "confirm.email" => { let r = self.confirm_email(a)?; if a["code"].is_string() && self.locked(false) { self.open(); } Ok(r) }
            "touch" => { self.locked(true); ok } "lock" => { self.lock(); ok } "unlock" => { self.o.shell.confirm("open Agentut")?; self.open(); ok }
            // An address from an answer of an agent opens in the browser, never in the window of the app.
            "link" => { let u = text(a, "url")?; if !u.starts_with("https://") || u.chars().any(char::is_control) { return Err(fail("invalid_input", "This address can’t be opened")); } self.o.shell.open_browser(&u); ok }
            "site" => { let next = text(a, "path")?; if !next.starts_with('/') || next.starts_with("//") { return Err(fail("invalid_input", "This address is not on Agentut")); } let r = self.hear(self.client.post("/v1/auth/browser/start", json!({ "next": next })))?; let u = text(&r, "url")?; if !self.site_url(&u) { return Err(fail("invalid_input", "This address is not on Agentut")); } if a["window"].as_bool() == Some(true) { self.o.shell.open_site(&u) } else { self.o.shell.open_browser(&u); } ok }
            "folders.list" => Ok(self.folders()), "folders.add" => self.folder_add(a), "folders.read_only" => { self.grant(a, |g| g.write = false)?; ok } "folders.revoke" => { let id = text(a, "id")?; self.edit("folders", |l: &mut Vec<Grant>| l.retain(|g| g.id != id)); self.changed("folders"); ok }
            "local.list" => Ok(self.local()), "local.refresh" => { self.agents(true)?; Ok(self.local()) } "local.run" => self.local_run(a), "local.stop" => { let id = text(a, "id")?; self.stop(&id, "You stopped this task"); ok }
            "local.update" => { let id = text(a, "installation_id")?; self.hear(self.client.post(&format!("/v1/installations/{id}/update"), json!({ "accept": true })))?; self.agents(true)?; Ok(self.local()) }
            "local.remove" => { let id = text(a, "installation_id")?; self.local_remove(&id)?; Ok(self.local()) }
            "plans.list" => Ok(json!({ "items": self.list::<Plan>("plans").iter().filter(|p| p.status == Status::Waiting).map(|p| json!({ "id": p.id, "agent": p.agent, "installation_id": p.installation_id, "run_id": p.run_id, "at": p.created_at, "summary": plan::summary(&p.changes.iter().filter(|c| c.marked()).collect::<Vec<_>>()) })).collect::<Vec<_>>() })),
            "plans.get" => self.plan_get(a), "plans.apply" => self.plan_apply(a), "plans.cancel" => self.plan_cancel(a),
            "undo.list" => Ok(self.undo_list()), "undo.get" => self.undo_get(a), "undo.file" => self.undo_file(a), "undo.run" => self.undo_run(a), "undo.show" => self.undo_show(a),
            "settings.set" => self.settings_set(a), "cache.clear" => { self.store.delete_all("saved"); self.store.delete_all("packages"); ok }
            "report.preview" => Ok(json!({ "text": self.report()? })), "report.send" => self.report_send(a),
            "update.check" => { self.update_check(true)?; Ok(self.update_state()) } "update.install" => if a["now"].as_bool() == Some(false) { ok } else { self.update_install() },
            "started" => { let mut g = Guard::load(&self.updates_dir()); if g.works(VERSION) { let _ = g.save(&self.updates_dir()); } ok }
            "selection" => Ok(json!({ "text": if self.settings().take_selection { self.o.shell.selection().map(|t| t.chars().take(8000).collect::<String>()) } else { None } })),
            // A live message said that something changed or waits for this computer.
            "news" => { let me = self.clone(); std::thread::spawn(move || me.news(true)); ok }
            "wake" => { let me = self.clone(); std::thread::spawn(move || me.tick()); ok }
            "window.close" => { self.stop_local("You closed the window"); self.o.shell.close_window(); ok }
            "quick.close" => { self.o.shell.close_quick(); ok }
            "quit" => { self.stop_local("You closed the app"); self.o.shell.quit(); ok }
            "pause_all" => self.pause_all(), "resume_all" => self.resume_all(), "tray" => Ok(self.tray()),
            _ => Err(fail("invalid_input", "Unknown request")),
        }
    }
    fn state(&self) -> Value {
        let s = self.settings(); let g = Guard::load(&self.updates_dir()); let size = self.store.size("saved") + self.store.size("packages");
        json!({ "version": VERSION, "publisher": PUBLISHER, "platform": self.client.device.platform, "computer": self.client.device.name, "signed_in": self.client.signed_in(), "window_locked": self.locked(false), "weak": self.weak(), "settings": s, "locked": self.o.policy.locked(), "managed_by": self.o.policy.company, "managed": self.o.policy != Policy::default(), "local_agents_allowed": self.o.policy.local_agents != Some(false),
            "shortcut_works": *self.shortcut_ok.lock().unwrap(), "other_shortcuts": OTHER_SHORTCUTS, "cache_bytes": size, "update": self.update_state(), "came_back": g.came_back, "too_old": self.too_old(), "working": self.working(), "site": self.o.site, "api": self.o.api, "paused": self.store.get::<Vec<String>>("paused").map(|p| p.len()).unwrap_or(0) })
    }
    fn site_url(&self, u: &str) -> bool { u.strip_prefix(self.o.site.as_str()).is_some_and(|r| r.is_empty() || r.starts_with('/') || r.starts_with('?')) }

    // ---- sign in (D-01) ----
    fn sign_in_start(&self) -> Res<Value> {
        let r = self.client.post("/v1/auth/device/start", json!({ "device": self.client.device_json() }))?; *self.sign_in.lock().unwrap() = Some((text(&r, "id")?, text(&r, "secret")?));
        let url = text(&r, "url")?; let opened = self.site_url(&url) && self.o.shell.open_browser(&url); Ok(json!({ "code": r["code"], "url": url, "opened": opened, "expires_in": r["expires_in"] }))
    }
    fn sign_in_check(self: &Arc<Self>) -> Res<Value> {
        let Some((id, secret)) = self.sign_in.lock().unwrap().clone() else { return Err(fail("no_sign_in", "Start the sign-in again")) };
        let r = self.client.post("/v1/auth/device/token", json!({ "id": id, "secret": secret }))?; if r["pending"].as_bool() == Some(true) { return Ok(json!({ "pending": true })); }
        self.client.enter(&r)?; *self.sign_in.lock().unwrap() = None; self.open();
        // The key of this computer: its private half never leaves the store of keys.
        let seed = random::<32>(); let k = ed25519_dalek::SigningKey::from_bytes(&seed); self.store.keys().set("device", &seed)?;
        if let Err(e) = self.client.post("/v1/auth/device-key", json!({ "public_key": URL_SAFE_NO_PAD.encode(k.verifying_key().as_bytes()) })) { self.troubles.add("device_key", &e.code); self.store.keys().delete("device"); }
        if let Err(e) = self.allowed() { if e.code == "unmanaged_device" { return Err(e); } }
        let me = self.clone(); std::thread::spawn(move || me.tick()); Ok(json!({ "pending": false }))
    }
    /// Touch ID, Windows Hello or the password, and then a signature with the key of this computer (APP-2).
    fn confirm(&self, reason: &str) -> Res<()> {
        let seed: [u8; 32] = self.store.keys().get("device").and_then(|s| s.try_into().ok()).ok_or_else(|| fail("confirm_email", "Confirm it’s you with a code from the email"))?;
        self.o.shell.confirm(reason)?; use ed25519_dalek::Signer;
        let c = self.client.post("/v1/auth/reauth/start", json!({ "method": "device" }))?; let sig = ed25519_dalek::SigningKey::from_bytes(&seed).sign(format!("agentut-reauth:{}", text(&c, "challenge")?).as_bytes());
        self.client.post("/v1/auth/reauth", json!({ "method": "device", "id": c["id"], "signature": URL_SAFE_NO_PAD.encode(sig.to_bytes()) }))?; Ok(())
    }
    fn confirm_email(&self, a: &Value) -> Res<Value> {
        match a["code"].as_str() { None => { let r = self.client.post("/v1/auth/reauth/start", json!({ "method": "email" }))?; Ok(json!({ "sent": true, "dev_code": r["dev_code"] })) } Some(c) => { self.client.post("/v1/auth/reauth", json!({ "method": "email", "code": c }))?; Ok(json!({ "ok": true })) } }
    }
    /// A request of the window to the platform. Answers to reading are kept for the time without a network.
    fn api(&self, a: &Value) -> Res<Value> {
        let (m, p) = (text(a, "method")?, text(a, "path")?); if !p.starts_with("/v1/") || p.contains("..") || (p.starts_with("/v1/auth/") && !p.starts_with("/v1/auth/sessions")) || p.starts_with("/v1/staff") { return Err(fail("invalid_input", "This request is not allowed")); }
        let body = a.get("body").filter(|b| !b.is_null()); let key = a["key"].as_str().map(String::from).unwrap_or_else(new_id); let saved = format!("saved/{}", crate::sha256(p.as_bytes()));
        for turn in 0..2 {
            match self.hear(self.client.call(&m, &p, body, (m != "GET").then_some(key.as_str()))) {
                Ok(v) => { if m == "GET" { let s = v.to_string(); if s.len() < 512 << 10 { let _ = self.store.put(&saved, &json!({ "at": now(), "body": v })); } } return Ok(json!({ "body": v })); }
                Err(e) if e.code == "reauth_required" && turn == 0 => self.confirm(a["why"].as_str().unwrap_or("confirm this action in Agentut"))?,
                Err(e) if e.status == 0 && m == "GET" => return match self.store.get::<Value>(&saved) { Some(s) => Ok(json!({ "body": s["body"], "saved_at": s["at"] })), None => Err(e) },
                Err(e) => return Err(e),
            }
        }
        Err(fail("reauth_required", "Confirm it’s you to go on"))
    }

    // ---- folders (D-05) ----
    fn folders(&self) -> Value {
        let l = self.edit("folders", |l: &mut Vec<Grant>| { refresh(l, now()); l.clone() });
        json!({ "items": l.iter().map(|g| json!({ "id": g.id, "installation_id": g.installation_id, "agent": g.agent, "path": self.short(&g.path), "label": g.label, "write": g.write, "until": g.until, "created_at": g.created_at, "used_at": g.used_at, "ended": g.ended })).collect::<Vec<_>>() })
    }
    /// “~/Documents/Invoices” instead of the full path.
    fn short(&self, p: &Path) -> String { let s = p.strip_prefix(&self.o.places.home).map(|r| Path::new("~").join(r)).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_string(); s.trim_start_matches(r"\\?\").to_string() }
    fn grant(&self, a: &Value, f: impl FnOnce(&mut Grant)) -> Res<()> { let id = text(a, "id")?; self.edit("folders", |l: &mut Vec<Grant>| l.iter_mut().find(|g| g.id == id).map(f).ok_or_else(|| fail("not_found", "This access is no longer there")))?; self.changed("folders"); Ok(()) }
    fn folder_add(self: &Arc<Self>, a: &Value) -> Res<Value> {
        let inst = text(a, "installation_id")?; let ag = self.agent(&inst)?; let wants_write = needs(&ag.manifest, "device.folder_write"); let write = a["write"].as_bool().unwrap_or(false) && wants_write;
        let until = a["days"].as_i64().filter(|d| (1..=365).contains(d)).map(|d| now() + d * DAY);
        let Some(p) = self.o.shell.pick_folder() else { return Err(fail("cancelled", "No folder was chosen")) };
        let g = give(&self.o.places, &self.list("folders"), &p, &inst, &ag.name, write, until, now())?; let v = json!({ "id": g.id, "label": g.label });
        self.edit("folders", |l: &mut Vec<Grant>| { l.retain(|x| !(x.installation_id == inst && x.path == g.path)); l.push(g) }); self.changed("folders");
        let me = self.clone(); std::thread::spawn(move || me.tick()); Ok(v)
    }
    fn open_folders(&self, inst: &str) -> Vec<Opened> {
        self.edit("folders", |l: &mut Vec<Grant>| { refresh(l, now()); l.iter_mut().filter(|g| g.installation_id == inst).filter_map(|g| { let f = g.open(now()).ok()?; g.used_at = Some(now()); Some(Opened { id: g.id.clone(), label: g.label.clone(), write: g.write, folder: f }) }).collect() })
    }

    // ---- local agents (D-07) ----
    /// The list of local agents with their signatures. The platform says which versions are still allowed.
    fn agents(&self, fresh: bool) -> Res<Agents> {
        let old: Agents = self.store.get("agents").unwrap_or_default(); if !fresh && now() - old.at < 30_000 { return Ok(old); }
        match self.hear(self.client.get("/v1/device/agents")) {
            Ok(v) => {
                let a = Agents { at: now(), items: serde_json::from_value(v["items"].clone()).unwrap_or_default() }; self.store.put("agents", &a)?;
                // A version that was called back stops at once, and so does an agent that was removed or paused.
                let live: Vec<LocalRun> = self.list::<LocalRun>("runs").into_iter().filter(|r| self.running.lock().unwrap().contains_key(&r.id)).collect();
                for r in live { match a.items.iter().find(|x| x.installation_id == r.installation_id) { Some(x) if x.allowed => {} x => self.stop(&r.id, x.and_then(|x| x.reason.as_deref()).unwrap_or("This agent is no longer on this computer")) } }
                Ok(a)
            }
            Err(e) if e.status == 0 && old.at > 0 => Ok(old), Err(e) => Err(e),
        }
    }
    fn agent(&self, inst: &str) -> Res<LocalAgent> { self.agents(false)?.items.into_iter().find(|a| a.installation_id == inst).ok_or_else(|| fail("not_found", "This agent doesn’t work on this computer")) }
    fn local(&self) -> Value {
        let a = self.agents(false).unwrap_or_default(); let runs: Vec<LocalRun> = self.list("runs"); let live = self.running.lock().unwrap(); let mut sys = self.load.lock().unwrap(); let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1) as f32;
        let pids: Vec<sysinfo::Pid> = live.values().map(|s| s.pid.load(std::sync::atomic::Ordering::SeqCst)).filter(|p| *p > 0).map(sysinfo::Pid::from_u32).collect(); sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&pids), true);
        let items: Vec<Value> = a.items.iter().map(|x| {
            let run = runs.iter().rev().find(|r| r.installation_id == x.installation_id); let p = run.and_then(|r| live.get(&r.id)).and_then(|s| sys.process(sysinfo::Pid::from_u32(s.pid.load(std::sync::atomic::Ordering::SeqCst))));
            let signature = self.store.get_bytes(&format!("packages/{}", x.version_id)).map(|b| if check(&self.o.trusted, &x.signed(), &b).is_ok() { "right" } else { "wrong" }).unwrap_or("later");
            json!({ "installation_id": x.installation_id, "name": x.name, "slug": x.slug, "icon": x.icon, "cover": x.cover, "supplier": x.supplier, "version": x.version, "latest": x.latest, "allowed": x.allowed && self.o.policy.local_agents != Some(false), "reason": if self.o.policy.local_agents == Some(false) { Some("Your company doesn’t allow agents on this computer".to_string()) } else { x.reason.clone() }, "status": x.status, "accesses": x.accesses, "signature": signature, "wants_write": needs(&x.manifest, "device.folder_write"), "online": online(&x.manifest), "agent_id": x.agent_id,
                "run": run, "cpu": p.map(|p| p.cpu_usage() / cores), "memory_mb": p.map(|p| p.memory() >> 20) })
        }).collect();
        json!({ "items": items, "checked_at": a.at, "allowed": self.o.policy.local_agents != Some(false) })
    }
    fn run_set(&self, id: &str, f: impl FnOnce(&mut LocalRun)) { self.edit("runs", |l: &mut Vec<LocalRun>| { if let Some(r) = l.iter_mut().find(|r| r.id == id) { f(r) } }); self.changed("local"); }
    pub fn stop(&self, id: &str, why: &str) {
        let s = self.running.lock().unwrap().get(id).cloned(); if let Some(s) = s { s.now(); }
        self.run_set(id, |r| if r.finished_at.is_none() { r.status = "stopped".into(); r.error = Some(why.into()); r.finished_at = Some(now()); });
        self.edit("plans", |l: &mut Vec<Plan>| for p in l.iter_mut().filter(|p| p.run_id == id && p.status == Status::Waiting) { p.status = Status::Cancelled; });
        if !id.starts_with("local-") { self.tell(&format!("/v1/runs/{id}/cancel"), json!({}), None); }
    }
    fn stop_all(&self) { let l: Vec<Stop> = self.running.lock().unwrap().values().cloned().collect(); for s in l { s.now(); } }
    /// Agents on this computer stop together with the window. Tasks in the cloud go on.
    fn stop_local(&self, why: &str) { let l: Vec<String> = self.running.lock().unwrap().keys().cloned().collect(); for id in l { self.stop(&id, why); } }
    pub fn working(&self) -> usize { self.running.lock().unwrap().len() }
    fn local_remove(&self, inst: &str) -> Res<()> {
        for r in self.list::<LocalRun>("runs").iter().filter(|r| r.installation_id == inst && r.finished_at.is_none()) { self.stop(&r.id, "You removed this agent"); }
        self.hear(self.client.call("DELETE", &format!("/v1/installations/{inst}"), None, Some(&new_id())))?; self.edit("folders", |l: &mut Vec<Grant>| l.retain(|g| g.installation_id != inst)); self.agents(true)?; self.changed("local"); Ok(())
    }
    /// Gives a task to a local agent. Without a network it starts here, and the platform hears about it later.
    fn local_run(self: &Arc<Self>, a: &Value) -> Res<Value> {
        let (inst, task) = (text(a, "installation_id")?, text(a, "task")?); let key = a["key"].as_str().map(String::from).unwrap_or_else(new_id);
        match self.hear(self.client.call("POST", "/v1/runs", Some(&json!({ "installation_id": inst, "task": task, "trigger": "button" })), Some(&key))) {
            Ok(r) => { let me = self.clone(); std::thread::spawn(move || me.waiting()); Ok(json!({ "run_id": r["id"] })) }
            Err(e) if e.status == 0 => {
                let list: Agents = self.store.get("agents").unwrap_or_default(); let x = list.items.iter().find(|x| x.installation_id == inst).cloned().ok_or_else(|| e.clone())?;
                if !x.allowed || x.status != "active" || now() - list.at > OFFLINE_TRUST || self.store.get_bytes(&format!("packages/{}", x.version_id)).is_none() { return Err(e); }
                let id = format!("local-{key}"); self.tell("/v1/runs", json!({ "installation_id": inst, "task": task, "trigger": "button" }), Some(id.clone())); let me = self.clone(); let run = id.clone(); std::thread::spawn(move || me.work(&run, x, task, true)); Ok(json!({ "run_id": id, "offline": true }))
            }
            Err(e) => Err(e),
        }
    }
    /// Tasks that wait for this computer, wherever they were given.
    fn waiting(self: &Arc<Self>) {
        let Ok(v) = self.hear(self.client.get("/v1/device/runs")) else { return }; let known: HashMap<String, String> = self.store.get("late_runs").unwrap_or_default();
        for r in v["items"].as_array().cloned().unwrap_or_default() {
            let id = r["id"].as_str().unwrap_or("").to_string(); let inst = r["installation_id"].as_str().unwrap_or("").to_string();
            if self.running.lock().unwrap().contains_key(&id) || self.list::<LocalRun>("runs").iter().any(|x| x.id == id && x.finished_at.is_some()) || self.list::<Late>("late").iter().any(|l| l.path.contains(&id)) || known.values().any(|v| *v == id) { continue; }
            let mut x: LocalAgent = self.agents(false).ok().and_then(|a| a.items.into_iter().find(|a| a.installation_id == inst)).unwrap_or_default();
            for (k, t) in [("version_id", &mut x.version_id), ("version", &mut x.version), ("package_hash", &mut x.package_hash), ("signature_build", &mut x.signature_build), ("signature_release", &mut x.signature_release), ("agent_id", &mut x.agent_id), ("agent", &mut x.name)] { if let Some(s) = r[k].as_str() { *t = s.into(); } }
            x.manifest = r["manifest"].clone(); x.installation_id = inst; let me = self.clone(); let task = r["task"].as_str().unwrap_or("").to_string(); std::thread::spawn(move || me.work(&id, x, task, false));
        }
    }
    /// Starts the process again only after the file, the manifest and both signatures were checked (SEC-4).
    fn package(&self, x: &LocalAgent, offline: bool) -> Res<Vec<u8>> {
        let name = format!("packages/{}", x.version_id); let s = x.signed();
        if let Some(b) = self.store.get_bytes(&name) { if check(&self.o.trusted, &s, &b).is_ok() { return Ok(b); } self.store.delete(&name); }
        if offline { return Err(fail("offline", "The agent is not on this computer yet. Connect to the internet once")); }
        let b = self.client.bytes("GET", &format!("/v1/device/packages/{}", x.version_id), None, None)?; check(&self.o.trusted, &s, &b)?; self.store.put_bytes(&name, &b)?; Ok(b)
    }
    fn work(self: &Arc<Self>, id: &str, x: LocalAgent, task: String, offline: bool) {
        let stop = Stop::default(); { let mut l = self.running.lock().unwrap(); if l.contains_key(id) { return; } l.insert(id.into(), stop.clone()); }
        self.edit("runs", |l: &mut Vec<LocalRun>| { let run = LocalRun { id: id.into(), installation_id: x.installation_id.clone(), agent: x.name.clone(), task: task.clone(), status: "starting".into(), progress: String::new(), started_at: now(), finished_at: None, error: None, output: None, plan_id: None, offline }; l.retain(|r| r.id != id); l.push(run); let n = l.len(); if n > 60 { l.drain(..n - 60); } }); self.changed("local");
        let r = self.work_inside(id, &x, &task, offline, &stop); self.running.lock().unwrap().remove(id);
        match r {
            Ok(()) => {}
            // The task waits until the person chooses a folder.
            Err(e) if e.code == "needs_folder" => { self.run_set(id, |r| r.status = "needs_folder".into()); if self.seen.lock().unwrap().insert(format!("folder:{id}")) { self.o.shell.notify(&x.name, "Choose a folder for this agent, and it will start", "/folders"); } }
            Err(e) if !offline && ["offline", "taken", "finished", "stopped"].contains(&e.code.as_str()) && !stop.stopped() => { self.edit("runs", |l: &mut Vec<LocalRun>| l.retain(|r| r.id != id)); self.changed("local"); }
            Err(e) => {
                if e.code != "stopped" { self.troubles.add("local_agent", &e.code); self.run_set(id, |r| { r.status = "failed".into(); r.error = Some(e.message.clone()); r.finished_at = Some(now()); }); self.tell(&format!("/v1/runs/{id}/finish"), json!({ "ok": false, "error": e.message.chars().take(300).collect::<String>(), "code": e.code }), None); self.o.shell.notify(&x.name, "The task didn’t work", "/"); }
            }
        }
    }
    fn work_inside(self: &Arc<Self>, id: &str, x: &LocalAgent, task: &str, offline: bool, stop: &Stop) -> Res<()> {
        if self.o.policy.local_agents == Some(false) { return Err(fail("company", "Your company doesn’t allow agents on this computer")); }
        let folders = self.open_folders(&x.installation_id); if folders.is_empty() { return Err(fail("needs_folder", "Choose a folder for this agent")); }
        let tgz = self.package(x, offline)?; let module = crate::package::module(&tgz, x.manifest["entry"].as_str().unwrap_or("agent.wasm"))?;
        // From here the task belongs to this computer. Another one of the same person leaves it.
        if !offline { self.client.post(&format!("/v1/runs/{id}/claim"), json!({}))?; }
        self.run_set(id, |r| r.status = "working".into());
        let limits = Limits { seconds: x.manifest["limits"]["max_run_seconds"].as_u64().unwrap_or(120), requests: 60_000 }; let mut seq = 0u32; let reads = needs(&x.manifest, "device.folder_read") || needs(&x.manifest, "device.folder_write");
        let args: Vec<&str> = self.o.exe_args.iter().map(String::as_str).collect(); let mut last = String::new();
        let input = json!({ "task": task, "settings": {}, "folders": folders.iter().map(|f| json!({ "name": f.label, "write": f.write })).collect::<Vec<_>>(), "now": now() });
        let out = agent::run(&self.o.exe, &args, &module, &input, &limits, stop, &mut |method, p| {
            match method {
                "files.list" | "files.read" | "files.hash" if !reads => Err(fail("no_access", "The agent didn’t ask for access to folders")),
                "files.list" => { let mut items = vec![]; let (mut hidden, mut more) = (0, false); for f in &folders { let l = f.folder.list()?; hidden += l.closed; more |= l.more; items.extend(l.items.into_iter().map(|i| json!({ "path": format!("{}/{}", f.label, i.path), "folder": i.folder, "size": i.size, "modified": i.modified }))); } Ok(json!({ "items": items, "closed": hidden, "more": more })) }
                "files.read" => { let path = text(p, "path")?; let (f, rel) = plan::find(&folders, &path)?; let (b, more) = f.folder.read(rel, p["max"].as_u64().unwrap_or(1 << 20).min(8 << 20))?; Ok(match String::from_utf8(b) { Ok(t) => json!({ "text": t, "more": more }), Err(e) => json!({ "content_base64": STANDARD.encode(e.as_bytes()), "more": more }) }) }
                "files.hash" => { let path = text(p, "path")?; let (f, rel) = plan::find(&folders, &path)?; Ok(json!({ "sha256": f.folder.hash(rel)? })) }
                "progress" => { let t: String = p["text"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(200).collect(); if t != last { last = t.clone(); self.run_set(id, |r| r.progress = t); } Ok(Value::Null) }
                "log" => Ok(Value::Null),
                "model.complete" | "tools.call" | "http.fetch" => { if offline { return Err(fail("offline", "There is no internet connection")); } seq += 1; self.ask(id, seq, method, p, stop) }
                _ => Err(fail("unknown", "Unknown request")),
            }
        })?;
        let answer: String = out["answer"].as_str().unwrap_or("The task is done").chars().take(100_000).collect();
        let wishes: Vec<Wish> = match out.get("changes") { None | Some(Value::Null) => vec![], Some(c) => serde_json::from_value(c.clone()).map_err(|_| fail("bad_plan", "The agent made a plan that can’t be read"))? };
        if wishes.is_empty() { return self.end(id, &x.name, &answer, None); }
        if !needs(&x.manifest, "device.folder_write") { return Err(fail("bad_plan", "The agent planned changes, but it may only read")); }
        let changes = plan::make(&folders, wishes)?; if stop.stopped() { return Err(fail("stopped", "You stopped this task")); }
        let p = Plan { id: new_id(), run_id: id.into(), installation_id: x.installation_id.clone(), agent: x.name.clone(), created_at: now(), note: answer.clone(), status: Status::Waiting, changes };
        let all: HashSet<u32> = p.changes.iter().filter(|c| c.marked()).map(|c| c.n).collect(); let n = plan::count(&p.changes, &all); let sum = plan::summary(&p.changes.iter().filter(|c| c.marked()).collect::<Vec<_>>()); let pid = p.id.clone();
        self.edit("plans", |l: &mut Vec<Plan>| { l.retain(|q| q.status == Status::Waiting); l.push(p); }); self.run_set(id, |r| { r.status = "plan".into(); r.plan_id = Some(pid.clone()); r.output = Some(answer.clone()); r.progress = sum.clone(); });
        self.tell(&format!("/v1/runs/{id}/plan"), json!(n), None); self.o.shell.emit("plan", json!({ "id": pid })); if self.settings().notify_approvals { self.o.shell.notify(&x.name, "Waits for your decision", &format!("/plan/{pid}")); } Ok(())
    }
    /// A request that only the platform can answer: a model, a connected account, an address from the manifest.
    fn ask(&self, id: &str, seq: u32, method: &str, p: &Value, stop: &Stop) -> Res<Value> {
        let body = json!({ "seq": seq, "method": method, "params": p }); let mut wait = 1;
        loop {
            if stop.stopped() { return Err(fail("stopped", "You stopped this task")); }
            match self.client.call("POST", &format!("/v1/runs/{id}/calls"), Some(&body), None) {
                Ok(r) => match r["status"].as_str() { Some("ok") => { let a = &r["answer"]; return if a["ok"].as_bool() == Some(true) { Ok(a["result"].clone()) } else { Err(fail(a["code"].as_str().unwrap_or("error"), a["error"].as_str().unwrap_or("The request didn’t work"))) } } Some("stopped") => { let why = r["reason"].as_str().unwrap_or("This task was stopped").to_string(); self.run_set(id, |r| { r.status = "stopped".into(); r.error = Some(why); r.finished_at = Some(now()); }); stop.now(); return Err(fail("stopped", "This task was stopped")); } _ => { self.run_set(id, |r| r.progress = "Waiting for your approval".into()); } },
                Err(e) if e.status == 0 => {} // the same number is asked again, so nothing happens twice
                Err(e) => return Err(e),
            }
            std::thread::sleep(Duration::from_millis(wait * 500)); wait = (wait + 1).min(8);
        }
    }
    fn end(&self, id: &str, agent: &str, output: &str, changes: Option<Value>) -> Res<()> {
        self.run_set(id, |r| { r.status = "done".into(); r.output = Some(output.into()); r.finished_at = Some(now()); r.progress = String::new(); });
        self.tell(&format!("/v1/runs/{id}/finish"), json!({ "ok": true, "output": output, "changes": changes }), None); self.seen.lock().unwrap().insert(format!("done:{id}")); if self.settings().notify_results { self.o.shell.notify(agent, "The task is done", &format!("/run/{id}")); } Ok(())
    }
    /// Sends something to the platform now or, without a network, a little later and in the same order.
    fn tell(&self, path: &str, body: Value, run_of: Option<String>) { self.edit("late", |l: &mut Vec<Late>| l.push(Late { key: run_of.as_deref().and_then(|r| r.strip_prefix("local-")).map(String::from).unwrap_or_else(new_id), path: path.into(), body, run_of })); self.send_late(); }
    fn send_late(&self) {
        static ONE: Mutex<()> = Mutex::new(()); let Ok(_g) = ONE.try_lock() else { return };
        while let Some(x) = self.list::<Late>("late").first().cloned() {
            let known: HashMap<String, String> = self.store.get("late_runs").unwrap_or_default(); let mut path = x.path.clone(); let mut lost = false;
            if let Some(i) = path.find("local-") { let id: String = path[i..].chars().take_while(|c| *c != '/').collect(); match known.get(&id) { Some(n) => path = path.replace(&id, n), None => lost = true } }
            if !lost { match self.client.call("POST", &path, Some(&x.body), Some(&x.key)) {
                Ok(r) => if let (Some(l), Some(n)) = (&x.run_of, r["id"].as_str()) { let mut k = known; k.insert(l.clone(), n.into()); let _ = self.store.put("late_runs", &k); },
                Err(e) if e.status == 0 || e.status >= 500 || e.status == 429 => return,
                Err(e) => self.troubles.add("late", &e.code),
            } }
            self.edit("late", |l: &mut Vec<Late>| { if !l.is_empty() { l.remove(0); } });
        }
    }

    // ---- the plan of changes (D-06) ----
    fn plan(&self, a: &Value) -> Res<Plan> { let id = text(a, "id")?; self.list::<Plan>("plans").into_iter().find(|p| p.id == id).ok_or_else(|| fail("not_found", "This plan is no longer there")) }
    fn plan_get(&self, a: &Value) -> Res<Value> {
        let p = self.plan(a)?; let changes: Vec<Value> = p.changes.iter().map(|c| json!({ "n": c.n, "op": c.op, "folder": c.label, "from": c.from, "to": c.to, "reason": c.reason, "size": c.size, "replaces": c.over.as_ref().map(|o| json!({ "size": o.size, "modified": o.modified })), "refused": c.refused, "marked": c.marked(),
            "preview": c.data.as_ref().and_then(|d| STANDARD.decode(d).ok()).and_then(|d| String::from_utf8(d).ok()).map(|t| t.chars().take(400).collect::<String>()) })).collect();
        Ok(json!({ "id": p.id, "agent": p.agent, "run_id": p.run_id, "installation_id": p.installation_id, "at": p.created_at, "until": p.created_at + RUN_LIFE, "note": p.note, "status": p.status, "changes": changes }))
    }
    fn plan_take(&self, id: &str, to: Status) -> Res<Plan> { self.edit("plans", |l: &mut Vec<Plan>| match l.iter_mut().find(|p| p.id == id) { Some(p) if p.status == Status::Waiting => { p.status = to; Ok(p.clone()) } Some(_) => Err(fail("decided", "This plan was already carried out or cancelled")), None => Err(fail("not_found", "This plan is no longer there")) }) }
    fn plan_apply(&self, a: &Value) -> Res<Value> {
        let chosen: HashSet<u32> = a["chosen"].as_array().map(|l| l.iter().filter_map(|n| n.as_u64().map(|n| n as u32)).collect()).unwrap_or_default(); if chosen.is_empty() { return Err(fail("invalid_input", "Choose at least one change")); }
        let p = self.plan(a)?; if now() - p.created_at > RUN_LIFE { return Err(fail("expired", "This plan is older than 24 hours. Ask the agent again")); }
        let folders = self.open_folders(&p.installation_id); if !p.changes.iter().filter(|c| chosen.contains(&c.n)).all(|c| folders.iter().any(|f| f.id == c.folder && f.write)) { return Err(fail("folder_ended", "The agent may no longer change this folder. Give access again")); }
        let p = self.plan_take(&p.id, Status::Applied)?; let mut j = Journal::start(&p, &chosen, &folders, now())?;
        let shell = self.o.shell.clone(); let pid = p.id.clone(); let mut last = std::time::Instant::now();
        undo::apply(&p, &mut j, &folders, &*self.o.trash, &mut |j| { self.edit("undo", |l: &mut Vec<Journal>| { l.retain(|x| x.id != j.id); l.push(j.clone()); }); Ok(()) }, &mut |n, of| if n == of || last.elapsed().as_millis() > 100 { last = std::time::Instant::now(); shell.emit("applying", json!({ "id": pid, "done": n, "of": of })); })?;
        self.edit("plans", |l: &mut Vec<Plan>| l.retain(|x| x.id != p.id)); let result = j.result();
        self.end(&p.run_id, &p.agent, &format!("{}\n\n{result}.", p.note.trim()), Some(json!({ "moved": j.done(Op::Move), "trashed": j.done(Op::Trash), "written": j.done(Op::Write), "skipped": j.skipped() })))?; self.changed("undo");
        Ok(json!({ "id": j.id, "result": result, "skipped": j.entries.iter().filter_map(|e| match &e.state { State::Skipped(w) => Some(json!({ "n": e.n, "name": e.from.as_ref().or(e.to.as_ref()), "why": w })), _ => None }).collect::<Vec<_>>() }))
    }
    fn plan_cancel(&self, a: &Value) -> Res<Value> { let p = self.plan_take(&text(a, "id")?, Status::Cancelled)?; self.end(&p.run_id, &p.agent, &format!("{}\n\nYou cancelled the plan. Nothing was changed.", p.note.trim()), None)?; Ok(json!({ "ok": true })) }

    // ---- undo (D-08) ----
    fn undo_list(&self) -> Value {
        json!({ "items": self.edit("undo", |l: &mut Vec<Journal>| { l.retain(|j| now() - j.at < undo::KEEP); l.clone() }).iter().rev().map(|j| json!({ "id": j.id, "agent": j.agent, "installation_id": j.installation_id, "at": j.at, "until": j.at + undo::KEEP, "result": j.result(), "files": j.entries.iter().filter(|e| !matches!(e.state, State::Skipped(_))).count(), "open": j.entries.iter().filter(|e| e.state == State::Done).count(), "restored": j.entries.iter().filter(|e| matches!(e.state, State::Restored(_))).count() })).collect::<Vec<_>>() })
    }
    fn journal(&self, a: &Value) -> Res<Journal> { let id = text(a, "id")?; self.list::<Journal>("undo").into_iter().find(|j| j.id == id).ok_or_else(|| fail("not_found", "This run is no longer in the list")) }
    fn journal_save(&self, j: &Journal) { self.edit("undo", |l: &mut Vec<Journal>| if let Some(x) = l.iter_mut().find(|x| x.id == j.id) { *x = j.clone(); }); }
    fn undo_get(&self, a: &Value) -> Res<Value> {
        let j = self.journal(a)?; let label = |id: &str| j.places.iter().find(|p| p.id == id).map(|p| p.label.clone()).unwrap_or_default();
        Ok(json!({ "id": j.id, "agent": j.agent, "at": j.at, "until": j.at + undo::KEEP, "result": j.result(), "files": j.entries.iter().map(|e| { let c = undo::can(&j, e); json!({ "n": e.n, "op": e.op, "folder": label(&e.folder), "from": e.from, "to": e.to, "reason": e.reason, "size": e.size, "state": e.state.word(), "now_at": if let State::Restored(at) = &e.state { json!(at) } else { Value::Null }, "replaced": e.op != Op::Trash && e.trash.is_some(), "can": c.is_ok(), "why": c.err() }) }).collect::<Vec<_>>() }))
    }
    fn undo_file(&self, a: &Value) -> Res<Value> { let mut j = self.journal(a)?; let r = undo::restore(&mut j, a["n"].as_u64().unwrap_or(u64::MAX) as u32, &*self.o.trash); self.journal_save(&j); let at = r?; self.tell(&format!("/v1/runs/{}/undone", j.run_id), json!({ "files": 1 }), None); self.changed("undo"); Ok(json!({ "at": at })) }
    fn undo_run(&self, a: &Value) -> Res<Value> { let mut j = self.journal(a)?; let r = undo::undo(&mut j, &*self.o.trash, &mut |j| { self.journal_save(j); Ok(()) })?; if r.restored > 0 { self.tell(&format!("/v1/runs/{}/undone", j.run_id), json!({ "files": r.restored }), None); } self.changed("undo"); Ok(json!(r)) }
    fn undo_show(&self, a: &Value) -> Res<Value> {
        let j = self.journal(a)?; let n = a["n"].as_u64().unwrap_or(u64::MAX) as u32; let e = j.entries.iter().find(|e| e.n == n).ok_or_else(|| fail("not_found", "This file is not in the list"))?; let p = j.places.iter().find(|p| p.id == e.folder).ok_or_else(crate::folder::moved)?; let f = Folder::open_known(&p.path, &p.identity)?;
        let rel = match &e.state { State::Restored(at) if f.taken(at).unwrap_or(false) => Some(at), _ => e.to.as_ref().filter(|t| f.taken(t).unwrap_or(false)).or(e.from.as_ref().filter(|t| f.taken(t).unwrap_or(false))) }; self.o.shell.reveal(&rel.map(|r| f.real(r)).unwrap_or_else(|| f.path.clone())); Ok(json!({ "ok": true }))
    }

    // ---- settings and the report (D-10) ----
    fn settings_set(&self, a: &Value) -> Res<Value> {
        let locked = self.o.policy.locked(); let o = a.as_object().ok_or_else(|| fail("invalid_input", "This request can’t be read"))?; if o.keys().any(|k| locked.contains(&k.as_str())) { return Err(fail("managed", "Managed by your company")); }
        let old = self.settings.lock().unwrap().clone(); let mut v = serde_json::to_value(&old)?; for (k, x) in o { v[k.as_str()] = x.clone(); } let new: Settings = serde_json::from_value(v).map_err(|_| fail("invalid_input", "This setting can’t be saved"))?;
        if !(["system", "none"].contains(&new.proxy.as_str()) || ureq::Proxy::new(&new.proxy).is_ok()) { return Err(fail("invalid_input", "Write the address of the proxy as http://host:port")); }
        if new.lock_minutes > 480 { return Err(fail("invalid_input", "Choose up to 8 hours")); }
        let eff = new.clone().with(&self.o.policy);
        match self.o.shell.use_settings(&eff) { Ok(()) => *self.shortcut_ok.lock().unwrap() = true, Err(e) => { if e.code == "shortcut_taken" && old.shortcut != new.shortcut { let _ = self.o.shell.use_settings(&old.clone().with(&self.o.policy)); } else { *self.shortcut_ok.lock().unwrap() = false; } if o.contains_key("shortcut") || e.code != "shortcut_taken" { return Err(e); } } }
        if old.proxy != new.proxy { self.client.set_proxy(&eff.proxy); } new.save(&self.o.data)?; *self.settings.lock().unwrap() = new; self.changed("settings"); Ok(self.state())
    }
    fn report(&self) -> Res<String> {
        if self.o.policy.diagnostics == Some(false) { return Err(fail("managed", "Your company turned off reports")); } let (system, processor, memory_mb, free_memory_mb) = crate::report::system(); let s = self.settings();
        Ok(serde_json::to_string_pretty(&Report { app: crate::report::app(), system, processor, memory_mb, free_memory_mb, open_minutes: (now() - self.opened_at) / 60_000, local_agents: self.store.get::<Agents>("agents").map(|a| a.items.len()).unwrap_or(0), folders: self.list::<Grant>("folders").len(), plans_waiting: self.list::<Plan>("plans").len(), runs_to_undo: self.list::<Journal>("undo").len(), shortcut_works: *self.shortcut_ok.lock().unwrap(), proxy: if ["system", "none"].contains(&s.proxy.as_str()) { s.proxy } else { "own address".into() }, managed: self.o.policy != Policy::default(), last_update_check: self.store.get("update_checked"), errors: self.troubles.list() })?)
    }
    fn report_send(&self, a: &Value) -> Res<Value> { let note: String = a["note"].as_str().unwrap_or("").chars().take(1500).collect(); let t = format!("{}\n\n{}", if note.trim().is_empty() { "A report from the desktop app" } else { note.trim() }, self.report()?); let r = self.hear(self.client.post("/v1/cases", json!({ "kind": "support", "subject": "Report from the desktop app", "category": "other", "text": t.chars().take(4000).collect::<String>() })))?; Ok(json!({ "number": r["number"], "id": r["id"] })) }

    // ---- updates (D-09) ----
    pub fn updates_dir(&self) -> PathBuf { self.o.data.join("updates") }
    fn update_state(&self) -> Value { let o = self.offer.lock().unwrap().clone(); let ready = o.as_ref().is_some_and(|o| self.updates_dir().join(format!("{}.bin", o.version)).exists()); json!({ "offer": o.as_ref().map(|o| json!({ "version": o.version, "notes": o.notes, "size": o.size, "released_at": o.released_at, "security": o.security, "reason": o.reason, "must_by": o.must_by, "held_until": o.held_until, "required": o.required(now()) })), "ready": ready, "checked_at": self.store.get::<i64>("update_checked"), "available": self.o.updates.is_some() }) }
    fn update_check(&self, force: bool) -> Res<()> {
        let Some((url, key)) = &self.o.updates else { return Ok(()) }; let last: i64 = self.store.get("update_checked").unwrap_or(0); if !force && now() - last < 6 * 3600 * 1000 && self.offer.lock().unwrap().is_some() == (last == 0) { return Ok(()); }
        if !force && now() - last < 6 * 3600 * 1000 && last > 0 && self.seen.lock().unwrap().contains("update") { return Ok(()); }
        let _one = self.updating.lock().unwrap(); let j = self.client.download(url, 1 << 20)?; let sig = self.client.download(&format!("{url}.minisig"), 1 << 14)?; let f = update::feed(key, &j, &String::from_utf8_lossy(&sig))?; let v = f.version.to_string();
        let mut first: HashMap<String, i64> = self.store.get("update_seen").unwrap_or_default(); let seen = *first.entry(v.clone()).or_insert_with(now); let _ = self.store.put("update_seen", &first); let _ = self.store.put("update_checked", &now()); self.seen.lock().unwrap().insert("update".into());
        let current: semver::Version = VERSION.parse().map_err(|_| fail("update", "The version can’t be read"))?; let o = update::offer(&current, &f, &Guard::load(&self.updates_dir()).bad, &update::target(), self.o.policy.delay(), seen, now());
        if let Some(o) = &o { if o.held_until.is_none() { let at = self.updates_dir().join(format!("{v}.bin")); if !at.exists() { let b = self.client.download(&o.url, 300 << 20)?; update::accept(key, &current, o, &b)?; std::fs::create_dir_all(self.updates_dir())?; let t = at.with_extension("part"); std::fs::write(&t, b)?; std::fs::rename(t, at)?; } } }
        *self.offer.lock().unwrap() = o; self.changed("update"); Ok(())
    }
    pub fn update_install(&self) -> Res<Value> {
        let (Some(o), Some((_, key))) = (self.offer.lock().unwrap().clone(), self.o.updates.as_ref()) else { return Err(fail("update", "There is no update to install")) }; let dir = self.updates_dir(); let at = dir.join(format!("{}.bin", o.version));
        // The file lay on the disk, so it is checked once more right before the installer gets it.
        let b = std::fs::read(&at).map_err(|_| fail("update", "The update is not downloaded yet"))?; if let Err(e) = update::accept(key, &VERSION.parse().map_err(|_| fail("update", "The version can’t be read"))?, &o, &b) { let _ = std::fs::remove_file(&at); return Err(e); }
        self.stop_all(); self.o.shell.install(&at, &o.version)?; Ok(json!({ "ok": true }))
    }
    /// “Update on quit”: also when nobody pressed anything, because the file is ready and checked.
    pub fn update_waits(&self) -> bool { self.update_state()["ready"].as_bool() == Some(true) }

    // ---- all agents of this person (D-04) ----
    fn pause_all(&self) -> Res<Value> {
        for r in self.list::<LocalRun>("runs").iter().filter(|r| r.finished_at.is_none()) { self.stop(&r.id, "You paused all agents"); }
        let l = self.hear(self.client.get("/v1/installations?limit=100&status=active"))?; let mut done: Vec<String> = self.store.get("paused").unwrap_or_default(); let mut n = 0;
        for i in l["items"].as_array().into_iter().flatten() { let Some(id) = i["id"].as_str() else { continue }; if i["mine"].as_bool() == Some(false) { continue; } if self.client.post(&format!("/v1/installations/{id}/pause"), json!({})).is_ok() { n += 1; if !done.iter().any(|d| d == id) { done.push(id.into()); } } }
        self.store.put("paused", &done)?; self.changed("agents"); Ok(json!({ "paused": n }))
    }
    fn resume_all(&self) -> Res<Value> { let l: Vec<String> = self.store.get("paused").unwrap_or_default(); let mut left = vec![]; for id in &l { if let Err(e) = self.client.post(&format!("/v1/installations/{id}/ready"), json!({})) { if e.status == 0 { left.push(id.clone()); } } } let n = l.len() - left.len(); self.store.put("paused", &left)?; self.changed("agents"); Ok(json!({ "resumed": n })) }
    /// What the icon near the clock shows (D-04).
    pub fn tray(&self) -> Value { self.news(true); self.near.lock().unwrap().clone() }
    /// Asks the platform what waits and what is ready, and tells the person once about each. A locked screen shows no details, so none are in the message.
    fn news(&self, now_please: bool) {
        if !self.client.signed_in() { return self.near_is(json!({ "signed_in": false })); }
        { let mut at = self.news_at.lock().unwrap(); if !now_please && now() - *at < 30_000 { return; } *at = now(); }
        let g = |p: &str| self.client.get(p).ok().and_then(|v| v["items"].as_array().cloned()); let (Some(asks), Some(live), Some(done)) = (g("/v1/approvals?status=pending&limit=50"), g("/v1/runs?status=running&limit=20"), g("/v1/runs?status=succeeded&limit=3")) else { return }; let first = self.near.lock().unwrap()["signed_in"] != true;
        let tell = |l: &[Value], kind: &str, on: bool, text: &str, link: &str| for x in l { let Some(id) = x["id"].as_str() else { continue }; if self.seen.lock().unwrap().insert(format!("{kind}:{id}")) && !first && on { self.o.shell.notify(x["agent"].as_str().unwrap_or("Agentut"), text, &format!("{link}/{id}")); } };
        let s = self.settings(); tell(&asks, "ask", s.notify_approvals, "Waits for your decision", "/approval"); tell(&done, "done", s.notify_results, "The task is done", "/run");
        let plans = self.list::<Plan>("plans").iter().filter(|p| p.status == Status::Waiting).count();
        self.near_is(json!({ "signed_in": true, "working": live.iter().map(|r| json!({ "id": r["id"], "agent": r["agent"], "installation_id": r["installation_id"] })).collect::<Vec<_>>(), "waiting": asks.len() + plans, "plans": plans, "results": done.iter().map(|r| json!({ "id": r["id"], "agent": r["agent"], "at": r["finished_at"], "installation_id": r["installation_id"] })).collect::<Vec<_>>(), "paused": self.store.get::<Vec<String>>("paused").map(|p| p.len()).unwrap_or(0) }));
    }
    fn near_is(&self, v: Value) { let mut n = self.near.lock().unwrap(); if *n != v { *n = v.clone(); drop(n); self.o.shell.emit("tray", v); } }

    /// The company may keep its people on its own computers, and very old versions stop working (from 6 months).
    fn allowed(&self) -> Res<()> {
        match self.client.get("/v1/device/state") {
            Ok(v) => { let _ = self.store.put("allowed_at", &now()); if let Some(m) = v["minimum"].as_str() { let _ = self.store.put("minimum", &m); } Ok(()) }
            Err(e) => { if e.code == "unmanaged_device" { let _ = self.client.post("/v1/auth/logout", json!({ "audience": "app" })); self.gone(&e.message); } Err(e) }
        }
    }
    fn too_old(&self) -> bool { let min: Option<String> = self.store.get("minimum"); min.and_then(|m| m.parse::<semver::Version>().ok()).zip(VERSION.parse::<semver::Version>().ok()).is_some_and(|(m, v)| v < m) }

    // ---- in the background ----
    /// Called every few seconds and after each message of the platform about this computer.
    pub fn tick(self: &Arc<Self>) {
        if let Err(e) = self.update_check(false) { if e.status != 0 && e.code != "offline" { self.troubles.add("update", &e.code); } } if !self.client.signed_in() { return; }
        self.locked(false); self.tell_weak(); self.news(false);
        self.send_late(); if !self.client.signed_in() { return self.gone("Your session on this computer has ended"); }
        let ended = self.edit("folders", |l: &mut Vec<Grant>| { let had: Vec<String> = l.iter().filter(|g| g.ended.is_none()).map(|g| g.id.clone()).collect(); refresh(l, now()).then(|| l.iter().filter(|g| g.ended.is_some() && had.contains(&g.id)).map(|g| (g.agent.clone(), g.label.clone())).collect::<Vec<_>>()) });
        if let Some(l) = ended { for (agent, label) in l { self.o.shell.notify(&agent, &format!("The access to “{label}” has ended. Choose the folder again if the agent still needs it"), "/folders"); } self.changed("folders"); }
        let old: Vec<Plan> = self.edit("plans", |l: &mut Vec<Plan>| { let (keep, old) = l.drain(..).partition(|p| p.status != Status::Waiting || now() - p.created_at < RUN_LIFE); *l = keep; old });
        for p in old { self.run_set(&p.run_id, |r| { r.status = "stopped".into(); r.error = Some("Nobody looked at the plan within 24 hours. Nothing was changed".into()); r.finished_at = Some(now()); }); self.tell(&format!("/v1/runs/{}/cancel", p.run_id), json!({}), None); }
        if now() - self.store.get::<i64>("allowed_at").unwrap_or(0) > 3600 * 1000 && self.allowed().is_err_and(|e| e.code == "unmanaged_device") { return; }
        let _ = self.agents(false); if !self.too_old() { self.waiting(); }
    }
    pub fn session_ended() -> Fail { ended() }
}
/// May the agent send anything out of the computer: a model, an account or an address from its manifest.
fn online(m: &Value) -> bool { let some = |v: &Value| v.as_array().is_some_and(|l| !l.is_empty()); some(&m["models"]) || some(&m["network"]["allow"]) || m["permissions"].as_array().is_some_and(|l| l.iter().any(|p| !p["scope"].as_str().unwrap_or("").starts_with("device."))) }
fn needs(manifest: &Value, scope: &str) -> bool { manifest["permissions"].as_array().is_some_and(|l| l.iter().any(|p| p["scope"].as_str() == Some(scope))) }
