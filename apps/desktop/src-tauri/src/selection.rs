//! The text that the person selected in another program. A field for a password is never read (D-03).
use std::path::Path;

#[cfg(target_os = "macos")]
pub fn read(data: &Path) -> Option<String> {
    use core_foundation::{base::{CFType, CFTypeRef, TCFType}, boolean::CFBoolean, dictionary::{CFDictionary, CFDictionaryRef}, string::{CFString, CFStringRef}};
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" { fn AXIsProcessTrustedWithOptions(o: CFDictionaryRef) -> bool; fn AXUIElementCreateSystemWide() -> CFTypeRef; fn AXUIElementCopyAttributeValue(e: CFTypeRef, a: CFStringRef, v: *mut CFTypeRef) -> i32; fn AXUIElementSetMessagingTimeout(e: CFTypeRef, s: f32) -> i32; }
    // The system asks for this right only once. Without it the quick call works, just without the selected text.
    let mark = data.join("asked-accessibility"); let ask = !mark.exists(); if ask { let _ = std::fs::write(&mark, b""); }
    let o = CFDictionary::from_CFType_pairs(&[(CFString::from_static_string("AXTrustedCheckOptionPrompt").as_CFType(), CFBoolean::from(ask).as_CFType())]); if !unsafe { AXIsProcessTrustedWithOptions(o.as_concrete_TypeRef()) } { return None; }
    let get = |e: &CFType, a: &'static str| -> Option<CFType> { let mut v: CFTypeRef = std::ptr::null(); let n = CFString::from_static_string(a); (unsafe { AXUIElementCopyAttributeValue(e.as_CFTypeRef(), n.as_concrete_TypeRef(), &mut v) } == 0 && !v.is_null()).then(|| unsafe { CFType::wrap_under_create_rule(v) }) };
    let words = |v: CFType| v.downcast::<CFString>().map(|s| s.to_string()); let all = unsafe { CFType::wrap_under_create_rule(AXUIElementCreateSystemWide()) }; unsafe { AXUIElementSetMessagingTimeout(all.as_CFTypeRef(), 0.4) };
    let e = get(&all, "AXFocusedUIElement")?; if get(&e, "AXSubrole").and_then(words).as_deref() == Some("AXSecureTextField") { return None; } get(&e, "AXSelectedText").and_then(words).filter(|t| !t.trim().is_empty())
}
#[cfg(windows)]
pub fn read(_: &Path) -> Option<String> {
    use windows::Win32::{System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED}, UI::Accessibility::{CUIAutomation, IUIAutomation, IUIAutomationTextPattern, UIA_TextPatternId}};
    // The other program may not answer. The quick call doesn’t wait for it.
    let (tx, rx) = std::sync::mpsc::channel(); std::thread::spawn(move || { let t = (|| unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED); let a: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?; let e = a.GetFocusedElement().ok()?; if e.CurrentIsPassword().ok()?.as_bool() { return None; }
        let p: IUIAutomationTextPattern = e.GetCurrentPatternAs(UIA_TextPatternId).ok()?; let l = p.GetSelection().ok()?; let mut s = String::new(); for i in 0..l.Length().ok()?.min(20) { s.push_str(&l.GetElement(i).ok()?.GetText(8000).ok()?.to_string()); } Some(s).filter(|t| !t.trim().is_empty())
    })(); let _ = tx.send(t); }); rx.recv_timeout(std::time::Duration::from_millis(400)).ok().flatten()
}
#[cfg(target_os = "linux")]
pub fn read(_: &Path) -> Option<String> { None }
