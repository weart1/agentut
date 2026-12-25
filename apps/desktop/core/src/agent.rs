//! Runs one local agent: a signed WebAssembly module in its own process. The module has a single function to call,
//! `agentut.request`, and every answer comes from the app, which decides what the agent may know.
use crate::isolate::{lock, Child};
use crate::{fail, Res};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_FRAME: usize = 64 << 20;
const MEMORY: usize = 256 << 20;

fn send(w: &mut impl Write, b: &[u8]) -> std::io::Result<()> { w.write_all(&(b.len() as u32).to_le_bytes())?; w.write_all(b)?; w.flush() }
fn receive(r: &mut impl Read) -> std::io::Result<Vec<u8>> {
    let mut n = [0u8; 4]; r.read_exact(&mut n)?; let n = u32::from_le_bytes(n) as usize;
    if n > MAX_FRAME { return Err(std::io::ErrorKind::InvalidData.into()); } let mut b = vec![0; n]; r.read_exact(&mut b)?; Ok(b)
}

// ---- inside the process of the agent ----

struct Inside { limits: wasmi::StoreLimits }
/// The whole life of the process: takes the module and the task, closes the door behind itself, works, answers.
pub fn host_main() -> i32 {
    let (mut i, mut o) = (std::io::stdin(), std::io::stdout());
    let (Ok(module), Ok(start)) = (receive(&mut i), receive(&mut i)) else { return 2 };
    let r = lock().map_err(|e| e.message).and_then(|_| work(&module, &start).map_err(|e| e.to_string()));
    let _ = send(&mut o, json!(match r { Ok(v) => json!({ "done": v }), Err(e) => json!({ "failed": e.chars().take(300).collect::<String>() }) }).to_string().as_bytes()); 0
}
fn work(module: &[u8], start: &[u8]) -> Result<Value, wasmi::Error> {
    use wasmi::{Caller, Config, Engine, Error, Extern, Linker, Module, Store, StoreLimitsBuilder};
    let s: Value = serde_json::from_slice(start).map_err(|_| Error::new("bad start"))?;
    let mut c = Config::default(); c.consume_fuel(true); let engine = Engine::new(&c); let m = Module::new(&engine, module)?;
    let mut store = Store::new(&engine, Inside { limits: StoreLimitsBuilder::new().memory_size(MEMORY).memories(1).instances(1).tables(4).trap_on_grow_failure(false).build() });
    store.limiter(|s| &mut s.limits); store.set_fuel(s["fuel"].as_u64().unwrap_or(10_000_000_000))?;
    fn write(mut c: impl wasmi::AsContextMut, memory: wasmi::Memory, alloc: wasmi::TypedFunc<u32, u32>, b: &[u8]) -> Result<u32, Error> { let p = alloc.call(&mut c, b.len() as u32)?; memory.write(&mut c, p as usize, b).map_err(|_| Error::new("the agent gave a wrong address"))?; Ok(p) }
    let mut l = <Linker<Inside>>::new(&engine);
    l.func_wrap("agentut", "request", |mut c: Caller<'_, Inside>, at: u32, len: u32| -> Result<u64, Error> {
        let wrong = || Error::new("the agent gave a wrong address"); if len as usize > MAX_FRAME { return Err(wrong()); }
        let memory = c.get_export("memory").and_then(Extern::into_memory).ok_or_else(wrong)?; let alloc = c.get_export("alloc").and_then(Extern::into_func).ok_or_else(wrong)?.typed::<u32, u32>(&c)?;
        let mut q = vec![0; len as usize]; memory.read(&c, at as usize, &mut q).map_err(|_| wrong())?;
        let gone = |_| Error::new("the app closed the agent"); send(&mut std::io::stdout(), &q).map_err(gone)?; let a = receive(&mut std::io::stdin()).map_err(gone)?;
        let p = write(&mut c, memory, alloc, &a)?; Ok(((p as u64) << 32) | a.len() as u64)
    })?;
    let i = l.instantiate_and_start(&mut store, &m)?;
    let memory = i.get_memory(&store, "memory").ok_or_else(|| Error::new("the agent has no memory"))?; let alloc = i.get_typed_func::<u32, u32>(&store, "alloc")?; let run = i.get_typed_func::<(u32, u32), u64>(&store, "run")?;
    let b = s["input"].to_string(); let p = write(&mut store, memory, alloc, b.as_bytes())?; let r = run.call(&mut store, (p, b.len() as u32))?;
    let (at, len) = ((r >> 32) as usize, (r & 0xffff_ffff) as usize); if len > MAX_FRAME { return Err(Error::new("the answer is too long")); }
    let mut out = vec![0; len]; memory.read(&store, at, &mut out).map_err(|_| Error::new("the agent gave a wrong address"))?;
    serde_json::from_slice(&out).map_err(|_| Error::new("the answer can’t be read"))
}

