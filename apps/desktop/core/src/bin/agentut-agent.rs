//! The process in which one local agent works. The app itself starts the same code with `--agent-host`.
fn main() { std::process::exit(agentut_core::agent::host_main()); }
