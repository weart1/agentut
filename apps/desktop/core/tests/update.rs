//! APP-6: only a right signature and only a newer version. A version that doesn’t start gives its place back.
use agentut_core::update::{accept, feed, offer, target, Feed, Guard, Start};
use agentut_core::DAY;
use minisign::KeyPair;
use semver::Version;
use std::io::Cursor;
use std::path::PathBuf;

fn sign(k: &KeyPair, d: &[u8]) -> String { minisign::sign(Some(&k.pk), &k.sk, Cursor::new(d), None, None).unwrap().to_string() }
fn list(k: &KeyPair, version: &str, security: bool, file: &[u8]) -> String { serde_json::json!({ "version": version, "released_at": "2027-03-01T00:00:00.000Z", "notes": ["Faster"], "security": security, "builds": { target(): { "url": "https://releases.agentut.com/x", "size": file.len(), "signature": sign(k, file) } } }).to_string() }
fn v(s: &str) -> Version { s.parse().unwrap() }

#[test]
fn app6_a_changed_update_is_not_installed() {
    let k = KeyPair::generate_unencrypted_keypair().unwrap(); let other = KeyPair::generate_unencrypted_keypair().unwrap(); let key = k.pk.to_base64(); let file = b"installer 1.1.0".to_vec(); let j = list(&k, "1.1.0", false, &file); let f: Feed = feed(&key, j.as_bytes(), &sign(&k, j.as_bytes())).unwrap();
    assert!(feed(&key, j.replace("false", "true").as_bytes(), &sign(&k, j.as_bytes())).is_err()); assert!(feed(&key, j.as_bytes(), &sign(&other, j.as_bytes())).is_err()); assert!(feed(&key, j.as_bytes(), "").is_err());
    let o = offer(&v("1.0.0"), &f, &[], &target(), 0, 0, i64::MAX).unwrap(); accept(&key, &v("1.0.0"), &o, &file).unwrap(); let mut bad = file.clone(); bad[3] ^= 1; assert_eq!(accept(&key, &v("1.0.0"), &o, &bad).unwrap_err().code, "update_signature"); assert!(accept(&other.pk.to_base64(), &v("1.0.0"), &o, &file).is_err());
    let mut forged = o.clone(); forged.signature = sign(&other, &bad); assert!(accept(&key, &v("1.0.0"), &forged, &bad).is_err()); assert_eq!(accept(&key, &v("1.1.0"), &o, &file).unwrap_err().code, "update_old"); assert_eq!(accept(&key, &v("2.0.0"), &o, &file).unwrap_err().code, "update_old");
}
#[test]
fn ordinary_updates_wait_for_the_company_and_urgent_ones_do_not() {
    let k = KeyPair::generate_unencrypted_keypair().unwrap(); let at = agentut_core::parse_date("2027-03-01T00:00:00.000Z").unwrap(); let f: Feed = serde_json::from_str(&list(&k, "1.1.0", false, b"x")).unwrap(); let s: Feed = serde_json::from_str(&list(&k, "1.1.0", true, b"x")).unwrap(); let t = target();
    let o = offer(&v("1.0.0"), &f, &[], &t, 14, at, at + DAY).unwrap(); assert_eq!(o.held_until, Some(at + 14 * DAY)); assert!(!o.required(at + 99 * DAY)); assert_eq!(offer(&v("1.0.0"), &f, &[], &t, 400, at, at).unwrap().held_until, Some(at + 30 * DAY)); assert_eq!(offer(&v("1.0.0"), &f, &[], &t, 14, at, at + 15 * DAY).unwrap().held_until, None);
    let o = offer(&v("1.0.0"), &s, &[], &t, 14, at + DAY, at + DAY).unwrap(); assert_eq!((o.held_until, o.must_by), (None, Some(at + 2 * DAY))); assert!(!o.required(at + DAY)); assert!(o.required(at + 2 * DAY));
    for (cur, bad) in [("1.1.0", vec![]), ("1.2.0", vec![]), ("1.0.0", vec!["1.1.0".to_string()])] { assert!(offer(&v(cur), &f, &bad, &t, 0, at, at).is_none(), "{cur}"); } assert!(offer(&v("1.0.0"), &f, &[], "plan9-mips", 0, at, at).is_none());
}
#[test]
fn two_failed_starts_bring_the_previous_version_back() {
    let d = tempfile::tempdir().unwrap(); let mut g = Guard::default(); g.begin("1.0.0", "1.1.0", PathBuf::from("/backup")); g.save(d.path()).unwrap(); let next = |v: &str| { let mut g = Guard::load(d.path()); let r = g.starting(v); g.save(d.path()).unwrap(); r };
    assert_eq!(next("1.1.0"), Start::Normal); assert_eq!(next("1.1.0"), Start::Normal); assert_eq!(next("1.1.0"), Start::GoBack("/backup".into())); assert_eq!(next("1.0.0"), Start::Normal); let g = Guard::load(d.path()); assert_eq!((g.bad, g.came_back), (vec!["1.1.0".to_string()], Some("1.1.0".into())));
    let mut g = Guard::default(); g.begin("1.0.0", "1.1.0", PathBuf::from("/backup")); g.starting("1.1.0"); assert!(g.works("1.1.0")); for _ in 0..5 { assert_eq!(g.starting("1.1.0"), Start::Normal); }
}
