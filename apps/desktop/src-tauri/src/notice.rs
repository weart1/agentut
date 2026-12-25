//! Messages of the system. A click leads right to the decision, not to the first page.
use crate::app;
use tauri::AppHandle;

#[cfg(target_os = "macos")]
mod mac {
    use super::*; use block2::RcBlock; use objc2::{define_class, msg_send, rc::Retained, runtime::{Bool, ProtocolObject}, AnyThread, DefinedClass}; use objc2_foundation::{ns_string, NSError, NSObject, NSObjectProtocol, NSString};
    use objc2_user_notifications::*; use std::sync::OnceLock;
    pub struct Vars { app: AppHandle }
    define_class!(
        #[unsafe(super(NSObject))]
        #[ivars = Vars]
        struct Answers;
        unsafe impl NSObjectProtocol for Answers {}
        unsafe impl UNUserNotificationCenterDelegate for Answers {
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn clicked(&self, _: &UNUserNotificationCenter, r: &UNNotificationResponse, done: &block2::DynBlock<dyn Fn()>) {
                let to = r.notification().request().content().targetContentIdentifier(); if let Some(t) = to { app::show_at(&self.ivars().app, &t.to_string()); } done.call(());
            }
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn on_top(&self, _: &UNUserNotificationCenter, _: &UNNotification, done: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>) { done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::Sound,)); }
        }
    );
    struct Keep(#[allow(dead_code)] Retained<Answers>); unsafe impl Send for Keep {} unsafe impl Sync for Keep {}
    static ANSWERS: OnceLock<Keep> = OnceLock::new();
    /// Outside a bundle the system has no name for the app and stops it, so work from the terminal has no messages.
    fn bundled() -> bool { std::env::current_exe().is_ok_and(|p| p.ancestors().any(|a| a.extension().is_some_and(|e| e == "app"))) }
    pub fn ready(app: &AppHandle) {
        if !bundled() { return; } let a: Retained<Answers> = unsafe { msg_send![super(Answers::alloc().set_ivars(Vars { app: app.clone() })), init] }; let c = UNUserNotificationCenter::currentNotificationCenter(); c.setDelegate(Some(ProtocolObject::from_ref(&*a))); let _ = ANSWERS.set(Keep(a));
        c.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &RcBlock::new(|_: Bool, _: *mut NSError| {}));
    }
    pub fn show(title: &str, body: &str, link: &str, sound: bool) {
        if !bundled() { return; } let c = UNMutableNotificationContent::new(); c.setTitle(&NSString::from_str(title)); c.setBody(&NSString::from_str(body)); c.setTargetContentIdentifier(Some(&NSString::from_str(link))); c.setThreadIdentifier(ns_string!("agents")); if sound { c.setSound(Some(&UNNotificationSound::defaultSound())); }
        // The same event has the same name, so it never shows twice.
        UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(link), &c, None), None);
    }
}
#[cfg(target_os = "macos")]
pub fn ready(app: &AppHandle) { mac::ready(app); }
#[cfg(target_os = "macos")]
pub fn show(_: &AppHandle, title: &str, body: &str, link: &str, sound: bool) { mac::show(title, body, link, sound); }

#[cfg(not(target_os = "macos"))]
pub fn ready(_: &AppHandle) {}
#[cfg(windows)]
pub fn show(app: &AppHandle, title: &str, body: &str, link: &str, sound: bool) {
    use tauri_winrt_notification::{Sound, Toast}; let (a, l) = (app.clone(), link.to_string());
    let _ = Toast::new(&app.config().identifier).title(title).text1(body).sound(sound.then_some(Sound::Default)).on_activated(move |_| { app::show_at(&a, &l); Ok(()) }).show();
}
#[cfg(target_os = "linux")]
pub fn show(app: &AppHandle, title: &str, body: &str, link: &str, _: bool) { let _ = (app, app::show_at as fn(&AppHandle, &str), link); let _ = std::process::Command::new("notify-send").arg(title).arg(body).spawn(); }
