//! The trash of the system. Agents never delete for good: everything goes here and can come back.
use crate::{fail, Res};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Where the system put the file. `note` is the small file with which Windows and Linux remember the old place.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct InTrash { pub path: PathBuf, pub note: Option<PathBuf> }

pub trait Trash: Send + Sync { fn put(&self, real: &Path) -> Res<InTrash>; }
pub struct SystemTrash;

fn refused() -> crate::Fail { fail("trash", "The system couldn’t move this file to the Trash, so it stays where it is") }

#[cfg(target_os = "macos")]
impl Trash for SystemTrash {
    fn put(&self, real: &Path) -> Res<InTrash> {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let path = NSString::from_str(real.to_str().ok_or_else(refused)?);
        let url = NSURL::fileURLWithPath(&path);
        let mut out: Option<objc2::rc::Retained<NSURL>> = None;
        NSFileManager::defaultManager().trashItemAtURL_resultingItemURL_error(&url, Some(&mut out)).map_err(|_| refused())?;
        let at = out.and_then(|u| u.path()).map(|p| PathBuf::from(p.to_string())).ok_or_else(refused)?;
        Ok(InTrash { path: at, note: None })
    }
}

#[cfg(windows)]
impl Trash for SystemTrash {
    fn put(&self, real: &Path) -> Res<InTrash> {
        let real = real.to_path_buf();
        // The shell wants its own thread with a single apartment.
        std::thread::spawn(move || win::recycle(&real)).join().map_err(|_| refused())?.map_err(|_| refused())
    }
}
#[cfg(windows)]
mod win {
    use super::InTrash;
    use std::cell::RefCell;
    use std::path::{Path, PathBuf};
    use std::rc::Rc;
    use windows::core::{implement, Ref, Result, HRESULT, HSTRING, PCWSTR};
    use windows::Win32::Foundation::E_FAIL;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::*;

    /// The shell tells here under which name the file lies in the Recycle Bin.
    #[implement(IFileOperationProgressSink)]
    struct Sink(Rc<RefCell<Option<PathBuf>>>);
    #[allow(non_snake_case)]
    impl IFileOperationProgressSink_Impl for Sink_Impl {
        fn StartOperations(&self) -> Result<()> { Ok(()) }
        fn FinishOperations(&self, _: HRESULT) -> Result<()> { Ok(()) }
        fn PreRenameItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostRenameItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        fn PreMoveItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostMoveItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        fn PreCopyItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostCopyItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        /// Without room in the Recycle Bin the shell would delete for good. That is refused.
        fn PreDeleteItem(&self, flags: u32, _: Ref<'_, IShellItem>) -> Result<()> { if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 { Err(E_FAIL.into()) } else { Ok(()) } }
        fn PostDeleteItem(&self, _: u32, _: Ref<'_, IShellItem>, hr: HRESULT, new: Ref<'_, IShellItem>) -> Result<()> {
            hr.ok()?;
            if let Some(i) = new.as_ref() { unsafe { let p = i.GetDisplayName(SIGDN_FILESYSPATH)?; *self.0.borrow_mut() = p.to_string().ok().map(PathBuf::from); CoTaskMemFree(Some(p.0 as _)); } }
            Ok(())
        }
        fn PreNewItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostNewItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR, _: &PCWSTR, _: u32, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> { Ok(()) }
        fn ResetTimer(&self) -> Result<()> { Ok(()) }
        fn PauseTimer(&self) -> Result<()> { Ok(()) }
        fn ResumeTimer(&self) -> Result<()> { Ok(()) }
    }
    pub fn recycle(real: &Path) -> Result<InTrash> {
        // The shell doesn’t know the long form of a path.
        let plain = real.to_string_lossy().trim_start_matches(r"\\?\").to_string(); let at = Rc::new(RefCell::new(None));
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let r = (|| -> Result<()> {
                let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
                op.SetOperationFlags(FOF_NO_UI | FOF_ALLOWUNDO | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE)?;
                let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(plain), None)?; let sink: IFileOperationProgressSink = Sink(at.clone()).into();
                op.DeleteItem(&item, &sink)?; op.PerformOperations()?; if op.GetAnyOperationsAborted()?.as_bool() { return Err(E_FAIL.into()); } Ok(())
            })();
            CoUninitialize(); r?;
        }
        let path = at.borrow_mut().take().ok_or_else(|| windows::core::Error::from(E_FAIL))?;
        let note = path.file_name().map(|n| n.to_string_lossy().to_string()).filter(|n| n.starts_with("$R")).map(|n| path.with_file_name(format!("$I{}", &n[2..])));
        Ok(InTrash { path, note })
    }
}

/// The trash of the free desktops. The app is not released for Linux, the tests and the preview run on it.
#[cfg(all(unix, not(target_os = "macos")))]
impl Trash for SystemTrash {
    fn put(&self, real: &Path) -> Res<InTrash> { let base = dirs::data_dir().ok_or_else(refused)?.join("Trash"); FolderTrash(base).put(real) }
}

/// A trash in a plain folder, as the free desktops describe it.
pub struct FolderTrash(pub PathBuf);
impl Trash for FolderTrash {
    fn put(&self, real: &Path) -> Res<InTrash> {
        let (files, info) = (self.0.join("files"), self.0.join("info")); std::fs::create_dir_all(&files)?; std::fs::create_dir_all(&info)?;
        let name = format!("{}-{}", &crate::new_id()[..8], real.file_name().ok_or_else(refused)?.to_string_lossy()); let (path, note) = (files.join(&name), info.join(format!("{name}.trashinfo")));
        std::fs::write(&note, format!("[Trash Info]\nPath={}\n", real.display()))?;
        if std::fs::rename(real, &path).is_err() { std::fs::copy(real, &path)?; std::fs::remove_file(real)?; }
        Ok(InTrash { path, note: Some(note) })
    }
}
