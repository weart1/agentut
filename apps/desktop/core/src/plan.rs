//! The plan of changes. An agent only writes wishes; the app turns them into a plan, the person looks at it (D-06),
//! and the app itself carries out what was chosen.
use crate::folder::{Folder, Look};
use crate::places::{closed, plain};
use crate::{fail, Res};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Op { Move, Trash, Write }

/// What an agent may ask for. Unknown fields and other kinds of changes are refused as a whole.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
pub enum Wish {
    Move { from: String, to: String, #[serde(default)] reason: String },
    Trash { path: String, #[serde(default)] reason: String },
    Write { path: String, #[serde(default)] text: Option<String>, #[serde(default)] content_base64: Option<String>, #[serde(default)] reason: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Change {
    pub n: u32,
    /// The folder of the person and the name under which it is shown.
    pub folder: String,
    pub label: String,
    pub op: Op,
    pub from: Option<String>,
    pub to: Option<String>,
    pub reason: String,
    pub size: u64,
    /// How the file looked when the plan was made. If it looks different later, the file is skipped.
    pub look: Option<Look>,
    /// Another file already has the new name and would be replaced.
    pub over: Option<Look>,
    pub refused: Option<String>,
    pub data: Option<String>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status { Waiting, Applied, Cancelled, Expired }
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Plan {
    pub id: String,
    pub run_id: String,
    pub installation_id: String,
    pub agent: String,
    pub created_at: i64,
    pub note: String,
    pub status: Status,
    pub changes: Vec<Change>,
}

pub const MAX_CHANGES: usize = 5000;
const MAX_WRITE: usize = 10 << 20;
const MAX_WRITES: usize = 50 << 20;

/// A folder that is open for this run.
pub struct Opened { pub id: String, pub label: String, pub write: bool, pub folder: Folder }

fn split<'a>(folders: &'a [Opened], path: &'a str) -> Option<(&'a Opened, &'a str)> {
    folders.iter().find_map(|f| path.strip_prefix(f.label.as_str()).and_then(|r| r.strip_prefix('/')).map(|r| (f, r)))
}
pub fn find<'a>(folders: &'a [Opened], path: &'a str) -> Res<(&'a Opened, &'a str)> { split(folders, path).ok_or_else(|| fail("outside", "The agent asked for a file outside the chosen folder")) }

fn clip(s: &str, n: usize) -> String { let t: String = s.chars().filter(|c| !c.is_control()).take(n).collect(); t.trim().to_string() }

/// Checks each wish against the disk. Nothing is changed here.
pub fn make(folders: &[Opened], wishes: Vec<Wish>) -> Res<Vec<Change>> {
    if wishes.len() > MAX_CHANGES { return Err(fail("plan_too_long", format!("A plan can hold up to {MAX_CHANGES} changes"))); }
    let mut out = Vec::new(); let mut gone: HashSet<String> = HashSet::new(); let mut made: HashSet<String> = HashSet::new(); let mut written = 0usize;
    let key = |f: &Opened, p: &str| format!("{}\n{}", f.id, p.to_lowercase());
    for (i, w) in wishes.into_iter().enumerate() {
        let (op, a, b, reason, data) = match w {
            Wish::Move { from, to, reason } => (Op::Move, from, Some(to), reason, None),
            Wish::Trash { path, reason } => (Op::Trash, path, None, reason, None),
            Wish::Write { path, text, content_base64, reason } => {
                let d = match (text, content_base64) { (Some(t), None) => t.into_bytes(), (None, Some(b)) => STANDARD.decode(b).map_err(|_| fail("bad_plan", "The agent made a plan that can’t be read"))?, _ => return Err(fail("bad_plan", "The agent made a plan that can’t be read")) };
                written += d.len(); if d.len() > MAX_WRITE || written > MAX_WRITES { return Err(fail("plan_too_big", "The files of this plan are too large")); }
                (Op::Write, path, None, reason, Some(d))
            }
        };
        let (f, ra) = find(folders, &a)?;
        let mut c = Change { n: i as u32, folder: f.id.clone(), label: f.label.clone(), op, from: None, to: None, reason: clip(&reason, 200), size: 0, look: None, over: None, refused: None, data: None };
        // A name outside the rules is never shown as a possible change: the whole plan is refused, because an honest agent can’t make it.
        let ok = |p: &str| if plain(p) && !p.split('/').any(closed) { Ok(()) } else { Err(fail("outside", "The agent asked for a file outside the chosen folder")) };
        ok(ra)?;
        let target = match op {
            Op::Move => { let to = b.unwrap_or_default(); let (g, rb) = find(folders, &to)?; ok(rb)?; c.to = Some(rb.to_string()); if g.id != f.id { c.refused = Some("A file can move only inside one folder".into()); } if ra == rb { c.refused = Some("The file already has this name".into()); } c.from = Some(ra.into()); Some(rb.to_string()) }
            Op::Trash => { c.from = Some(ra.into()); None }
            Op::Write => { c.to = Some(ra.into()); Some(ra.to_string()) }
        };
        if !f.write { c.refused = Some("The agent may only read this folder".into()); }
        if c.refused.is_none() && op != Op::Write {
            if gone.contains(&key(f, ra)) { c.refused = Some("Another line of the plan already takes this file".into()); }
            else { match f.folder.look(ra) { Ok(l) => { c.size = l.size; c.look = Some(l); } Err(e) if e.code == "not_found" && made.contains(&key(f, ra)) => c.refused = Some("The plan touches one file twice".into()), Err(e) => c.refused = Some(e.message) } }
        }
        if let (None, Some(t)) = (&c.refused, &target) {
            if made.contains(&key(f, t)) { c.refused = Some("Two files of the plan would get one name".into()); }
            else if !gone.contains(&key(f, t)) && !(op == Op::Move && t.to_lowercase() == ra.to_lowercase()) {
                match f.folder.taken(t) { Ok(false) => {} Ok(true) => match f.folder.look(t) { Ok(l) => c.over = Some(l), Err(_) => c.refused = Some("A folder or a link already has this name".into()) }, Err(e) => c.refused = Some(e.message) }
            }
        }
        if let Some(d) = data { c.size = d.len() as u64; c.data = Some(STANDARD.encode(d)); }
        if c.refused.is_none() { if op != Op::Write { gone.insert(key(f, ra)); } if let Some(t) = &target { made.insert(key(f, t)); gone.remove(&key(f, t)); } }
        out.push(c);
    }
    Ok(out)
}

impl Change {
    /// What is marked when the person opens the plan. Replacing another file never is.
    pub fn marked(&self) -> bool { self.refused.is_none() && self.over.is_none() }
}
/// “42 files will move, 3 will go to Trash”.
pub fn summary(changes: &[&Change]) -> String {
    let n = |o: Op| changes.iter().filter(|c| c.op == o && c.refused.is_none()).count(); let mut out: Vec<String> = Vec::new();
    for (count, one, many) in [(n(Op::Move), "will move", "will move"), (n(Op::Trash), "will go to Trash", "will go to Trash"), (n(Op::Write), "will be saved", "will be saved")] {
        if count > 0 { let what = if out.is_empty() { if count == 1 { "1 file ".to_string() } else { format!("{count} files ") } } else { format!("{count} ") }; out.push(format!("{what}{}", if count == 1 { one } else { many })); }
    }
    if out.is_empty() { "Nothing to change".into() } else { out.join(", ") }
}
pub fn count(changes: &[Change], chosen: &HashSet<u32>) -> HashMap<&'static str, usize> {
    let mut m = HashMap::from([("moved", 0), ("trashed", 0), ("written", 0)]);
    for c in changes.iter().filter(|c| chosen.contains(&c.n)) { *m.entry(match c.op { Op::Move => "moved", Op::Trash => "trashed", Op::Write => "written" }).or_default() += 1; } m
}