// ---- in the app ----

/// Ends an agent at once, from any thread.
#[derive(Clone, Default)]
pub struct Stop { on: Arc<AtomicBool>, pub pid: Arc<AtomicU32>, child: Arc<Mutex<Option<Child>>> }
impl Stop {
    pub fn now(&self) { self.on.store(true, Ordering::SeqCst); if let Some(c) = self.child.lock().unwrap().as_mut() { c.kill(); } }
    pub fn stopped(&self) -> bool { self.on.load(Ordering::SeqCst) }
}

pub struct Limits { pub seconds: u64, pub requests: u32 }

/// Starts the module, answers its questions with `answer` and returns what the agent made.
/// The time while the app or the person thinks is not counted.
pub fn run(exe: &Path, args: &[&str], module: &[u8], input: &Value, limits: &Limits, stop: &Stop, answer: &mut dyn FnMut(&str, &Value) -> Res<Value>) -> Res<Value> {
    let stopped = || fail("stopped", "You stopped this task"); if stop.stopped() { return Err(stopped()); }
    let c = Child::start(exe, args)?; let (mut to, mut from) = (c.input.try_clone()?, c.output.try_clone()?);
    stop.pid.store(c.pid, Ordering::SeqCst); *stop.child.lock().unwrap() = Some(c);
    // The clock runs only while the agent itself works.
    let clock = Arc::new(Mutex::new((Duration::ZERO, Some(Instant::now())))); let late = Arc::new(AtomicBool::new(false)); let over = Arc::new(AtomicBool::new(false));
    let watch = { let (clock, late, over, child, most) = (clock.clone(), late.clone(), over.clone(), stop.child.clone(), Duration::from_secs(limits.seconds)); std::thread::spawn(move || while !over.load(Ordering::SeqCst) { std::thread::sleep(Duration::from_millis(50)); let (used, since) = *clock.lock().unwrap(); if used + since.map(|s| s.elapsed()).unwrap_or_default() > most { late.store(true, Ordering::SeqCst); if let Some(c) = child.lock().unwrap().as_mut() { c.kill(); } return; } }) };
    let r = (|| -> Res<Value> {
        let lost = |_| if stop.stopped() { stopped() } else if late.load(Ordering::SeqCst) { fail("time", "The agent worked longer than allowed, so we stopped it") } else { fail("agent_crashed", "The agent stopped unexpectedly. Nothing was changed") };
        send(&mut to, module).map_err(lost)?; send(&mut to, json!({ "input": input, "fuel": limits.seconds.saturating_mul(2_000_000_000) }).to_string().as_bytes()).map_err(lost)?;
        let mut asked = 0;
        loop {
            let b = receive(&mut from).map_err(lost)?; let m: Value = serde_json::from_slice(&b).map_err(|_| fail("agent_error", "The agent sent an unreadable request"))?;
            if let Some(v) = m.get("done") { return Ok(v.clone()); }
            if let Some(e) = m.get("failed") { let t = e.as_str().unwrap_or(""); return Err(fail("agent_error", if t.contains("fuel") { "The agent worked longer than allowed, so we stopped it" } else if t.contains("closed off") || t.contains("close the agent off") { "This computer couldn’t close the agent off from the system, so the agent doesn’t start" } else { "The agent stopped because of an error in it. Nothing was changed" })); }
            asked += 1; if asked > limits.requests { return Err(fail("steps", "The agent asked for too much, so we stopped it")); }
            { let mut k = clock.lock().unwrap(); if let Some(s) = k.1.take() { k.0 += s.elapsed(); } }
            let a = match answer(m["method"].as_str().unwrap_or(""), &m["params"]) { Ok(v) => json!({ "ok": true, "result": v }), Err(e) if e.code == "stopped" => return Err(e), Err(e) => json!({ "ok": false, "code": e.code, "error": e.message }) };
            if stop.stopped() { return Err(stopped()); }
            clock.lock().unwrap().1 = Some(Instant::now()); send(&mut to, a.to_string().as_bytes()).map_err(lost)?;
        }
    })();
    over.store(true, Ordering::SeqCst); if let Some(mut c) = stop.child.lock().unwrap().take() { c.kill(); } stop.pid.store(0, Ordering::SeqCst); let _ = watch.join(); r
}
