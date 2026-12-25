//! Which agent may work in which folder (D-05).
use crate::folder::{Folder, Identity};
use crate::places::Places;
use crate::{fail, new_id, Res};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Grant {
    pub id: String,
    pub installation_id: String,
    pub agent: String,
    pub path: PathBuf,
    /// The name under which the agent sees the folder. It never learns where the folder is on the disk.
    pub label: String,
    pub identity: Identity,
    pub write: bool,
    pub created_at: i64,
    pub until: Option<i64>,
    pub used_at: Option<i64>,
    /// Why the access ended by itself: the folder moved, or the term passed.
    pub ended: Option<String>,
}

impl Grant {
    pub fn check(&self, now: i64) -> Res<()> {
        if let Some(why) = &self.ended { return Err(fail("folder_ended", why.clone())); }
        if self.until.is_some_and(|u| u <= now) { return Err(fail("folder_ended", "The access to this folder has ended")); }
        Ok(())
    }
    pub fn open(&self, now: i64) -> Res<Folder> { self.check(now)?; Folder::open_known(&self.path, &self.identity) }
}

/// Checks the folder that the person chose in the window of the system and makes the access.
pub fn give(places: &Places, all: &[Grant], chosen: &std::path::Path, installation: &str, agent: &str, write: bool, until: Option<i64>, now: i64) -> Res<Grant> {
    let real = chosen.canonicalize().map_err(|_| fail("not_found", "This folder is no longer there"))?;
    if !real.is_dir() { return Err(fail("not_folder", "Choose a folder, not a file")); }
    if let Some(why) = places.refuse(&real) { return Err(fail("closed_place", why)); }
    let mine: Vec<&Grant> = all.iter().filter(|g| g.installation_id == installation && g.check(now).is_ok()).collect();
    if mine.iter().any(|g| crate::places::within(&real, &g.path) || crate::places::within(&g.path, &real)) { return Err(fail("already", "This agent already works in this folder or in a part of it")); }
    let f = Folder::open(&real)?;
    let base = real.file_name().map(|n| n.to_string_lossy().trim_start_matches('.').to_string()).filter(|n| crate::places::plain_name(n)).unwrap_or_else(|| "Folder".into());
    let label = (1..).map(|n| if n == 1 { base.clone() } else { format!("{base} {n}") }).find(|l| !mine.iter().any(|g| g.label == *l)).unwrap_or(base);
    Ok(Grant { id: new_id(), installation_id: installation.into(), agent: agent.into(), identity: f.identity()?, path: real, label, write, created_at: now, until, used_at: None, ended: None })
}

/// Ends the access of folders that moved or whose term passed. Returns true if something changed.
pub fn refresh(all: &mut [Grant], now: i64) -> bool {
    let mut changed = false;
    for g in all.iter_mut().filter(|g| g.ended.is_none()) {
        let why = if g.until.is_some_and(|u| u <= now) { Some("The term has passed") } else { match Folder::open_known(&g.path, &g.identity) { Err(e) if e.code == "folder_moved" => Some("The folder was moved or renamed. Choose it again"), _ => None } };
        if let Some(w) = why { g.ended = Some(w.into()); changed = true; }
    }
    changed
}
