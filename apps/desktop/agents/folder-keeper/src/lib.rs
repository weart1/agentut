//! Folder Keeper: puts loose files into folders by kind and finds copies. It works without a network and without a model.
use agentut_local::{agent, Context, Fail, File, Plan};
use std::collections::{BTreeMap, HashSet};

const DAY: i64 = 24 * 3600 * 1000;
const KINDS: [(&str, &[&str]); 8] = [
    ("Documents", &["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "pages", "epub"]), ("Spreadsheets", &["xls", "xlsx", "csv", "ods", "numbers"]), ("Presentations", &["ppt", "pptx", "odp"]),
    ("Pictures", &["jpg", "jpeg", "png", "gif", "heic", "webp", "svg", "tif", "tiff", "bmp"]), ("Video", &["mp4", "mov", "avi", "mkv", "webm"]), ("Music", &["mp3", "wav", "m4a", "flac", "ogg", "aac"]),
    ("Archives", &["zip", "rar", "7z", "tar", "gz"]), ("Installers", &["dmg", "exe", "msi", "pkg", "appx"]),
];
pub fn kind(name: &str) -> Option<&'static str> { let e = name.rsplit_once('.')?.1.to_lowercase(); KINDS.iter().find(|k| k.1.contains(&e.as_str())).map(|k| k.0) }
/// The copy is the file whose name says so, then the one that lies deeper, then the newer one.
pub fn copy_rank(f: &File) -> (bool, usize, i64) {
    let name = f.path.rsplit('/').next().unwrap_or("").to_lowercase(); let stem = name.rsplit_once('.').map(|x| x.0).unwrap_or(&name);
    let numbered = stem.strip_suffix(')').and_then(|s| s.rsplit_once(" (")).is_some_and(|x| !x.1.is_empty() && x.1.chars().all(|c| c.is_ascii_digit()));
    (numbered || stem.ends_with(" copy") || stem.contains(" copy ") || stem.starts_with("copy of "), f.path.matches('/').count(), f.modified)
}

fn work(ctx: &Context) -> Result<Plan, Fail> {
    let task = ctx.task.to_lowercase(); let has = |l: &[&str]| l.iter().any(|w| task.contains(w));
    let (copies, order) = (has(&["copies", "copy", "duplicate", "repeated", "twice"]), has(&["sort", "tidy", "order", "kind", "clean"])); let (find, sort) = (copies || !order, order || !copies);
    let write = ctx.folders.iter().any(|f| f.write); let all = ctx.files()?; let files: Vec<&File> = all.iter().filter(|f| !f.folder).collect();
    let mut plan = Plan::new(""); let mut taken: HashSet<String> = HashSet::new(); let mut names: HashSet<String> = all.iter().map(|f| f.path.to_lowercase()).collect(); let (mut saved, mut same, mut moved) = (0, 0, 0);
    if find {
        let mut by_size: BTreeMap<u64, Vec<&File>> = BTreeMap::new(); for f in files.iter().filter(|f| f.size > 0) { by_size.entry(f.size).or_default().push(f); }
        let groups: Vec<_> = by_size.into_values().filter(|g| g.len() > 1).collect();
        for (i, g) in groups.iter().enumerate() {
            ctx.progress(&format!("Comparing files, group {} of {}", i + 1, groups.len())); let mut by_hash: BTreeMap<String, Vec<&File>> = BTreeMap::new();
            for f in g { if let Ok(h) = ctx.hash(&f.path) { by_hash.entry(h).or_default().push(f); } }
            for mut l in by_hash.into_values().filter(|s| s.len() > 1) { l.sort_by_key(|f| copy_rank(f)); let keep = l[0].path.split_once('/').map(|x| x.1).unwrap_or(&l[0].path); for f in &l[1..] { plan.trash(&f.path, format!("The same file as {keep}")); taken.insert(f.path.clone()); saved += f.size; same += 1; } }
        }
    }
    if sort {
        ctx.progress("Looking at loose files");
        for f in files.iter().filter(|f| !taken.contains(&f.path)) {
            let Some((root, rest)) = f.path.split_once('/') else { continue }; if rest.contains('/') { continue; } let Some(k) = kind(rest) else { continue };
            if k == "Installers" && ctx.now - f.modified > 90 * DAY { plan.trash(&f.path, "An installer older than 90 days"); saved += f.size; continue; }
            let to = free(&names, &format!("{root}/{k}/{rest}")); names.insert(to.to_lowercase()); plan.move_file(&f.path, to, format!("Loose file, goes to {k}")); moved += 1;
        }
    }
    let size = |b: u64| if b >= 1 << 20 { format!("{:.1} MB", b as f64 / (1 << 20) as f64) } else { format!("{} KB", b.div_ceil(1024)) };
    let mut text = format!("I looked at {} files in {} {}.", files.len(), ctx.folders.len(), if ctx.folders.len() == 1 { "folder" } else { "folders" });
    if same > 0 { text += &format!(" {same} {} byte for byte.", if same == 1 { "is the same as another file" } else { "are the same as other files" }); } if saved > 0 { text += &format!(" Without the extra files you get {} back.", size(saved)); }
    if moved > 0 { text += &format!(" {moved} loose {} into folders by kind.", if moved == 1 { "file can go" } else { "files can go" }); } if plan.is_empty() { text += " Everything is already in order."; }
    if !write && !plan.is_empty() { text += " I may only read this folder. Allow changes if you want me to prepare a plan."; plan = Plan::new(""); }
    plan.answer(text); Ok(plan)
}
fn free(names: &HashSet<String>, wish: &str) -> String { if !names.contains(&wish.to_lowercase()) { return wish.into(); } let (a, e) = wish.rsplit_once('.').unwrap_or((wish, "")); (2..).map(|n| format!("{a} {n}.{e}")).find(|t| !names.contains(&t.to_lowercase())).unwrap_or_else(|| wish.into()) }
agent!(work);

#[cfg(test)]
mod tests {
    use super::*;
    fn file(path: &str, modified: i64) -> File { File { path: path.into(), folder: false, size: 1, modified } }
    #[test]
    fn a_copy_is_known_by_its_name_then_by_its_place() {
        assert!(copy_rank(&file("A/report (1).pdf", 1)) > copy_rank(&file("A/B/report.pdf", 9))); assert!(copy_rank(&file("A/report copy.pdf", 1)) > copy_rank(&file("A/report.pdf", 9)));
        assert!(copy_rank(&file("A/B/x.pdf", 1)) > copy_rank(&file("A/x.pdf", 9))); assert!(copy_rank(&file("A/Plan (final).pdf", 1)) < copy_rank(&file("A/Plan (final) (2).pdf", 1)));
    }
    #[test]
    fn unknown_kinds_stay_where_they_are() { assert_eq!(kind("a.PDF"), Some("Documents")); assert_eq!(kind("a.unknown"), None); assert_eq!(kind("README"), None); }
}
