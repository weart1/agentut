//! Keys of the app: Keychain on a Mac; on Windows the credential store, which DPAPI protects, and the TPM on top when the computer has one.
use agentut_core::{fail, store::Keys, Res};
use std::sync::Arc;

const SERVICE: &str = "com.digitaldemons.agentut";
struct SystemKeys;
fn entry(name: &str) -> keyring::Result<keyring::Entry> { keyring::Entry::new(SERVICE, name) }
impl Keys for SystemKeys {
    fn get(&self, name: &str) -> Option<Vec<u8>> { let v = entry(name).ok()?.get_secret().ok()?; open(v) }
    fn set(&self, name: &str, value: &[u8]) -> Res<()> { entry(name).and_then(|e| e.set_secret(&close(value))).map_err(|_| fail("keys", "The computer didn’t let the app save its key. Unlock the key store and try again")) }
    fn delete(&self, name: &str) { if let Ok(e) = entry(name) { let _ = e.delete_credential(); } }
}
pub fn here() -> Arc<dyn Keys> {
    // A computer for tests may have no store of keys at all. People never get such a build.
    if cfg!(debug_assertions) && std::env::var_os("AGENTUT_KEYS_IN_MEMORY").is_some() { return Arc::new(agentut_core::store::MemoryKeys::default()); }
    Arc::new(SystemKeys)
}
#[cfg(not(windows))]
fn close(v: &[u8]) -> Vec<u8> { v.to_vec() }
#[cfg(not(windows))]
fn open(v: Vec<u8>) -> Option<Vec<u8>> { Some(v) }
/// The first byte says how the rest is closed: 1 is the TPM, 0 is only DPAPI.
#[cfg(windows)]
fn close(v: &[u8]) -> Vec<u8> { match tpm::close(v) { Some(c) => [&[1], c.as_slice()].concat(), None => [&[0], v].concat() } }
#[cfg(windows)]
fn open(v: Vec<u8>) -> Option<Vec<u8>> { match v.split_first()? { (1, r) => tpm::open(r), (0, r) => Some(r.to_vec()), _ => None } }
#[cfg(windows)]
mod tpm {
    use windows::{core::w, Win32::Security::Cryptography::*};
    /// A key that never leaves the chip.
    unsafe fn key() -> Option<NCRYPT_KEY_HANDLE> {
        let mut p = NCRYPT_PROV_HANDLE::default(); NCryptOpenStorageProvider(&mut p, MS_PLATFORM_CRYPTO_PROVIDER, 0).ok()?; let mut k = NCRYPT_KEY_HANDLE::default(); let name = w!("Agentut");
        if NCryptOpenKey(p, &mut k, name, CERT_KEY_SPEC(0), NCRYPT_FLAGS(0)).is_err() { NCryptCreatePersistedKey(p, &mut k, BCRYPT_RSA_ALGORITHM, name, CERT_KEY_SPEC(0), NCRYPT_FLAGS(0)).ok()?; NCryptSetProperty(NCRYPT_HANDLE(k.0), NCRYPT_LENGTH_PROPERTY, &2048u32.to_le_bytes(), NCRYPT_FLAGS(0)).ok()?; NCryptFinalizeKey(k, NCRYPT_FLAGS(0)).ok()?; }
        let _ = NCryptFreeObject(NCRYPT_HANDLE(p.0)); Some(k)
    }
    pub fn close(v: &[u8]) -> Option<Vec<u8>> { unsafe { let k = key()?; let mut out = vec![0u8; 256]; let mut n = 0; let r = NCryptEncrypt(k, Some(v), None, Some(&mut out), &mut n, NCRYPT_PAD_PKCS1_FLAG); let _ = NCryptFreeObject(NCRYPT_HANDLE(k.0)); r.ok()?; out.truncate(n as usize); Some(out) } }
    pub fn open(v: &[u8]) -> Option<Vec<u8>> { unsafe { let k = key()?; let mut out = vec![0u8; 256]; let mut n = 0; let r = NCryptDecrypt(k, Some(v), None, Some(&mut out), &mut n, NCRYPT_PAD_PKCS1_FLAG); let _ = NCryptFreeObject(NCRYPT_HANDLE(k.0)); r.ok()?; out.truncate(n as usize); Some(out) } }
}
