//! Places that no agent ever sees: the system, keys, passwords, browsers and the app itself.
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Debug)]
pub struct Places {
    pub home: PathBuf,
    /// The folder where the app keeps its own data.
    pub data: PathBuf,
    pub system: Vec<PathBuf>,
}

fn same(a: &Component, b: &Component) -> bool {
    if cfg!(any(windows, target_os = "macos")) { a.as_os_str().to_string_lossy().to_lowercase() == b.as_os_str().to_string_lossy().to_lowercase() } else { a == b }
}
/// Compares by whole names of folders, and without regard to letter case where the system does so.
pub fn within(child: &Path, parent: &Path) -> bool {
    let mut c = child.components();
    parent.components().all(|p| c.next().is_some_and(|x| same(&x, &p)))
}

impl Places {
    pub fn of_this_computer(data: PathBuf) -> Self {
        let home = dirs::home_dir().and_then(|h| h.canonicalize().ok()).unwrap_or_else(|| PathBuf::from("/"));
        let mut system: Vec<PathBuf> = if cfg!(target_os = "macos") {
            ["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/etc", "/var", "/private", "/opt", "/dev", "/cores", "/Network"].iter().map(PathBuf::from).collect()
        } else if cfg!(windows) {
            ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect()
        } else {
            ["/bin", "/boot", "/dev", "/etc", "/lib", "/lib64", "/opt", "/proc", "/run", "/sbin", "/sys", "/usr", "/var"].iter().map(PathBuf::from).collect()
        };
        if let Ok(exe) = std::env::current_exe() { if let Some(p) = exe.parent() { system.push(p.to_path_buf()); } }
        Self { home, data, system }
    }

    /// Says why a folder can’t be given to an agent. The path must already be resolved, without links in it.
    pub fn refuse(&self, real: &Path) -> Option<&'static str> {
        let normal = real.components().filter(|c| matches!(c, Component::Normal(_))).count();
        let volume = cfg!(target_os = "macos") && within(real, Path::new("/Volumes")) && normal <= 2;
        if normal == 0 || volume { return Some("A whole disk can’t be given to an agent. Choose one folder"); }
        if within(&self.home, real) { return Some("This folder holds your keys, passwords and settings. Choose a folder inside it, such as Documents"); }
        if within(real, &self.data) || within(&self.data, real) { return Some("Agentut keeps its own data here. Choose another folder"); }
        if within(real, &self.home) {
            let rest: Vec<String> = real.components().skip(self.home.components().count()).map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect();
            let cloud = rest.len() > 2 && rest[0] == "library" && (rest[1] == "cloudstorage" || (rest[1] == "mobile documents" && rest[2] == "com~apple~clouddocs" && rest.len() > 3));
            if rest.iter().any(|n| n.starts_with('.')) { return Some("Hidden folders hold keys and settings, so agents can’t open them"); }
            if !cloud && (rest[0] == "library" || rest[0] == "appdata") { return Some("Programs and browsers keep passwords and settings here, so agents can’t open it"); }
            return None;
        }
        if self.system.iter().any(|s| within(real, s) || within(s, real)) { return Some("This is a folder of the system. Agents can’t open it"); }
        if real.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) { return Some("Hidden folders hold keys and settings, so agents can’t open them"); }
        None
    }
}

/// Files inside a chosen folder that stay closed: hidden ones, keys, password stores and data of browsers.
pub fn closed(name: &str) -> bool {
    let n = name.to_lowercase();
    let ext = n.rsplit_once('.').map(|x| x.1).unwrap_or("");
    n.starts_with('.')
        || ["pem", "key", "p12", "pfx", "p8", "jks", "keystore", "kdbx", "kdb", "ppk", "asc", "gpg", "opvault", "agilekeychain", "1pux", "keychain", "keychain-db", "ovpn", "rdp", "wallet"].contains(&ext)
        || ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "wallet.dat", "login data", "cookies", "key3.db", "key4.db", "logins.json", "cookies.sqlite", "web data", "credentials", "credentials.json", "ntuser.dat", "desktop.ini", "thumbs.db", "$recycle.bin", "system volume information"].contains(&n.as_str())
        || n.starts_with("id_rsa.")
        || n.starts_with("ntuser.")
}

/// A path that an agent wrote. Only plain names, no way up, no streams, no names that Windows reserves.
pub fn plain(rel: &str) -> bool {
    !rel.is_empty() && rel.len() <= 1000 && rel.split('/').count() <= 32 && rel.split('/').all(plain_name)
}
pub fn plain_name(n: &str) -> bool {
    let stem = n.split('.').next().unwrap_or("").to_lowercase();
    let reserved = ["con", "prn", "aux", "nul"].contains(&stem.as_str()) || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.as_bytes()[3].is_ascii_digit());
    !n.is_empty() && n.len() <= 240 && !n.starts_with('.') && !n.ends_with('.') && !n.ends_with(' ') && !n.starts_with(' ') && !reserved && !n.chars().any(|c| c.is_control() || matches!(c, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
}
