use crate::{
    assets,
    db::{self, string},
    media, Library,
};
use anyhow::{bail, ensure, Result};
use serde_json::{json, Value as V};
use std::{
    fs,
    io::Cursor,
    path::{Path, PathBuf},
    process::Command,
};

pub fn action(home: &Library, c: &rusqlite::Connection, p: &V, owner: isize) -> Result<V> {
    let action = string(p, "action")?;
    let mut files = Vec::new();
    let mut png = None;
    let ids = db::list(p, "ids")?;
    ensure!(!ids.is_empty(), "没有选中文件");
    for id in ids {
        let key = id.as_str().ok_or_else(|| anyhow::anyhow!("无效 ID"))?;
        let a = assets::get(c, home, key)?;
        let file = PathBuf::from(string(&a, "filePath")?);
        ensure!(file.is_file(), "文件已移动或删除");
        if matches!(action, "open" | "reveal") {
            open(&file, action == "reveal")?;
            return Ok(json!({"success":true}));
        }
        ensure!(
            matches!(action, "copy" | "files" | "pixels"),
            "未知剪贴板操作"
        );
        if action != "files" && ids.len() == 1 && a["kind"] == "image" {
            if let Ok(img) = media::decode(&file) {
                let mut bytes = Cursor::new(vec![]);
                img.write_to(&mut bytes, image::ImageFormat::Png)?;
                png = Some((img.to_rgba8(), bytes.into_inner()));
            }
        }
        let name = assets::safe_name(string(&a, "fileName")?);
        if file.file_name().and_then(|v| v.to_str()) == Some(name.as_str()) {
            files.push(file);
        } else {
            uuid::Uuid::parse_str(key)?;
            let dir = home.root.join("data/clipboard").join(key);
            fs::create_dir_all(&dir)?;
            let alias = dir.join(name);
            if !alias.exists()
                || alias.metadata()?.len() != file.metadata()?.len()
                || alias.metadata()?.modified()? < file.metadata()?.modified()?
            {
                fs::copy(file, &alias)?;
            }
            files.push(alias);
        }
    }
    if action == "pixels" {
        let (rgba, _) = png.ok_or_else(|| anyhow::anyhow!("不支持该图片格式"))?;
        arboard::Clipboard::new()?.set_image(arboard::ImageData {
            width: rgba.width() as usize,
            height: rgba.height() as usize,
            bytes: rgba.into_raw().into(),
        })?;
    } else {
        native::copy(&files, png, owner)?;
    }
    Ok(json!({"success":true}))
}

fn open(file: &Path, reveal: bool) -> Result<()> {
    let ext = file
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    if !reveal
        && !matches!(
            ext.as_str(),
            "png"
                | "jpg"
                | "jpeg"
                | "gif"
                | "webp"
                | "avif"
                | "bmp"
                | "pdf"
                | "txt"
                | "mp3"
                | "wav"
                | "m4a"
                | "aac"
                | "ogg"
                | "flac"
                | "mp4"
                | "mov"
                | "mkv"
                | "avi"
                | "webm"
                | "docx"
                | "xlsx"
                | "pptx"
        )
    {
        bail!("请在所在文件夹中打开此格式")
    }
    #[cfg(windows)]
    let mut cmd = Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("/usr/bin/open");
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    if reveal {
        #[cfg(windows)]
        cmd.arg("/select,");
        #[cfg(target_os = "macos")]
        cmd.arg("-R");
    }
    cmd.arg(file).spawn()?;
    Ok(())
}

type Pixels = Option<(image::RgbaImage, Vec<u8>)>;

#[cfg(windows)]
mod native {
    use super::*;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::{
        Foundation::GlobalFree,
        System::{DataExchange::*, Memory::*},
    };

