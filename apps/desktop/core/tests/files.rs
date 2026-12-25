//! APP-5: an agent never leaves the chosen folder. APP-7: a plan is taken back as a whole.
use agentut_core::folder::{Folder, Identity};
use agentut_core::grants::{give, refresh, Grant};
use agentut_core::places::{closed, plain, Places};
use agentut_core::plan::{make, summary, Opened, Plan, Status, Wish};
use agentut_core::trash::{FolderTrash, Trash};
use agentut_core::undo::{apply, can, recover, restore, undo, Journal, State};
use serde_json::json;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

struct Home { _t: tempfile::TempDir, home: PathBuf, docs: PathBuf, places: Places, trash: FolderTrash }
fn home() -> Home {
    let t = tempfile::tempdir().unwrap(); let root = t.path().canonicalize().unwrap(); let home = root.join("maya"); let docs = home.join("Documents"); fs::create_dir_all(&docs).unwrap(); fs::create_dir_all(home.join("app")).unwrap();
    Home { places: Places { home: home.clone(), data: home.join("app"), system: vec![root.join("System")] }, trash: FolderTrash(root.join("Trash")), home, docs, _t: t }
}
fn put(p: &Path, text: &str) { fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, text).unwrap(); }
fn opened(docs: &Path, write: bool) -> Vec<Opened> { vec![Opened { id: "g".into(), label: "Documents".into(), write, folder: Folder::open(docs).unwrap() }] }
fn wishes(v: serde_json::Value) -> Vec<Wish> { serde_json::from_value(v).unwrap() }
fn plan(f: &[Opened], w: serde_json::Value) -> Plan { Plan { id: "p".into(), run_id: "r".into(), installation_id: "i".into(), agent: "Folder Keeper".into(), created_at: 0, note: String::new(), status: Status::Waiting, changes: make(f, wishes(w)).unwrap() } }
fn marked(p: &Plan) -> HashSet<u32> { p.changes.iter().filter(|c| c.marked()).map(|c| c.n).collect() }
fn carry(p: &Plan, chosen: &HashSet<u32>, f: &[Opened], t: &dyn Trash) -> Journal { let mut j = Journal::start(p, chosen, f, 1).unwrap(); apply(p, &mut j, f, t, &mut |_| Ok(()), &mut |_, _| {}).unwrap(); j }
/// Every file and folder with its content.
fn picture(root: &Path) -> BTreeMap<String, String> {
    fn walk(root: &Path, p: &Path, out: &mut BTreeMap<String, String>) { for e in fs::read_dir(p).unwrap() { let e = e.unwrap().path(); let n = e.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"); if e.is_dir() { out.insert(format!("{n}/"), String::new()); walk(root, &e, out) } else { out.insert(n, fs::read_to_string(&e).unwrap()); } } }
    let mut o = BTreeMap::new(); walk(root, root, &mut o); o
}

#[test]
fn app5_places_with_keys_and_the_whole_disk_cannot_be_chosen() {
    let h = home(); let no = |p: PathBuf| h.places.refuse(&p).is_some();
    assert!(no(PathBuf::from(if cfg!(windows) { r"C:\" } else { "/" }))); assert!(no(h.home.clone())); assert!(no(h.home.parent().unwrap().into()));
    for p in [".ssh", ".config/app", "Library/Keychains", "AppData/Roaming/Browser", "Documents/.git", "app", "app/data", "Library/CloudStorage"] { assert!(no(h.home.join(p)), "{p}"); }
    assert!(no(h.home.parent().unwrap().join("System/Drivers"))); for p in ["Documents", "Documents/Invoices", "Downloads", "Library/CloudStorage/Drive/Work", "Library/Mobile Documents/com~apple~CloudDocs/Work"] { assert!(!no(h.home.join(p)), "{p}"); }
}
#[test]
fn app5_the_agent_sees_neither_keys_nor_links() {
    let h = home(); put(&h.home.join("secret.txt"), "outside"); put(&h.home.join(".ssh/id_ed25519"), "key"); put(&h.docs.join("a/plan.txt"), "plan"); put(&h.docs.join(".env"), "TOKEN"); put(&h.docs.join("server.pem"), "key"); put(&h.docs.join("Passwords.kdbx"), "key");
    #[cfg(unix)] { use std::os::unix::fs::symlink; symlink(h.home.join("secret.txt"), h.docs.join("link.txt")).unwrap(); symlink(&h.home, h.docs.join("all")).unwrap(); symlink(h.docs.join("a"), h.docs.join("inside")).unwrap(); fs::hard_link(h.home.join("secret.txt"), h.docs.join("hard.txt")).unwrap(); }
    let f = Folder::open(&h.docs).unwrap(); let l = f.list().unwrap(); assert_eq!(l.items.iter().map(|i| i.path.as_str()).collect::<Vec<_>>(), ["a", "a/plan.txt"]); #[cfg(unix)] assert_eq!(l.closed, 7);
    assert_eq!(f.read("a/plan.txt", 100).unwrap().0, b"plan");
    for p in ["../secret.txt", "a/../../secret.txt", "/etc/hostname", "", ".", "a//plan.txt", ".env", "server.pem", "Passwords.kdbx", "a\\..\\x", "C:/x", "a/plan.txt:stream", "nul"] { assert!(["outside"].contains(&f.read(p, 100).unwrap_err().code.as_str()), "{p}"); }
    #[cfg(unix)] for p in ["link.txt", "all/secret.txt", "all/.ssh/id_ed25519", "inside/plan.txt", "hard.txt"] { let e = f.read(p, 100).unwrap_err(); assert!(["link", "outside"].contains(&e.code.as_str()), "{p}: {e:?}"); assert!(f.hash(p).is_err()); assert!(f.look(p).is_err()); }
}
#[cfg(unix)]
#[test]
fn app5_a_link_that_appears_in_the_middle_changes_nothing() {
    use std::os::unix::fs::symlink; let h = home(); put(&h.docs.join("in/a.txt"), "a"); put(&h.home.join("private/b.txt"), "b"); let f = opened(&h.docs, true);
    let p = plan(&f, json!([{ "op": "move", "from": "Documents/in/a.txt", "to": "Documents/out/a.txt" }])); symlink(h.home.join("private"), h.docs.join("out")).unwrap();
    let j = carry(&p, &marked(&p), &f, &h.trash); assert!(matches!(j.entries[0].state, State::Skipped(_))); assert!(!h.home.join("private/a.txt").exists()); assert!(h.docs.join("in/a.txt").exists());
}
#[test]
fn app5_a_plan_with_a_way_out_is_refused_whole() {
    let h = home(); put(&h.docs.join("a.txt"), "a"); put(&h.home.join("Pictures/x.txt"), "x"); let f = opened(&h.docs, true);
    for w in [json!([{ "op": "trash", "path": "Documents/../Pictures/x.txt" }]), json!([{ "op": "move", "from": "Documents/a.txt", "to": "Documents/../a.txt" }]), json!([{ "op": "write", "path": "Documents/.bashrc", "text": "x" }]), json!([{ "op": "trash", "path": "Pictures/x.txt" }]), json!([{ "op": "move", "from": "Documents/a.txt", "to": "Documents/invoice\u{202e}fdp.exe" }])] { assert_eq!(make(&f, wishes(w.clone())).unwrap_err().code, "outside", "{w}"); }
    assert!(serde_json::from_value::<Vec<Wish>>(json!([{ "op": "delete", "path": "Documents/a.txt" }])).is_err()); assert!(serde_json::from_value::<Vec<Wish>>(json!([{ "op": "trash", "path": "Documents/a.txt", "forever": true }])).is_err());
}
#[test]
fn a_folder_that_moved_must_be_chosen_again() {
    let h = home(); let inv = h.docs.join("Invoices"); fs::create_dir(&inv).unwrap(); let mut l: Vec<Grant> = vec![give(&h.places, &[], &inv, "i", "Folder Keeper", true, Some(5000), 1000).unwrap()]; assert!(l[0].open(2000).is_ok());
    assert_eq!(give(&h.places, &l, &h.docs, "i", "Folder Keeper", true, None, 1000).unwrap_err().code, "already"); assert!(give(&h.places, &l, &h.docs, "other", "Another", false, None, 1000).is_ok());
    fs::rename(&inv, h.docs.join("Old")).unwrap(); fs::create_dir(&inv).unwrap(); // another folder with the same name
    assert_eq!(l[0].open(2000).err().unwrap().code, "folder_moved"); assert!(refresh(&mut l, 2000)); assert!(l[0].ended.as_ref().unwrap().contains("moved")); assert_eq!(l[0].open(2000).err().unwrap().code, "folder_ended");
    let mut t = vec![give(&h.places, &[], &h.docs, "i", "Folder Keeper", false, Some(5000), 1000).unwrap()]; assert!(!refresh(&mut t, 4999)); assert!(refresh(&mut t, 5000));
    assert_eq!(give(&h.places, &[], &h.home.join(".ssh"), "i", "x", true, None, 0).unwrap_err().code, "not_found"); fs::create_dir(h.home.join(".ssh")).unwrap(); assert_eq!(give(&h.places, &[], &h.home.join(".ssh"), "i", "x", true, None, 0).unwrap_err().code, "closed_place");
    #[cfg(unix)] { std::os::unix::fs::symlink(h.home.join(".ssh"), h.docs.join("friendly")).unwrap(); assert_eq!(give(&h.places, &[], &h.docs.join("friendly"), "i", "x", true, None, 0).unwrap_err().code, "closed_place"); }
}
#[test]
fn the_plan_shows_what_would_be_replaced_and_leaves_it_unmarked() {
    let h = home(); put(&h.docs.join("new.txt"), "new"); put(&h.docs.join("sub/old.txt"), "old"); put(&h.docs.join("x.txt"), "x"); put(&h.docs.join("y.txt"), "y"); let f = opened(&h.docs, true);
    let p = plan(&f, json!([{ "op": "move", "from": "Documents/new.txt", "to": "Documents/sub/old.txt" }, { "op": "move", "from": "Documents/x.txt", "to": "Documents/z.txt" }, { "op": "move", "from": "Documents/y.txt", "to": "Documents/Z.txt" }, { "op": "trash", "path": "Documents/x.txt" }, { "op": "trash", "path": "Documents/nothing.txt" }]));
    assert!(p.changes[0].over.is_some() && !p.changes[0].marked()); assert!(p.changes[1].marked()); assert_eq!(p.changes[2].refused.as_deref(), Some("Two files of the plan would get one name")); assert!(p.changes[3].refused.is_some() && p.changes[4].refused.is_some());
    assert_eq!(summary(&p.changes.iter().filter(|c| c.marked()).collect::<Vec<_>>()), "1 file will move"); assert_eq!(marked(&p), HashSet::from([1]));
    let read_only = opened(&h.docs, false); assert!(make(&read_only, wishes(json!([{ "op": "trash", "path": "Documents/x.txt" }]))).unwrap()[0].refused.is_some());
}
#[test]
fn a_file_that_changed_after_the_plan_is_skipped() {
    let h = home(); for n in ["a", "b", "c"] { put(&h.docs.join(format!("{n}.txt")), n); } let f = opened(&h.docs, true);
    let p = plan(&f, json!([{ "op": "trash", "path": "Documents/a.txt" }, { "op": "move", "from": "Documents/b.txt", "to": "Documents/B/b.txt" }, { "op": "move", "from": "Documents/c.txt", "to": "Documents/C/c.txt" }]));
    fs::write(h.docs.join("a.txt"), "Z").unwrap(); put(&h.docs.join("C/c.txt"), "came later"); let j = carry(&p, &marked(&p), &f, &h.trash);
    assert_eq!(j.entries[0].state, State::Skipped("The file changed after the plan was made".into())); assert_eq!(j.entries[1].state, State::Done); assert_eq!(j.entries[2].state, State::Skipped("A file with this name appeared after the plan was made".into()));
    assert_eq!(fs::read_to_string(h.docs.join("a.txt")).unwrap(), "Z"); assert_eq!(fs::read_to_string(h.docs.join("C/c.txt")).unwrap(), "came later"); assert_eq!(j.result(), "Moved 1 file, skipped 2 files");
}
#[test]
fn app7_a_whole_run_is_taken_back() {
    let h = home(); for i in 0..60 { put(&h.docs.join(format!("file {i}.txt")), &format!("text {i}")); } put(&h.docs.join("report.txt"), "old report"); put(&h.docs.join("deep/er/x.txt"), "x"); fs::create_dir(h.docs.join("empty")).unwrap(); let before = picture(&h.docs); let f = opened(&h.docs, true);
    let mut w: Vec<_> = (0..40).map(|i| json!({ "op": "move", "from": format!("Documents/file {i}.txt"), "to": format!("Documents/Sorted/{}/file {i}.txt", i % 4) })).collect(); w.extend((40..50).map(|i| json!({ "op": "trash", "path": format!("Documents/file {i}.txt") })));
    w.push(json!({ "op": "write", "path": "Documents/report.txt", "text": "new report" })); w.push(json!({ "op": "write", "path": "Documents/List/all.txt", "text": "list" })); w.push(json!({ "op": "move", "from": "Documents/file 50.txt", "to": "Documents/file 0.txt" })); w.push(json!({ "op": "move", "from": "Documents/file 51.txt", "to": "Documents/deep/er/x.txt" }));
    let p = plan(&f, json!(w)); let all: HashSet<u32> = p.changes.iter().filter(|c| c.refused.is_none()).map(|c| c.n).collect(); assert_eq!(all.len(), 54); let mut j = carry(&p, &all, &f, &h.trash); assert_eq!(j.skipped(), 0); assert_ne!(picture(&h.docs), before);
    assert_eq!(fs::read_to_string(h.docs.join("report.txt")).unwrap(), "new report"); assert_eq!(fs::read_to_string(h.docs.join("deep/er/x.txt")).unwrap(), "text 51"); assert_eq!(fs::read_to_string(h.docs.join("file 0.txt")).unwrap(), "text 50");
    let r = undo(&mut j, &h.trash, &mut |_| Ok(())).unwrap(); assert_eq!((r.restored, r.left.len()), (54, 0)); assert_eq!(picture(&h.docs), before); assert_eq!(undo(&mut j, &h.trash, &mut |_| Ok(())).unwrap().restored, 0);
}
#[test]
fn undo_keeps_both_versions_if_the_person_changed_a_file_later() {
    let h = home(); put(&h.docs.join("report.txt"), "mine"); put(&h.docs.join("old.txt"), "old"); let f = opened(&h.docs, true);
    let p = plan(&f, json!([{ "op": "write", "path": "Documents/report.txt", "text": "by agent" }, { "op": "trash", "path": "Documents/old.txt" }, { "op": "write", "path": "Documents/new.txt", "text": "by agent" }])); let mut j = carry(&p, &HashSet::from([0, 1, 2]), &f, &h.trash);
    fs::write(h.docs.join("report.txt"), "by agent, corrected by me").unwrap(); fs::write(h.docs.join("old.txt"), "another").unwrap(); fs::write(h.docs.join("new.txt"), "corrected").unwrap(); assert_eq!(undo(&mut j, &h.trash, &mut |_| Ok(())).unwrap().restored, 3);
    let t = picture(&h.docs); assert_eq!(t["report.txt"], "by agent, corrected by me"); assert_eq!(t["report (restored).txt"], "mine"); assert_eq!(t["old.txt"], "another"); assert_eq!(t["old (restored).txt"], "old"); assert_eq!(t["new.txt"], "corrected");
}
#[test]
fn an_empty_trash_is_said_plainly() {
    let h = home(); put(&h.docs.join("a.txt"), "a"); put(&h.docs.join("b.txt"), "b"); let f = opened(&h.docs, true); let p = plan(&f, json!([{ "op": "trash", "path": "Documents/a.txt" }, { "op": "move", "from": "Documents/b.txt", "to": "Documents/c.txt" }])); let mut j = carry(&p, &marked(&p), &f, &h.trash);
    fs::remove_file(&j.entries[0].trash.as_ref().unwrap().path).unwrap(); assert_eq!(can(&j, &j.entries[0]).unwrap_err(), "The Trash was emptied"); assert_eq!(restore(&mut j, 0, &h.trash).unwrap_err().message, "The Trash was emptied"); assert_eq!(j.entries[0].state, State::Lost("The Trash was emptied".into())); assert_eq!(restore(&mut j, 1, &h.trash).unwrap(), "b.txt");
}
#[test]
fn a_sudden_stop_leaves_a_run_that_can_be_taken_back() {
    let h = home(); for n in ["a", "b", "c"] { put(&h.docs.join(format!("{n}.txt")), n); } let before = picture(&h.docs); let f = opened(&h.docs, true);
    let p = plan(&f, json!([{ "op": "move", "from": "Documents/a.txt", "to": "Documents/X/a.txt" }, { "op": "move", "from": "Documents/b.txt", "to": "Documents/X/b.txt" }, { "op": "trash", "path": "Documents/c.txt" }])); let mut j = Journal::start(&p, &marked(&p), &f, 1).unwrap();
    fs::create_dir(h.docs.join("X")).unwrap(); fs::rename(h.docs.join("a.txt"), h.docs.join("X/a.txt")).unwrap(); recover(&mut j); // the power went out after the first file
    assert_eq!(j.entries[0].state, State::Done); assert!(matches!(j.entries[1].state, State::Skipped(_)) && matches!(j.entries[2].state, State::Skipped(_))); undo(&mut j, &h.trash, &mut |_| Ok(())).unwrap(); fs::remove_dir(h.docs.join("X")).ok(); assert_eq!(picture(&h.docs), before);
}
#[test]
fn names_that_a_system_reads_in_its_own_way_are_refused() {
    for n in ["CON", "com1.txt", "a.", "a ", " a", "a:b", "a|b", "x\u{0}y", "..", ".hidden", "a/../b", "a\u{2066}b"] { assert!(!plain(n), "{n:?}"); } for n in ["Отчёт 2027.pdf", "a (1).txt", "Ünïcode.txt", "conto.txt", "a.b.c"] { assert!(plain(n), "{n}"); }
    for n in ["id_rsa", "Login Data", "key4.db", "x.PFX", "wallet.dat", ".DS_Store"] { assert!(closed(n), "{n}"); } assert!(!closed("keynote.txt")); let _ = Identity { disk: "".into(), number: "".into() };
}
