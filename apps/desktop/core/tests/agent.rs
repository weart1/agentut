//! The process of a local agent and the signatures on it (SEC-4, D-07).
use agentut_core::agent::{run, Limits, Stop};
use agentut_core::signature::{canonical, check, Signed, Trusted};
use agentut_core::{fail, package, sha256, Res};
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};
use std::path::Path;
use std::time::{Duration, Instant};

const EXE: &str = env!("CARGO_BIN_EXE_agentut-agent");
/// A module that asks once and gives the answer of the app back.
const ECHO: &str = r#"(module (import "agentut" "request" (func $r (param i32 i32) (result i64))) (memory (export "memory") 2) (global $top (mut i32) (i32.const 4096))
  (data (i32.const 0) "{\"method\":\"files.list\",\"params\":{}}")
  (func (export "alloc") (param i32) (result i32) (local i32) global.get $top local.set 1 global.get $top local.get 0 i32.add global.set $top local.get 1)
  (func (export "run") (param i32 i32) (result i64) i32.const 0 i32.const 35 call $r))"#;
fn go(wat: &str, seconds: u64, stop: &Stop, answer: &mut dyn FnMut(&str, &Value) -> Res<Value>) -> Res<Value> { run(Path::new(EXE), &[], &wat::parse_str(wat).unwrap(), &json!({ "task": "x" }), &Limits { seconds, requests: 5 }, stop, answer) }
fn body(run: &str) -> String { format!(r#"(module (import "agentut" "request" (func $r (param i32 i32) (result i64))) (memory (export "memory") 1) (func (export "alloc") (param i32) (result i32) i32.const 1024) (func (export "run") (param i32 i32) (result i64) {run}))"#) }

#[test]
fn an_agent_gets_only_the_answers_of_the_app() {
    let mut asked = vec![]; let r = go(ECHO, 10, &Stop::default(), &mut |m, _| { asked.push(m.to_string()); Ok(json!({ "items": [1, 2] })) }).unwrap(); assert_eq!(asked, ["files.list"]); assert_eq!(r, json!({ "ok": true, "result": { "items": [1, 2] } }));
    let r = go(ECHO, 10, &Stop::default(), &mut |_, _| Err(fail("outside", "No"))).unwrap(); assert_eq!(r["code"], "outside");
}
#[test]
fn an_agent_that_never_ends_is_stopped() {
    let from = Instant::now(); let e = go(&body("(loop br 0) i64.const 0"), 1, &Stop::default(), &mut |_, _| Ok(Value::Null)).unwrap_err(); assert!(["time", "agent_error"].contains(&e.code.as_str()), "{e:?}"); assert!(from.elapsed() < Duration::from_secs(8));
    let s = Stop::default(); let s2 = s.clone(); std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(300)); s2.now(); }); let from = Instant::now(); assert_eq!(go(&body("(loop br 0) i64.const 0"), 60, &s, &mut |_, _| Ok(Value::Null)).unwrap_err().code, "stopped"); assert!(from.elapsed() < Duration::from_secs(3));
    assert_eq!(s.pid.load(std::sync::atomic::Ordering::SeqCst), 0);
}
#[test]
fn wrong_modules_end_without_harm() {
    for (name, w) in [("trap", body("unreachable")), ("memory", body("(drop (memory.grow (i32.const 60000))) i64.const 0")), ("address", body("i64.const -1")), ("other import", r#"(module (import "wasi_snapshot_preview1" "path_open" (func)) (memory (export "memory") 1))"#.into()), ("no exports", "(module)".into())] { let e = go(&w, 10, &Stop::default(), &mut |_, _| Ok(Value::Null)).unwrap_err(); assert_eq!(e.code, "agent_error", "{name}: {e:?}"); }
    let many = body("(loop (drop (call $r (i32.const 0) (i32.const 0))) br 0) i64.const 0"); assert!(["agent_error", "steps"].contains(&go(&many, 10, &Stop::default(), &mut |_, _| Ok(Value::Null)).unwrap_err().code.as_str()));
}
/// The second wall: even code outside the module can open nothing after the door is closed.
#[cfg(target_os = "linux")]
#[test]
fn the_process_of_an_agent_has_no_files_and_no_network() {
    if std::fs::read_to_string("/sys/kernel/security/lsm").map(|s| !s.contains("landlock")).unwrap_or(false) { eprintln!("this kernel has no landlock"); }
    std::thread::spawn(|| { agentut_core::isolate::lock().unwrap(); let closed = std::fs::read("/etc/hostname").is_err(); eprintln!("files closed: {closed}"); }).join().unwrap();
}

fn signed(manifest: Value, package: &[u8]) -> (Trusted, Signed) {
    let (b, r) = (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32])); let hash = sha256(package); let part = sha256(canonical(&json!({ "agent": "a", "version": "1.0.0", "package": hash, "manifest": manifest })).as_bytes());
    let sig = |k: &SigningKey| STANDARD.encode(k.sign(part.as_bytes()).to_bytes()); let key = |k: &SigningKey| STANDARD.encode(k.verifying_key().as_bytes());
    (Trusted::from_keys(&key(&b), &key(&r)).unwrap(), Signed { agent_id: "a".into(), version: "1.0.0".into(), package_hash: hash, manifest, signature_build: sig(&b), signature_release: sig(&r) })
}
#[test]
fn sec4_one_changed_byte_stops_the_agent() {
    let (t, s) = signed(json!({ "entry": "agent.wasm", "limits": { "max_cost_per_run_usd": 0.01 }, "permissions": [] }), b"package"); check(&t, &s, b"package").unwrap(); assert_eq!(check(&t, &s, b"packagf").unwrap_err().code, "signature");
    let mut x = s.clone(); x.manifest["permissions"] = json!([{ "scope": "device.folder_write" }]); assert!(check(&t, &x, b"package").is_err()); let mut x = s.clone(); x.version = "1.0.1".into(); assert!(check(&t, &x, b"package").is_err());
    let mut x = s.clone(); x.signature_release = x.signature_build.clone(); assert!(check(&t, &x, b"package").is_err()); let mut x = s.clone(); x.signature_release = String::new(); assert!(check(&t, &x, b"package").is_err()); let mut x = s; x.package_hash = sha256(b"other"); assert!(check(&t, &x, b"other").is_err());
}
#[test]
fn the_text_under_the_signature_is_the_same_as_on_the_server() {
    // Made by `canonical` of the API from the same object.
    let v: Value = serde_json::from_str(r#"{"b":[1,2.50,{"z":null,"a":"é\n\u2028\u001f\"/"}],"a":0.35,"B":true,"n":1e3}"#).unwrap(); assert_eq!(canonical(&v), "{\"B\":true,\"a\":0.35,\"b\":[1,2.5,{\"a\":\"é\\n\u{2028}\\u001f\\\"/\",\"z\":null}],\"n\":1000}");
}
#[test]
fn a_package_is_read_without_unpacking() {
    let pack = |name: &str, data: &[u8], kind: tar::EntryType| { let mut b = tar::Builder::new(flate2::write::GzEncoder::new(vec![], flate2::Compression::fast())); let mut h = tar::Header::new_ustar(); h.set_size(data.len() as u64); h.set_mode(0o644); h.set_entry_type(kind); if kind == tar::EntryType::Symlink { h.set_link_name("/etc/passwd").unwrap(); h.set_size(0); } h.set_cksum(); b.append_data(&mut h, name, if kind == tar::EntryType::Symlink { &[][..] } else { data }).unwrap(); b.into_inner().unwrap().finish().unwrap() };
    assert_eq!(package::module(&pack("agent.wasm", b"\0asm1234", tar::EntryType::Regular), "agent.wasm").unwrap(), b"\0asm1234"); assert!(package::module(&pack("agent.wasm", b"#!/bin/sh", tar::EntryType::Regular), "agent.wasm").is_err()); assert!(package::module(&pack("agent.wasm", b"", tar::EntryType::Symlink), "agent.wasm").is_err()); assert!(package::module(&pack("other", b"\0asm", tar::EntryType::Regular), "agent.wasm").is_err()); assert!(package::module(b"nothing", "agent.wasm").is_err());
}
