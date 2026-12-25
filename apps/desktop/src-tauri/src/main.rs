//! Agentut for macOS and Windows. All rules live in `agentut-core`; here is only what the system itself can do.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod app;
mod confirm;
mod keys;
mod notice;
mod seal;
mod selection;
mod shell;
mod tray;
mod updater;
mod watch;

fn main() {
    let a: Vec<String> = std::env::args().collect(); let at = |k: &str| a.iter().position(|x| x == k);
    // A local agent works in a copy of this program that has closed itself from the files and the network.
    if at("--agent-host").is_some() { std::process::exit(agentut_core::agent::host_main()); }
    // The previous version watches how the new one starts, and returns itself if it has to.
    if let Some(i) = at("--after-update") { return updater::watch(&a[i + 1..]); }
    #[cfg(windows)]
    if let Some(i) = at("--put-back") { return updater::put_back(&a[i + 1..]); }
    if !seal::this_app() { seal::refuse(); std::process::exit(3); }
    app::run(at("--hidden").is_some());
}
