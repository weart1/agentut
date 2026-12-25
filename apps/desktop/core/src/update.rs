//! Updates (D-09): the feed and the file are signed, nothing older is accepted, and a version that doesn’t start
//! gives its place back to the previous one (APP-6).
use crate::{fail, parse_date, Res, DAY};
use minisign_verify::{PublicKey, Signature};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Build { pub url: String, pub size: u64, pub signature: String }
/// `feed.json` on the server of releases. Its own signature stops anybody from calling an old version new
/// or hiding that an update is urgent.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Feed { pub version: Version, pub released_at: String, pub notes: Vec<String>, #[serde(default)] pub security: bool, #[serde(default)] pub reason: Option<String>, pub builds: HashMap<String, Build> }

pub fn target() -> String { format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH) }
fn wrong() -> crate::Fail { fail("update_signature", "The signature of this update is wrong, so it was not installed") }

/// Without a key of the release machine the app checks nothing and installs nothing.
pub fn key() -> Option<&'static str> { option_env!("AGENTUT_UPDATE_KEY") }
pub fn verify(key: &str, data: &[u8], signature: &str) -> Res<()> {
    PublicKey::from_base64(key).map_err(|_| wrong())?.verify(data, &Signature::decode(signature).map_err(|_| wrong())?, false).map_err(|_| wrong())
}
pub fn feed(key: &str, json: &[u8], signature: &str) -> Res<Feed> { verify(key, json, signature)?; serde_json::from_slice(json).map_err(|_| fail("update", "The list of versions can’t be read")) }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Offer {
    pub version: String, pub notes: Vec<String>, pub size: u64, pub url: String, pub signature: String, pub released_at: String,
    pub security: bool, pub reason: Option<String>,
    /// An urgent update can wait until this moment and no longer.
    pub must_by: Option<i64>,
    /// The company holds ordinary updates until this moment.
    pub held_until: Option<i64>,
}
/// Is there something to offer? `first_seen` is the moment when this computer learned about the version.
pub fn offer(current: &Version, feed: &Feed, bad: &[String], target: &str, delay_days: u32, first_seen: i64, now: i64) -> Option<Offer> {
    if feed.version <= *current || (bad.contains(&feed.version.to_string()) && !feed.security) { return None; }
    let b = feed.builds.get(target)?; let held = parse_date(&feed.released_at).unwrap_or(first_seen) + delay_days.min(30) as i64 * DAY;
    Some(Offer { version: feed.version.to_string(), notes: feed.notes.clone(), size: b.size, url: b.url.clone(), signature: b.signature.clone(), released_at: feed.released_at.clone(), security: feed.security, reason: feed.reason.clone(), must_by: feed.security.then_some(first_seen + DAY), held_until: (!feed.security && held > now).then_some(held) })
}
impl Offer { pub fn required(&self, now: i64) -> bool { self.must_by.is_some_and(|m| m <= now) } }

/// The last check before the installer gets the file.
pub fn accept(key: &str, current: &Version, offer: &Offer, file: &[u8]) -> Res<()> {
    if offer.version.parse::<Version>().map(|v| v <= *current).unwrap_or(true) { return Err(fail("update_old", "This update is older than the app, so it was not installed")); }
    if file.len() as u64 != offer.size { return Err(wrong()); } verify(key, file, &offer.signature)
}

/// What happened to the last update. Lives next to the copy of the previous version.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Guard { pub installing: Option<String>, pub previous: Option<String>, pub backup: Option<PathBuf>, pub tries: u32, pub bad: Vec<String>, pub came_back: Option<String> }
#[derive(Debug, PartialEq)]
pub enum Start { Normal, /** Two starts failed: the previous version returns from this copy. */ GoBack(PathBuf) }
pub const TRIES: u32 = 2;
impl Guard {
    pub fn load(dir: &Path) -> Self { std::fs::read(dir.join("guard.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
    pub fn save(&self, dir: &Path) -> Res<()> { std::fs::create_dir_all(dir)?; let t = dir.join("guard.tmp"); std::fs::write(&t, serde_json::to_vec(self)?)?; std::fs::rename(t, dir.join("guard.json"))?; Ok(()) }
    pub fn begin(&mut self, from: &str, to: &str, backup: PathBuf) { self.installing = Some(to.into()); self.previous = Some(from.into()); self.backup = Some(backup); self.tries = 0; self.came_back = None; }
    /// Before each start of `version`. A start counts as failed until `works` is called.
    pub fn starting(&mut self, version: &str) -> Start {
        if self.installing.as_deref() != Some(version) { return Start::Normal; }
        if self.tries >= TRIES { if let Some(b) = self.backup.clone() { self.bad.push(version.into()); self.installing = None; self.tries = 0; self.came_back = Some(version.into()); return Start::GoBack(b); } }
        self.tries += 1; Start::Normal
    }
    /// The window opened and answered: the new version stays.
    pub fn works(&mut self, version: &str) -> bool { if self.installing.as_deref() == Some(version) { self.installing = None; self.tries = 0; return true; } false }
}
