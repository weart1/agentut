//! What the app keeps on the disk. Everything is encrypted with a key that lives in the store of keys of the
//! system, so a copied folder is useless, and after signing out nothing is left (APP-4).
use crate::{fail, Res};
use chacha20poly1305::{aead::{Aead, Payload}, KeyInit, XChaCha20Poly1305, XNonce};
use serde::{de::DeserializeOwned, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

/// Keychain on a Mac, the credential store with DPAPI on Windows.
pub trait Keys: Send + Sync {
    fn get(&self, name: &str) -> Option<Vec<u8>>;
    fn set(&self, name: &str, value: &[u8]) -> Res<()>;
    fn delete(&self, name: &str);
}
#[derive(Default)]
pub struct MemoryKeys(Mutex<HashMap<String, Vec<u8>>>);
impl Keys for MemoryKeys {
    fn get(&self, n: &str) -> Option<Vec<u8>> { self.0.lock().unwrap().get(n).cloned() }
    fn set(&self, n: &str, v: &[u8]) -> Res<()> { self.0.lock().unwrap().insert(n.into(), v.into()); Ok(()) }
    fn delete(&self, n: &str) { self.0.lock().unwrap().remove(n); }
}

pub fn random<const N: usize>() -> [u8; N] { let mut b = [0u8; N]; getrandom::fill(&mut b).expect("the system gives random numbers"); b }

pub struct Store { pub dir: PathBuf, keys: std::sync::Arc<dyn Keys> }
impl Store {
    pub fn new(dir: PathBuf, keys: std::sync::Arc<dyn Keys>) -> Res<Self> {
        std::fs::create_dir_all(&dir)?;
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?; }
        Ok(Self { dir, keys })
    }
    fn cipher(&self) -> Res<XChaCha20Poly1305> {
        let k = match self.keys.get("data") { Some(k) if k.len() == 32 => k, _ => { let k = random::<32>().to_vec(); self.keys.set("data", &k)?; k } };
        XChaCha20Poly1305::new_from_slice(&k).map_err(|_| fail("damaged", "The key of the saved data can’t be read"))
    }
    fn file(&self, name: &str) -> PathBuf { self.dir.join(format!("{name}.bin")) }
    pub fn put<T: Serialize>(&self, name: &str, v: &T) -> Res<()> { self.put_bytes(name, &serde_json::to_vec(v)?) }
    pub fn get<T: DeserializeOwned>(&self, name: &str) -> Option<T> { serde_json::from_slice(&self.get_bytes(name)?).ok() }
    pub fn put_bytes(&self, name: &str, data: &[u8]) -> Res<()> {
        let nonce = random::<24>(); let c = self.cipher()?.encrypt(XNonce::from_slice(&nonce), Payload { msg: data, aad: name.as_bytes() }).map_err(|_| fail("damaged", "The data can’t be saved"))?;
        let path = self.file(name); if let Some(p) = path.parent() { std::fs::create_dir_all(p)?; }
        let tmp = path.with_extension(format!("{}.tmp", &crate::new_id()[..8]));
        { use std::io::Write; let mut f = std::fs::File::create(&tmp)?; f.write_all(&nonce)?; f.write_all(&c)?; f.sync_all()?; }
        std::fs::rename(&tmp, &path)?; Ok(())
    }
    pub fn get_bytes(&self, name: &str) -> Option<Vec<u8>> {
        let b = std::fs::read(self.file(name)).ok()?; if b.len() < 40 { return None; }
        self.cipher().ok()?.decrypt(XNonce::from_slice(&b[..24]), Payload { msg: &b[24..], aad: name.as_bytes() }).ok()
    }
    pub fn delete(&self, name: &str) { let _ = std::fs::remove_file(self.file(name)); }
    /// Erases a whole part, for example the saved answers of the platform.
    pub fn delete_all(&self, part: &str) { let _ = std::fs::remove_dir_all(self.dir.join(part)); }
    pub fn size(&self, part: &str) -> u64 { size(&self.dir.join(part)) }
    /// Erases everything of this account. The key goes too, so even a copy of the disk can’t be read.
    pub fn wipe(&self) {
        for k in ["data", "device"] { self.keys.delete(k); }
        if let Ok(l) = std::fs::read_dir(&self.dir) { for e in l.flatten() { let p = e.path(); if e.file_name() == "settings.json" || e.file_name() == "updates" { continue; } let _ = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) }; } }
    }
    pub fn keys(&self) -> &dyn Keys { &*self.keys }
}
fn size(p: &std::path::Path) -> u64 { std::fs::read_dir(p).map(|l| l.flatten().map(|e| if e.path().is_dir() { size(&e.path()) } else { e.metadata().map(|m| m.len()).unwrap_or(0) }).sum()).unwrap_or(0) }
