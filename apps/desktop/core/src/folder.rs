//! A folder the person chose. Every step goes through an open handle of that folder, one name at a time and
//! never through a link, so nothing outside can be reached even if the disk changes in the middle (APP-5).
use crate::places::{closed, plain};
use crate::{fail, hex, Fail, Res};
use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::{ambient_authority, fs::{Dir, File, Metadata, OpenOptions}};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The number of the folder on its disk. A folder with the same name but another number is another folder.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Identity { pub disk: String, pub number: String }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Item { pub path: String, pub folder: bool, pub size: u64, pub modified: i64 }

#[derive(Clone, Debug, Default, Serialize)]
pub struct Listing { pub items: Vec<Item>, /** Keys, hidden files and links that the agent doesn’t see. */ pub closed: u32, pub more: bool }

/// What a file looked like at one moment. A later difference means that somebody changed it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Look { pub size: u64, pub modified: i64, pub hash: Option<String>, pub number: String }

pub struct Folder { dir: Dir, pub path: PathBuf }

const MAX_ITEMS: usize = 50_000;
/// Larger files are compared by size and time only, otherwise a plan would take minutes.
const MAX_HASH: u64 = 256 << 20;

fn millis(m: &Metadata) -> i64 { m.modified().ok().and_then(|t| t.duration_since(cap_std::time::SystemTime::from_std(std::time::UNIX_EPOCH)).ok()).map(|d| d.as_millis() as i64).unwrap_or(0) }
fn outside() -> Fail { fail("outside", "The agent asked for a file outside the chosen folder") }
fn linked() -> Fail { fail("link", "This name is a link to another place, so agents can’t open it") }

impl Folder {
    pub fn open(path: &Path) -> Res<Self> {
        let real = path.canonicalize().map_err(|_| moved())?;
        if real != path { return Err(moved()); }
        Ok(Self { dir: Dir::open_ambient_dir(&real, ambient_authority())?, path: real })
    }
    pub fn identity(&self) -> Res<Identity> { let m = self.dir.dir_metadata()?; Ok(Identity { disk: m.dev().to_string(), number: m.ino().to_string() }) }
    /// Opens a folder that was given earlier. It must be the same one, not another folder with the same name.
    pub fn open_known(path: &Path, id: &Identity) -> Res<Self> { let f = Self::open(path)?; if f.identity()? != *id { return Err(moved()); } Ok(f) }

