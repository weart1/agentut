//! The only door to the platform. The window never sees a token: it asks the core, and the core signs the request.
use crate::store::Store;
use crate::{fail, new_id, now, Fail, Res, VERSION};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone, Serialize, Deserialize)]
struct Tokens { access: String, refresh: String, until: i64 }
#[derive(Clone, Debug)]
pub struct Device { pub id: String, pub name: String, pub platform: &'static str }

pub struct Client { pub base: String, pub device: Device, store: Arc<Store>, http: Mutex<ureq::Agent>, tokens: Mutex<Option<Tokens>>, refreshing: Mutex<()>, managed: Option<String> }

fn offline() -> Fail { Fail { status: 0, code: "offline".into(), message: "We couldn’t reach Agentut. Check your connection. Nothing was changed".into(), details: Value::Null, request_id: None } }
fn agent(proxy: &str) -> ureq::Agent {
    let p = match proxy { "none" => None, "system" | "" => ureq::Proxy::try_from_env().or_else(|| system_proxy().and_then(|p| ureq::Proxy::new(&p).ok())), p => ureq::Proxy::new(p).ok() };
    ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(120))).timeout_connect(Some(Duration::from_secs(10))).http_status_as_error(false).max_redirects(3).tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build()).proxy(p).user_agent(format!("Agentut/{VERSION} ({}; desktop)", std::env::consts::OS)).build().into()
}
#[cfg(target_os = "macos")]
fn system_proxy() -> Option<String> {
    let t = String::from_utf8(std::process::Command::new("/usr/sbin/scutil").arg("--proxy").output().ok()?.stdout).ok()?;
    let v = |k: &str| t.lines().find_map(|l| l.trim().strip_prefix(k).and_then(|r| r.trim().strip_prefix(':')).map(|r| r.trim().to_string()));
    (v("HTTPSEnable")? == "1").then(|| format!("http://{}:{}", v("HTTPSProxy").unwrap_or_default(), v("HTTPSPort").unwrap_or_else(|| "80".into())))
}
#[cfg(windows)]
fn system_proxy() -> Option<String> {
    use windows::core::w; use windows::Win32::Foundation::ERROR_SUCCESS; use windows::Win32::System::Registry::*;
    let k = w!(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings"); let (mut on, mut s) = (0u32, 4u32); let mut b = [0u16; 512]; let mut n = 1024u32;
    unsafe {
        if RegGetValueW(HKEY_CURRENT_USER, k, w!("ProxyEnable"), RRF_RT_REG_DWORD, None, Some(&mut on as *mut _ as _), Some(&mut s)) != ERROR_SUCCESS || on == 0 { return None; }
        if RegGetValueW(HKEY_CURRENT_USER, k, w!("ProxyServer"), RRF_RT_REG_SZ, None, Some(b.as_mut_ptr() as _), Some(&mut n)) != ERROR_SUCCESS { return None; }
    }
    let t = String::from_utf16_lossy(&b[..(n as usize / 2).saturating_sub(1)]); let one = t.split(';').find_map(|p| p.strip_prefix("https=")).unwrap_or(if t.contains('=') { return None } else { &t }); Some(format!("http://{one}"))
}
#[cfg(not(any(target_os = "macos", windows)))]
fn system_proxy() -> Option<String> { None }

impl Client {
    pub fn new(base: String, store: Arc<Store>, proxy: &str, device_name: String, managed: Option<String>) -> Self {
        let id = store.get::<String>("device").unwrap_or_else(|| { let i = new_id(); let _ = store.put("device", &i); i });
        let platform = if cfg!(target_os = "macos") { "macos" } else { "windows" };
        Self { base, device: Device { id, name: device_name, platform }, tokens: Mutex::new(store.get("session")), store, http: Mutex::new(agent(proxy)), refreshing: Mutex::new(()), managed }
    }
    pub fn set_proxy(&self, p: &str) { *self.http.lock().unwrap() = agent(p); }
    pub fn signed_in(&self) -> bool { self.tokens.lock().unwrap().is_some() }
    pub fn device_json(&self) -> Value { json!({ "id": self.device.id, "name": self.device.name, "platform": self.device.platform }) }
    pub fn forget(&self) { *self.tokens.lock().unwrap() = None; }
    /// Keeps the tokens that the server gives after a sign-in.
    pub fn enter(&self, r: &Value) -> Res<()> {
        let s = |k: &str| r[k].as_str().map(String::from).ok_or_else(|| fail("server", "The answer of Agentut can’t be read"));
        let t = Tokens { access: s("access_token")?, refresh: s("refresh_token")?, until: now() + r["expires_in"].as_f64().unwrap_or(600.0) as i64 * 1000 };
        self.store.put("session", &t)?; *self.tokens.lock().unwrap() = Some(t); Ok(())
    }
    fn refresh(&self, old: &str) -> Res<bool> {
        let _one = self.refreshing.lock().unwrap(); let Some(t) = self.tokens.lock().unwrap().clone() else { return Ok(false) }; if t.access != old { return Ok(true); } // another request was faster
        match self.send("POST", "/v1/auth/refresh", Some(&json!({ "refresh_token": t.refresh, "device_id": self.device.id, "audience": "app" })), None, None) {
            Ok(b) => { self.enter(&json(&b))?; Ok(true) }
            Err(e) if e.status == 401 => { self.forget(); self.store.delete("session"); Ok(false) }
            Err(e) => Err(e),
        }
    }
    fn access(&self) -> Res<Option<String>> {
        let t = self.tokens.lock().unwrap().clone(); let Some(t) = t else { return Ok(None) }; if t.until - now() > 20_000 { return Ok(Some(t.access)); }
        if self.refresh(&t.access)? { Ok(self.tokens.lock().unwrap().as_ref().map(|t| t.access.clone())) } else { Err(ended()) }
    }
    fn send(&self, method: &str, path: &str, body: Option<&Value>, access: Option<&str>, key: Option<&str>) -> Res<Vec<u8>> {
        let mut q = ureq::http::Request::builder().method(method).uri(format!("{}{path}", self.base)).header("accept", "application/json");
        if let Some(a) = access { q = q.header("authorization", format!("Bearer {a}")); } if let Some(k) = key { q = q.header("idempotency-key", k); } if let Some(m) = &self.managed { q = q.header("x-agentut-managed", m); }
        let http = self.http.lock().unwrap().clone(); let bad = |_| fail("server", "This request can’t be sent");
        let r = match body { Some(b) => http.run(q.header("content-type", "application/json").body(b.to_string()).map_err(bad)?), None => http.run(q.body(()).map_err(bad)?) };
        let mut r = r.map_err(|_| offline())?; let status = r.status().as_u16(); let b = r.body_mut().with_config().limit(80 << 20).read_to_vec().map_err(|_| offline())?;
        if status < 400 { return Ok(b); }
        let e = json(&b)["error"].clone(); let text = |k: &str| e[k].as_str().map(String::from);
        Err(Fail { status, code: text("code").unwrap_or_else(|| "server".into()), message: text("message").unwrap_or_else(|| "Something went wrong on our side. Nothing was charged. Try again in a minute".into()), details: e["details"].clone(), request_id: text("request_id") })
    }
    pub fn bytes(&self, method: &str, path: &str, body: Option<&Value>, key: Option<&str>) -> Res<Vec<u8>> {
        let a = self.access()?; let r = self.send(method, path, body, a.as_deref(), key);
        match (r, a) { (Err(e), Some(a)) if e.status == 401 => if self.refresh(&a)? { let a = self.access()?; self.send(method, path, body, a.as_deref(), key) } else { Err(ended()) }, (r, _) => r }
    }
    pub fn call(&self, method: &str, path: &str, body: Option<&Value>, key: Option<&str>) -> Res<Value> { Ok(json(&self.bytes(method, path, body, key)?)) }
    pub fn get(&self, path: &str) -> Res<Value> { self.call("GET", path, None, None) }
    pub fn post(&self, path: &str, body: Value) -> Res<Value> { self.call("POST", path, Some(&body), Some(&new_id())) }
    /// A file from the server of releases. No token goes there.
    pub fn download(&self, url: &str, most: u64) -> Res<Vec<u8>> {
        if !url.starts_with("https://") && !url.starts_with("http://localhost") && !url.starts_with("http://127.0.0.1") { return Err(fail("update", "This address is not safe")); }
        let http = self.http.lock().unwrap().clone(); let mut r = http.get(url).config().timeout_global(Some(Duration::from_secs(900))).build().call().map_err(|_| offline())?; if r.status().as_u16() != 200 { return Err(offline()); } r.body_mut().with_config().limit(most).read_to_vec().map_err(|_| offline())
    }
}
pub fn ended() -> Fail { Fail { status: 401, code: "signed_out".into(), message: "You were signed out on this computer. Sign in again".into(), details: Value::Null, request_id: None } }
fn json(b: &[u8]) -> Value { serde_json::from_slice(b).unwrap_or(Value::Null) }