    // DROPFILES followed by a double-NUL-terminated UTF-16 file list.
    pub fn drop_list(paths: &[PathBuf]) -> Vec<u8> {
        let mut bytes = vec![0u8; 20];
        bytes[0] = 20;
        bytes[16] = 1;
        for path in paths {
            for ch in path.as_os_str().encode_wide().chain([0]) {
                bytes.extend(ch.to_le_bytes());
            }
        }
        bytes.extend([0, 0]);
        bytes
    }
    fn dib(img: &image::RgbaImage) -> Vec<u8> {
        let mut bytes = vec![0u8; 40];
        bytes[0] = 40;
        bytes[4..8].copy_from_slice(&img.width().to_le_bytes());
        bytes[8..12].copy_from_slice(&img.height().to_le_bytes());
        bytes[12] = 1;
        bytes[14] = 32;
        for row in img.rows().rev() {
            for p in row {
                bytes.extend([p[2], p[1], p[0], p[3]]);
            }
        }
        bytes
    }
    // Successful SetClipboardData transfers ownership to Windows.
    fn write(format: u32, data: &[u8]) -> Result<()> {
        unsafe {
            let mem = GlobalAlloc(GMEM_MOVEABLE, data.len());
            ensure!(!mem.is_null(), "剪贴板内存不足");
            let ptr = GlobalLock(mem);
            if ptr.is_null() {
                GlobalFree(mem);
                bail!("剪贴板内存不可用")
            }
            std::ptr::copy_nonoverlapping(data.as_ptr(), ptr.cast::<u8>(), data.len());
            GlobalUnlock(mem);
            if SetClipboardData(format, mem).is_null() {
                GlobalFree(mem);
                bail!("写入剪贴板失败")
            }
        }
        Ok(())
    }
    pub fn copy(files: &[PathBuf], pixels: Pixels, owner: isize) -> Result<()> {
        let list = drop_list(files);
        let extra = pixels.map(|(img, png)| (dib(&img), png));
        unsafe {
            let mut opened = false;
            for _ in 0..10 {
                if OpenClipboard(owner as _) != 0 {
                    opened = true;
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(40));
            }
            ensure!(opened, "剪贴板被占用");
            struct Guard;
            impl Drop for Guard {
                fn drop(&mut self) {
                    unsafe {
                        CloseClipboard();
                    }
                }
            }
            let _guard = Guard;
            ensure!(EmptyClipboard() != 0, "剪贴板不可写");
            write(15, &list)?;
            if let Some((dib, png)) = extra {
                let format = RegisterClipboardFormatW([80u16, 78, 71, 0].as_ptr());
                if format != 0 {
                    write(format, &png)?;
                }
                write(8, &dib)?;
            }
        }
        Ok(())
    }
    #[test]
    fn unicode_drop_list() {
        let data = drop_list(&[PathBuf::from("中文"), PathBuf::from("b")]);
        assert_eq!(data[16], 1);
        assert_eq!(&data[data.len() - 4..], &[0, 0, 0, 0]);
    }
}

#[cfg(target_os = "macos")]
mod native {
    use super::*;
    use objc2::{
        class, msg_send,
        rc::{autoreleasepool, Retained},
        runtime::AnyObject,
    };
    use objc2_foundation::{NSData, NSString, NSURL};
    // File URLs and the optional PNG representation share one pasteboard item.
    pub fn copy(files: &[PathBuf], pixels: Pixels, _owner: isize) -> Result<()> {
        autoreleasepool(|_| unsafe {
            let board: Retained<AnyObject> = msg_send![class!(NSPasteboard), generalPasteboard];
            let objects: Retained<AnyObject> = msg_send![class!(NSMutableArray), new];
            for file in files {
                let obj: Retained<AnyObject> = msg_send![class!(NSPasteboardItem), new];
                let path = NSString::from_str(&file.to_string_lossy());
                let url: Retained<NSURL> = msg_send![class!(NSURL),fileURLWithPath:&*path];
                let value: Retained<NSString> = msg_send![&*url, absoluteString];
                let ok: bool = msg_send![&*obj,setString:&*value,forType:&*NSString::from_str("public.file-url")];
                ensure!(ok, "无法写入文件 URL");
                if let Some((_, png)) = &pixels {
                    let data = NSData::with_bytes(png);
                    let ok: bool =
                        msg_send![&*obj,setData:&*data,forType:&*NSString::from_str("public.png")];
                    ensure!(ok, "无法写入 PNG");
                }
                let _: () = msg_send![&*objects,addObject:&*obj];
            }
            let _: isize = msg_send![&*board, clearContents];
            let ok: bool = msg_send![&*board,writeObjects:&*objects];
            ensure!(ok, "写入剪贴板失败");
            Ok(())
        })
    }
}
#[cfg(not(any(windows, target_os = "macos")))]
mod native {
    use super::*;
    pub fn copy(_: &[PathBuf], _: Pixels, _: isize) -> Result<()> {
        bail!("该平台暂不支持原生文件复制")
    }
}