    /// The folder that holds the last name of the path.
    fn parent<'a>(&self, rel: &'a str, make: Option<&mut Vec<String>>) -> Res<(Dir, &'a str)> {
        if !plain(rel) || rel.split('/').any(closed) { return Err(outside()); }
        let mut names: Vec<&str> = rel.split('/').collect(); let last = names.pop().unwrap_or("");
        let mut d = self.dir.try_clone()?; let mut made = make; let mut at = String::new();
        for n in names {
            if !at.is_empty() { at.push('/'); } at.push_str(n);
            match d.symlink_metadata(n) {
                Ok(m) if m.is_symlink() => return Err(linked()),
                Ok(m) if !m.is_dir() => return Err(fail("not_folder", "A file stands where the plan needs a folder")),
                Ok(_) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => match made.as_deref_mut() { Some(list) => { d.create_dir(n)?; list.push(at.clone()); } None => return Err(e.into()) },
                Err(e) => return Err(e.into()),
            }
            d = d.open_dir_nofollow(n)?;
        }
        Ok((d, last))
    }
    fn file(&self, rel: &str) -> Res<(File, Metadata)> {
        let (d, n) = self.parent(rel, None)?;
        if d.symlink_metadata(n)?.is_symlink() { return Err(linked()); }
        let mut o = OpenOptions::new(); o.read(true).follow(FollowSymlinks::No);
        let f = d.open_with(n, &o)?; let m = f.metadata()?;
        if !m.is_file() { return Err(fail("not_file", "This is not a file")); }
        // A second name of a file can belong to a place that was never chosen.
        if m.nlink() > 1 { return Err(linked()); }
        Ok((f, m))
    }
    pub fn real(&self, rel: &str) -> PathBuf { rel.split('/').fold(self.path.clone(), |p, n| p.join(n)) }

    pub fn list(&self) -> Res<Listing> {
        let mut out = Listing::default(); let mut queue = vec![(self.dir.try_clone()?, String::new(), 0)];
        while let Some((d, at, deep)) = queue.pop() {
            let Ok(entries) = d.entries() else { out.closed += 1; continue };
            for e in entries {
                let Ok(e) = e else { continue }; let name = e.file_name(); let Some(name) = name.to_str() else { out.closed += 1; continue };
                let Ok(m) = d.symlink_metadata(name) else { continue };
                if closed(name) || !plain(name) || m.is_symlink() || !(m.is_file() || m.is_dir()) { out.closed += 1; continue; }
                let path = if at.is_empty() { name.to_string() } else { format!("{at}/{name}") };
                if out.items.len() >= MAX_ITEMS { out.more = true; return Ok(out); }
                if m.is_dir() { if deep < 24 { if let Ok(x) = d.open_dir_nofollow(name) { queue.push((x, path.clone(), deep + 1)); } } }
                else if cfg!(unix) && m.nlink() > 1 { out.closed += 1; continue; }
                out.items.push(Item { path, folder: m.is_dir(), size: if m.is_dir() { 0 } else { m.len() }, modified: millis(&m) });
            }
        }
        out.items.sort_by(|a, b| a.path.cmp(&b.path)); Ok(out)
    }
    pub fn read(&self, rel: &str, max: u64) -> Res<(Vec<u8>, bool)> {
        let (f, m) = self.file(rel)?; let mut b = Vec::new(); f.take(max).read_to_end(&mut b)?; Ok((b, m.len() > max))
    }
    pub fn hash(&self, rel: &str) -> Res<String> {
        use sha2::Digest; let (mut f, _) = self.file(rel)?; let mut h = sha2::Sha256::new(); let mut b = vec![0u8; 1 << 16];
        loop { let n = f.read(&mut b)?; if n == 0 { return Ok(hex(&h.finalize())); } h.update(&b[..n]); }
    }
    pub fn look(&self, rel: &str) -> Res<Look> {
        let (_, m) = self.file(rel)?; Ok(Look { size: m.len(), modified: millis(&m), number: format!("{}:{}", m.dev(), m.ino()), hash: if m.len() <= MAX_HASH { Some(self.hash(rel)?) } else { None } })
    }
    /// Is there anything under this name, whatever it is?
    pub fn taken(&self, rel: &str) -> Res<bool> {
        match self.parent(rel, None) { Ok((d, n)) => Ok(d.symlink_metadata(n).is_ok()), Err(e) if e.code == "not_found" => Ok(false), Err(e) => Err(e) }
    }
    /// Moves a file and makes the folders on the way. It never replaces another file.
    pub fn rename(&self, from: &str, to: &str, made: &mut Vec<String>) -> Res<()> {
        self.file(from)?; let (a, an) = self.parent(from, None)?; let (b, bn) = self.parent(to, Some(made))?;
        if let Ok(m) = b.symlink_metadata(bn) { // Only a change of letter case may meet the same file here.
            let s = a.symlink_metadata(an)?; if !(cfg!(unix) && m.dev() == s.dev() && m.ino() == s.ino() && an != bn) { return Err(fail("name_taken", "A file with this name appeared after the plan was made")); }
        }
        a.rename(an, &b, bn)?; Ok(())
    }
    /// Writes a new file whole: either all of it appears or nothing.
    pub fn write(&self, rel: &str, data: &[u8], made: &mut Vec<String>) -> Res<()> {
        let (d, n) = self.parent(rel, Some(made))?; if d.symlink_metadata(n).is_ok() { return Err(fail("name_taken", "A file with this name appeared after the plan was made")); }
        let tmp = format!(".agentut-{}", crate::new_id()); let mut o = OpenOptions::new(); o.write(true).create_new(true);
        let r = (|| -> Res<()> { let mut f = d.open_with(&tmp, &o)?; f.write_all(data)?; f.sync_all()?; drop(f); d.rename(&tmp, &d, n)?; Ok(()) })();
        if r.is_err() { let _ = d.remove_file(&tmp); } r
    }
    /// Takes a file back from the trash of the system. The path there was given by the system itself.
    pub fn bring(&self, from: &Path, rel: &str, made: &mut Vec<String>) -> Res<()> {
        let (d, n) = self.parent(rel, Some(made))?; if d.symlink_metadata(n).is_ok() { return Err(fail("name_taken", "A file with this name is already there")); }
        let (Some(p), Some(name)) = (from.parent(), from.file_name()) else { return Err(fail("not_found", "The file is no longer in the Trash")) };
        let t = Dir::open_ambient_dir(p, ambient_authority())?;
        if t.rename(name, &d, n).is_ok() { return Ok(()); }
        t.copy(name, &d, n)?; let _ = t.remove_file(name); Ok(()) // another disk
    }
    /// Removes folders that the plan made, if nothing is left in them.
    pub fn tidy(&self, made: &[String]) { for m in made.iter().rev() { if let Ok((d, n)) = self.parent(m, None) { let _ = d.remove_dir(n); } } }
}
pub fn moved() -> Fail { fail("folder_moved", "This folder was moved or renamed. Choose it again") }

/// A free name close to the wished one: “Report (restored).pdf”.
pub fn free_name(f: &Folder, rel: &str, word: &str) -> Res<String> {
    let (dir, name) = rel.rsplit_once('/').map(|(a, b)| (format!("{a}/"), b)).unwrap_or((String::new(), rel));
    let (stem, ext) = name.rsplit_once('.').map(|(a, b)| (a, format!(".{b}"))).unwrap_or((name, String::new()));
    for n in 1..200 { let t = format!("{dir}{stem} ({word}{}){ext}", if n > 1 { format!(" {n}") } else { String::new() }); if !f.taken(&t)? { return Ok(t); } }
    Err(fail("name_taken", "There are too many files with this name"))
}
