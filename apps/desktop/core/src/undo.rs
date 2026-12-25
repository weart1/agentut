//! Carrying out a plan and taking it back. Each step is written down before the next one, so a run can be
//! undone as a whole for 30 days, even if the computer was switched off in the middle (APP-7).
use crate::folder::{free_name, Folder, Identity, Look};
use crate::plan::{Op, Opened, Plan};
use crate::trash::{InTrash, Trash};
use crate::{fail, Res, DAY};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;

pub const KEEP: i64 = 30 * DAY;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "is", content = "why", rename_all = "lowercase")]
pub enum State { Planned, Done, Skipped(String), Restored(String), Lost(String) }
impl State { pub fn word(&self) -> &'static str { match self { State::Planned => "planned", State::Done => "done", State::Skipped(_) => "skipped", State::Restored(_) => "restored", State::Lost(_) => "lost" } } }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Entry {
    pub n: u32,
    pub folder: String,
    pub op: Op,
    pub from: Option<String>,
    pub to: Option<String>,
    pub reason: String,
    pub size: u64,
    pub state: State,
    /// The file as the plan left it.
    pub after: Option<Look>,
    /// The file that went to the Trash: the one the plan removed or the one it replaced.
    pub trash: Option<InTrash>,
    pub before: Option<Look>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Place { pub id: String, pub label: String, pub path: PathBuf, pub identity: Identity }
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Journal {
    pub id: String,
    pub run_id: String,
    pub installation_id: String,
    pub agent: String,
    pub at: i64,
    pub places: Vec<Place>,
    pub entries: Vec<Entry>,
    /// Folders that the plan made. They disappear after the undo if they are empty.
    pub made: Vec<(String, Vec<String>)>,
    pub finished: bool,
}

fn changed() -> State { State::Skipped("The file changed after the plan was made".into()) }
fn same(a: &Look, b: &Look) -> bool { a.size == b.size && match (&a.hash, &b.hash) { (Some(x), Some(y)) => x == y, _ => a.modified == b.modified } }

impl Journal {
    pub fn start(plan: &Plan, chosen: &HashSet<u32>, folders: &[Opened], now: i64) -> Res<Self> {
        let places = folders.iter().map(|f| Ok(Place { id: f.id.clone(), label: f.label.clone(), path: f.folder.path.clone(), identity: f.folder.identity()? })).collect::<Res<Vec<_>>>()?;
        let entries = plan.changes.iter().filter(|c| chosen.contains(&c.n) && c.refused.is_none()).map(|c| Entry { n: c.n, folder: c.folder.clone(), op: c.op, from: c.from.clone(), to: c.to.clone(), reason: c.reason.clone(), size: c.size, state: State::Planned, after: None, trash: None, before: None }).collect();
        Ok(Self { id: plan.id.clone(), run_id: plan.run_id.clone(), installation_id: plan.installation_id.clone(), agent: plan.agent.clone(), at: now, places, entries, made: folders.iter().map(|f| (f.id.clone(), vec![])).collect(), finished: false })
    }
    pub fn done(&self, op: Op) -> usize { self.entries.iter().filter(|e| e.op == op && matches!(e.state, State::Done)).count() }
    pub fn skipped(&self) -> usize { self.entries.iter().filter(|e| matches!(e.state, State::Skipped(_))).count() }
    /// The result in one sentence, without names of files: it goes to the log of the platform.
    pub fn result(&self) -> String {
        let (m, t, w, s) = (self.done(Op::Move), self.done(Op::Trash), self.done(Op::Write), self.skipped()); let mut o = vec![];
        if m > 0 { o.push(format!("moved {m} {}", files(m))); } if t > 0 { o.push(format!("put {t} {} in the Trash", files(t))); } if w > 0 { o.push(format!("saved {w} {}", files(w))); } if s > 0 { o.push(format!("skipped {s} {}", files(s))); }
        if o.is_empty() { return "Nothing was changed".into(); } let s = o.join(", "); format!("{}{}", s[..1].to_uppercase(), &s[1..])
    }
}
fn files(n: usize) -> &'static str { if n == 1 { "file" } else { "files" } }

/// Carries out the chosen lines. `save` puts the journal on the disk; `stop` ends the work between two files.
pub fn apply(plan: &Plan, j: &mut Journal, folders: &[Opened], trash: &dyn Trash, save: &mut dyn FnMut(&Journal) -> Res<()>, progress: &mut dyn FnMut(usize, usize)) -> Res<()> {
    save(j)?; let total = j.entries.len(); let mut last = std::time::Instant::now();
    for i in 0..total {
        let e = &mut j.entries[i]; let Some(c) = plan.changes.iter().find(|c| c.n == e.n) else { continue };
        let Some(f) = folders.iter().find(|f| f.id == e.folder) else { e.state = State::Skipped("The access to this folder has ended".into()); continue };
        let made = j.made.iter_mut().find(|m| m.0 == e.folder).map(|m| &mut m.1).ok_or_else(|| fail("damaged", "The plan can’t be read"))?;
        let r = if f.write { step(e, c, &f.folder, trash, made) } else { Err(fail("read_only", "The agent may only read this folder")) };
        if let Err(x) = r { if e.trash.is_none() { e.state = State::Skipped(x.message); } }
        progress(i + 1, total);
        if i % 25 == 24 || last.elapsed().as_millis() > 500 { save(j)?; last = std::time::Instant::now(); }
    }
    j.finished = true; save(j)
}
fn step(e: &mut Entry, c: &crate::plan::Change, f: &Folder, trash: &dyn Trash, made: &mut Vec<String>) -> Res<()> {
    let bad = || fail("damaged", "The plan can’t be read");
    if let (Some(from), Some(was)) = (&c.from, &c.look) {
        match f.look(from) { Ok(l) if same(&l, was) => {} Ok(_) => { e.state = changed(); return Ok(()); } Err(x) => { e.state = State::Skipped(x.message); return Ok(()); } }
    }
    if let (Some(to), Some(was)) = (&c.to, &c.over) { // the person agreed to replace exactly this file
        match f.look(to) { Ok(l) if same(&l, was) => { e.trash = Some(trash.put(&f.real(to))?); e.before = Some(l); } Ok(_) => { e.state = State::Skipped("The file that should be replaced has changed".into()); return Ok(()); } Err(x) if x.code == "not_found" => {} Err(x) => return Err(x) }
    }
    let r = match c.op {
        Op::Move => { let (a, b) = (c.from.as_ref().ok_or_else(bad)?, c.to.as_ref().ok_or_else(bad)?); f.rename(a, b, made).map(|_| { e.after = c.look.clone(); }) }
        Op::Write => { let to = c.to.as_ref().ok_or_else(bad)?; let d = STANDARD.decode(c.data.as_deref().unwrap_or("")).map_err(|_| bad())?; f.write(to, &d, made).and_then(|_| { e.after = Some(f.look(to)?); Ok(()) }) }
        Op::Trash => { let a = c.from.as_ref().ok_or_else(bad)?; trash.put(&f.real(a)).map(|t| { e.trash = Some(t); e.before = c.look.clone(); }) }
    };
    match r {
        Ok(()) => { e.state = State::Done; Ok(()) }
        Err(x) => { // the replaced file comes back at once
            if let (Some(t), Some(to)) = (&e.trash, &c.to) { if f.bring(&t.path, to, made).is_ok() { forget(t); e.trash = None; e.before = None; } else { e.state = State::Skipped(format!("{}. The file it should replace is in the Trash", x.message)); } } Err(x)
        }
    }
}
fn forget(t: &InTrash) { if let Some(n) = &t.note { let _ = std::fs::remove_file(n); } }

/// After a sudden stop: finds out on the disk what really happened to the lines that were not written down.
pub fn recover(j: &mut Journal) {
    if j.finished { return; }
    for i in 0..j.entries.len() {
        let e = &j.entries[i]; if e.state != State::Planned { continue; }
        let Some(f) = open(j, &e.folder).ok() else { continue };
        let here = |p: &Option<String>| p.as_ref().is_some_and(|p| f.taken(p).unwrap_or(false));
        let state = match e.op {
            Op::Move if !here(&e.from) && here(&e.to) => State::Done,
            Op::Write if here(&e.to) && e.to.as_ref().and_then(|t| f.look(t).ok()).is_some_and(|l| l.size == e.size) => State::Done,
            Op::Trash if !here(&e.from) => State::Lost("The app closed in the middle. The file is in the Trash of the system".into()),
            _ => State::Skipped("The app closed before this step".into()),
        };
        let after = if state == State::Done { e.to.as_ref().and_then(|t| f.look(t).ok()) } else { None }; let e = &mut j.entries[i]; e.state = state; e.after = after;
    }
    j.finished = true;
}

fn open(j: &Journal, id: &str) -> Res<Folder> { let p = j.places.iter().find(|p| p.id == id).ok_or_else(crate::folder::moved)?; Folder::open_known(&p.path, &p.identity).map_err(|_| fail("folder_moved", "The folder was moved or renamed")) }

/// Can this line still be taken back? The answer is shown next to the file before any button is pressed.
pub fn can(j: &Journal, e: &Entry) -> Result<(), String> {
    match &e.state { State::Done => {} State::Lost(w) | State::Skipped(w) => return Err(w.clone()), State::Restored(_) => return Err("It is already back".into()), State::Planned => return Err("This step was not carried out".into()) }
    let f = open(j, &e.folder).map_err(|x| x.message)?;
    if let Some(t) = &e.trash { if std::fs::symlink_metadata(&t.path).is_err() { return Err("The Trash was emptied".into()); } }
    if e.op == Op::Move && !e.to.as_ref().is_some_and(|t| f.taken(t).unwrap_or(false)) { return Err("The file is no longer where the agent put it".into()); }
    Ok(())
}

/// Takes one line back. If the person changed something meanwhile, both versions stay.
pub fn restore(j: &mut Journal, n: u32, trash: &dyn Trash) -> Res<String> {
    let i = j.entries.iter().position(|e| e.n == n).ok_or_else(|| fail("not_found", "This file is not in the list"))?;
    if let Err(why) = can(j, &j.entries[i]) { if matches!(j.entries[i].state, State::Done) && why != "The folder was moved or renamed" { j.entries[i].state = State::Lost(why.clone()); } return Err(fail("cannot_restore", why)); }
    let e = j.entries[i].clone(); let f = open(j, &e.folder)?; let mut made = Vec::new(); let bad = || fail("damaged", "The journal can’t be read");
    let old = |f: &Folder, made: &mut Vec<String>, wish: &str| -> Res<String> { // the file from the Trash goes back
        let t = e.trash.as_ref().ok_or_else(bad)?; let at = if f.taken(wish)? { free_name(f, wish, "restored")? } else { wish.to_string() };
        f.bring(&t.path, &at, made)?; forget(t); Ok(at)
    };
    let at = match e.op {
        Op::Trash => old(&f, &mut made, e.from.as_ref().ok_or_else(bad)?)?,
        Op::Move => {
            let (from, to) = (e.from.as_ref().ok_or_else(bad)?, e.to.as_ref().ok_or_else(bad)?); let at = if f.taken(from)? && from.to_lowercase() != to.to_lowercase() { free_name(&f, from, "restored")? } else { from.clone() };
            f.rename(to, &at, &mut made)?; if e.trash.is_some() { old(&f, &mut made, to)?; } at
        }
        Op::Write => {
            let to = e.to.as_ref().ok_or_else(bad)?;
            let mine = match f.look(to) { Ok(l) => Some(e.after.as_ref().is_some_and(|a| same(a, &l))), Err(_) => None };
            if mine == Some(true) { trash.put(&f.real(to))?; }
            if e.trash.is_some() { old(&f, &mut made, to)? } else if mine == Some(false) { let text = "You changed this file later, so it stays".to_string(); j.entries[i].state = State::Restored(text); return Ok(to.clone()); } else { to.clone() }
        }
    };
    j.entries[i].state = State::Restored(at.clone()); Ok(at)
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Undone { pub restored: usize, pub left: Vec<(u32, String)> }
/// Takes the whole run back, from the last change to the first.
pub fn undo(j: &mut Journal, trash: &dyn Trash, save: &mut dyn FnMut(&Journal) -> Res<()>) -> Res<Undone> {
    let mut out = Undone::default(); let list: Vec<u32> = j.entries.iter().rev().filter(|e| matches!(e.state, State::Done)).map(|e| e.n).collect();
    for (i, n) in list.iter().enumerate() { match restore(j, *n, trash) { Ok(_) => out.restored += 1, Err(e) => out.left.push((*n, e.message)) } if i % 25 == 24 { save(j)?; } }
    for (id, made) in &j.made { if let Ok(f) = open(j, id) { f.tidy(made); } }
    save(j)?; Ok(out)
}
