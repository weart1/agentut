//! The part of the desktop app that touches files, runs local agents and talks to the platform.
//! It knows nothing about windows, so every rule here is tested without them.
pub mod agent;
pub mod client;
pub mod error;
pub mod folder;
pub mod grants;
pub mod host;
pub mod idle;
pub mod isolate;
pub mod package;
pub mod places;
pub mod plan;
pub mod policy;
pub mod report;
pub mod settings;
pub mod signature;
pub mod store;
pub mod trash;
pub mod undo;
pub mod update;

pub use error::{fail, Fail, Res};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const PUBLISHER: &str = "Digital Demons LLC";
pub const DAY: i64 = 24 * 3600 * 1000;

/// Milliseconds since 1970.
pub fn now() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0) }
pub fn new_id() -> String { uuid::Uuid::new_v4().to_string() }
pub fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
pub fn sha256(b: &[u8]) -> String { use sha2::Digest; hex(&sha2::Sha256::digest(b)) }
/// A date as the platform writes it: 2027-03-14T15:30:00.000Z.
pub fn parse_date(s: &str) -> Option<i64> {
    time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339).ok().map(|d| (d.unix_timestamp_nanos() / 1_000_000) as i64)
}
