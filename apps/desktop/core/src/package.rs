//! Reads the module of a local agent out of its package without unpacking anything to the disk.
use crate::{fail, Res};
use std::io::Read;

const MAX_MODULE: u64 = 20 << 20;

pub fn module(tgz: &[u8], entry: &str) -> Res<Vec<u8>> {
    let bad = || fail("package", "The package of this agent is damaged");
    let mut a = tar::Archive::new(flate2::read::GzDecoder::new(tgz).take(80 << 20));
    for e in a.entries().map_err(|_| bad())? {
        let e = e.map_err(|_| bad())?; let name = e.path().map_err(|_| bad())?.to_string_lossy().trim_start_matches("./").trim_start_matches("package/").to_string();
        if name != entry { continue; }
        if !e.header().entry_type().is_file() || e.size() > MAX_MODULE { return Err(bad()); }
        let mut b = Vec::new(); e.take(MAX_MODULE).read_to_end(&mut b).map_err(|_| bad())?; if !b.starts_with(b"\0asm") { return Err(bad()); } return Ok(b);
    }
    Err(bad())
}
