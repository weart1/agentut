use serde::Serialize;
use serde_json::Value;

/// A sentence for the person and a code for the program, in the same form as the errors of the platform.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Fail {
    pub status: u16,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Value::is_null")]
    pub details: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}
pub type Res<T> = Result<T, Fail>;

pub fn fail(code: &str, message: impl Into<String>) -> Fail {
    Fail { status: 400, code: code.into(), message: message.into(), details: Value::Null, request_id: None }
}
impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str(&self.message) }
}
impl std::error::Error for Fail {}
/// The text of the system can hold names of files, so only its kind goes on.
impl From<std::io::Error> for Fail {
    fn from(e: std::io::Error) -> Self {
        use std::io::ErrorKind::*;
        match e.kind() {
            NotFound => fail("not_found", "The file is no longer there"),
            PermissionDenied => fail("denied", "The system doesn’t let Agentut open this file"),
            StorageFull => fail("disk_full", "The disk is full"),
            _ => fail("disk", "The file can’t be read or saved right now"),
        }
    }
}
impl From<serde_json::Error> for Fail {
    fn from(_: serde_json::Error) -> Self { fail("damaged", "The saved data can’t be read") }
}
