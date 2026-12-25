//! Two signatures stand on every version of an agent: one after the build and the checks, one at the release.
//! Both cover the package and the manifest, so one changed byte stops the agent (SEC-4).
use crate::{fail, sha256, Res};
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, SigningKey, VerifyingKey};
use serde_json::Value;

/// The same text on every machine: keys in order, no spaces.
pub fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(o) => { let mut k: Vec<&String> = o.keys().collect(); k.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16())); format!("{{{}}}", k.iter().map(|k| format!("{}:{}", Value::String((*k).clone()), canonical(&o[*k]))).collect::<Vec<_>>().join(",")) }
        Value::Number(n) => number(&n.to_string()),
        _ => v.to_string(),
    }
}

/// JavaScript writes 2.50 as 2.5 and 1e3 as 1000.
fn number(t: &str) -> String { match t.parse::<f64>() { Ok(f) if t.contains(['.', 'e', 'E']) && f.abs() >= 1e-6 && f.abs() < 1e21 => f.to_string(), _ => t.into() } }

#[derive(Clone)]
pub struct Trusted { build: VerifyingKey, release: VerifyingKey }
/// The public half of the keys that a developer’s stand uses. Released builds get the real ones from the build machine.
fn stand(name: &str) -> VerifyingKey { use sha2::Digest; SigningKey::from_bytes(&sha2::Sha256::digest(format!("agentut development key: {name}")).into()).verifying_key() }
fn read(b64: &str) -> Option<VerifyingKey> { let d = STANDARD.decode(b64).ok()?; let raw: [u8; 32] = d.get(d.len().checked_sub(32)?..)?.try_into().ok()?; VerifyingKey::from_bytes(&raw).ok() }

impl Trusted {
    pub fn built_in() -> Self {
        match (option_env!("AGENTUT_BUILD_KEY").and_then(read), option_env!("AGENTUT_RELEASE_KEY").and_then(read)) {
            (Some(build), Some(release)) => Self { build, release },
            _ => Self { build: stand("build"), release: stand("release") },
        }
    }
    pub fn from_keys(build: &str, release: &str) -> Option<Self> { Some(Self { build: read(build)?, release: read(release)? }) }
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Signed { pub agent_id: String, pub version: String, pub package_hash: String, pub manifest: Value, pub signature_build: String, pub signature_release: String }

/// Refuses a package if the file, the manifest or one of the signatures is not what was released.
pub fn check(t: &Trusted, s: &Signed, package: &[u8]) -> Res<()> {
    let bad = || fail("signature", "The signature of this agent is wrong, so it doesn’t start. We told the security team");
    if sha256(package) != s.package_hash { return Err(bad()); }
    let part = sha256(canonical(&serde_json::json!({ "agent": s.agent_id, "version": s.version, "package": s.package_hash, "manifest": s.manifest })).as_bytes());
    for (key, sig) in [(&t.build, &s.signature_build), (&t.release, &s.signature_release)] {
        let raw: [u8; 64] = STANDARD.decode(sig).ok().and_then(|d| d.try_into().ok()).ok_or_else(bad)?;
        key.verify_strict(part.as_bytes(), &Signature::from_bytes(&raw)).map_err(|_| bad())?;
    }
    Ok(())
}
