//! An agent that works in folders of a computer.
//!
//! The agent is a WebAssembly module without access to files, network or time. It sees names of files in the folders
//! that the person chose, may read them, and returns a plan of changes. The person checks the plan, and the app of
//! Agentut carries it out and can take it back.
//!
//! ```ignore
//! use agentut_local::{agent, Context, Plan, Fail};
//!
//! fn work(ctx: &Context) -> Result<Plan, Fail> {
//!     let mut plan = Plan::new("Empty files go to the Trash");
//!     for f in ctx.files()?.iter().filter(|f| !f.folder && f.size == 0) { plan.trash(&f.path, "The file is empty"); }
//!     Ok(plan)
//! }
//! agent!(work);
//! ```
extern crate alloc;
#[cfg(not(target_arch = "wasm32"))]
use alloc::format;
use alloc::{string::{String, ToString}, vec, vec::Vec};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
pub use serde_json::{json, Value};

/// A refusal of the app or of the platform. `code` is for the program, `message` is for a person.
#[derive(Clone, Debug, PartialEq)]
pub struct Fail { pub code: String, pub message: String }
impl Fail { pub fn new(message: &str) -> Self { Self { code: "agent".into(), message: message.into() } } }

#[derive(Clone, Debug, Deserialize)]
pub struct Folder { pub name: String, pub write: bool }
#[derive(Clone, Debug, Deserialize)]
pub struct File {
    /// “Name of the folder/path inside it”. The place on the disk stays unknown to the agent.
    pub path: String,
    pub folder: bool,
    pub size: u64,
    /// Milliseconds since 1970.
    pub modified: i64,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Context { pub task: String, #[serde(default)] pub settings: Value, pub folders: Vec<Folder>, pub now: i64 }

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Change { Move { from: String, to: String, reason: String }, Trash { path: String, reason: String }, Write { path: String, text: String, reason: String } }
/// The answer and the changes that the person will be asked about. Nothing happens before that.
#[derive(Clone, Debug, Serialize)]
pub struct Plan { answer: String, changes: Vec<Change> }
impl Plan {
    pub fn new(answer: impl Into<String>) -> Self { Self { answer: answer.into(), changes: vec![] } }
    pub fn answer(&mut self, text: impl Into<String>) { self.answer = text.into(); }
    pub fn move_file(&mut self, from: impl Into<String>, to: impl Into<String>, reason: impl Into<String>) { self.changes.push(Change::Move { from: from.into(), to: to.into(), reason: reason.into() }); }
    /// The file goes to the Trash of the system. There is no way to delete for good.
    pub fn trash(&mut self, path: impl Into<String>, reason: impl Into<String>) { self.changes.push(Change::Trash { path: path.into(), reason: reason.into() }); }
    pub fn write(&mut self, path: impl Into<String>, text: impl Into<String>, reason: impl Into<String>) { self.changes.push(Change::Write { path: path.into(), text: text.into(), reason: reason.into() }); }
    pub fn len(&self) -> usize { self.changes.len() }
    pub fn is_empty(&self) -> bool { self.changes.is_empty() }
}

#[derive(Deserialize)]
struct List { items: Vec<File> }
#[derive(Deserialize)]
struct Hash { sha256: String }
#[derive(Deserialize)]
struct Text { text: Option<String> }

impl Context {
    /// All files and folders inside the chosen folders. Hidden files, keys and links are not in the list.
    pub fn files(&self) -> Result<Vec<File>, Fail> { Ok(ask::<List>("files.list", json!({}))?.items) }
    /// The text of a file, or `None` if it is not a text.
    pub fn read(&self, path: &str, max: u64) -> Result<Option<String>, Fail> { Ok(ask::<Text>("files.read", json!({ "path": path, "max": max }))?.text) }
    /// The fingerprint of a file. Equal files have equal fingerprints, and the content stays outside the agent.
    pub fn hash(&self, path: &str) -> Result<String, Fail> { Ok(ask::<Hash>("files.hash", json!({ "path": path }))?.sha256) }
    /// One line that the person sees while the agent works.
    pub fn progress(&self, text: &str) { let _ = ask::<Value>("progress", json!({ "text": text })); }
    /// Asks a language model on the platform. Everything in the messages leaves the computer.
    pub fn model(&self, request: Value) -> Result<Value, Fail> { ask("model.complete", request) }
    /// Uses a connected account, for example `calendar.list_events`.
    pub fn tool(&self, name: &str, params: Value) -> Result<Value, Fail> { ask("tools.call", json!({ "name": name, "params": params })) }
}

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "agentut")]
extern "C" { fn request(at: *const u8, len: u32) -> u64; }

#[cfg(target_arch = "wasm32")]
fn ask<T: DeserializeOwned>(method: &str, params: Value) -> Result<T, Fail> {
    let q = json!({ "method": method, "params": params }).to_string();
    // SAFETY: the app wrote the answer into memory that `alloc` gave it, and nobody else holds it.
    let b = unsafe { let r = request(q.as_ptr(), q.len() as u32); taken((r >> 32) as *mut u8, r as u32) };
    answer(&b)
}
/// Outside the app there is nobody to ask. Tests of an agent work with its own functions.
#[cfg(not(target_arch = "wasm32"))]
fn ask<T: DeserializeOwned>(method: &str, _: Value) -> Result<T, Fail> { answer(format!("{{\"ok\":false,\"code\":\"no_app\",\"error\":\"{method} works only in the app\"}}").as_bytes()) }
fn answer<T: DeserializeOwned>(b: &[u8]) -> Result<T, Fail> {
    let v: Value = serde_json::from_slice(b).map_err(|_| Fail::new("The answer can’t be read"))?;
    if v["ok"] == true { return serde_json::from_value(v["result"].clone()).map_err(|_| Fail::new("The answer can’t be read")); }
    Err(Fail { code: v["code"].as_str().unwrap_or("error").to_string(), message: v["error"].as_str().unwrap_or("The request didn’t work").to_string() })
}
#[doc(hidden)]
/// # Safety
/// `at` and `len` must come from `__alloc`.
pub unsafe fn taken(at: *mut u8, len: u32) -> Vec<u8> { if len == 0 { Vec::new() } else { Vec::from_raw_parts(at, len as usize, len as usize) } }
#[doc(hidden)]
pub fn __alloc(len: u32) -> *mut u8 { alloc::boxed::Box::into_raw(vec![0u8; len as usize].into_boxed_slice()) as *mut u8 }
#[doc(hidden)]
pub fn __run(b: Vec<u8>, f: fn(&Context) -> Result<Plan, Fail>) -> u64 {
    let r = serde_json::from_slice::<Context>(&b).map_err(|_| Fail::new("The task can’t be read")).and_then(|c| f(&c));
    let plan = r.unwrap_or_else(|e| Plan::new(e.message)); let out = serde_json::to_vec(&plan).unwrap_or_default().into_boxed_slice(); let len = out.len() as u64; let p = alloc::boxed::Box::into_raw(out) as *mut u8 as usize as u64; (p << 32) | len
}

/// Names the function that does the work.
#[macro_export]
macro_rules! agent {
    ($f:path) => {
        #[no_mangle] pub extern "C" fn alloc(len: u32) -> *mut u8 { $crate::__alloc(len) }
        /// # Safety
        /// Only the app calls it, with memory from `alloc`.
        #[no_mangle] pub unsafe extern "C" fn run(at: *mut u8, len: u32) -> u64 { $crate::__run($crate::taken(at, len), $f) }
    };
}
