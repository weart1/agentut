fn main() {
    println!("cargo:rerun-if-env-changed=AGENTUT_API_URL"); println!("cargo:rerun-if-env-changed=AGENTUT_SITE_URL"); println!("cargo:rerun-if-env-changed=AGENTUT_TEAM_ID"); println!("cargo:rerun-if-env-changed=AGENTUT_UPDATE_KEY");
    // The window may call one command, and only the windows named in `capabilities` may do it. Pages of the site can’t.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["host"]))).expect("the settings of the app are right");
}
