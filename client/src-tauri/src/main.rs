#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod db;
mod media;
mod platform;
#[cfg(test)]
mod tests;

use anyhow::{ensure, Result};
use serde_json::{json, Value as V};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager};
use tempfile::NamedTempFile;

#[derive(Clone)]
struct Library {
    root: PathBuf,
    import_lock: Arc<Mutex<()>>,
    pending: Arc<Mutex<HashMap<String, NamedTempFile>>>,
}
impl Library {
    fn new(root: PathBuf) -> Result<Self> {
        let home = Self {
            root,
            import_lock: Default::default(),
            pending: Default::default(),
        };
        db::init(&home)?;
        Ok(home)
    }
}
fn root(app: &AppHandle) -> Result<PathBuf> {
    if let Some(path) = std::env::var_os("LIM_HOME") {
        return Ok(path.into());
    }
    let config = app.path().app_config_dir()?.join("library.json");
    if config.exists() {
        let path: PathBuf = serde_json::from_slice(&fs::read(config)?)?;
        ensure!(
            path.join("data/library.db").is_file(),
            "素材库已离线，请重新连接磁盘或设置 LIM_HOME"
        );
        return Ok(path);
    }
    let exe = std::env::current_exe()?;
    if let Some(p) = exe
        .ancestors()
        .skip(1)
        .take(6)
        .find(|p| p.join("data/library.db").is_file() && p.join("client/package.json").exists())
    {
        return Ok(p.to_owned());
    }
    Ok(app.path().app_data_dir()?)
}

fn smoke_test() -> bool {
    std::env::var("LIM_SMOKE").as_deref() == Ok("1") && std::env::var_os("LIM_HOME").is_some()
}

fn dispatch(app: &AppHandle, home: &Library, op: &str, p: V) -> Result<V> {
    let mut c = db::connect(home)?;
    let value = match op {
        "listAssets" | "importFiles" | "updateAsset" | "deleteAsset" => {
            assets::run(&c, home, op, p)?
        }
        "platform" => {
            #[cfg(windows)]
            let owner = app
                .get_webview_window("main")
                .ok_or_else(|| anyhow::anyhow!("窗口不可用"))?
                .hwnd()?
                .0 as isize;
            #[cfg(not(windows))]
            let owner = 0;
            platform::action(home, &c, &p, owner)?
        }
        "text" => {
            arboard::Clipboard::new()?.set_text(db::string(&p, "text")?.to_owned())?;
            V::Null
        }
        "startUpload" => {
            let token = db::id();
            let file = NamedTempFile::new_in(home.root.join("data"))?;
            home.pending.lock().unwrap().insert(token.clone(), file);
            json!(token)
        }
        "uploadChunk" => {
            use base64::Engine;
            let bytes =
                base64::engine::general_purpose::STANDARD.decode(db::string(&p, "data")?)?;
            let mut files = home.pending.lock().unwrap();
            files
                .get_mut(db::string(&p, "token")?)
                .ok_or_else(|| anyhow::anyhow!("临时文件已失效"))?
                .write_all(&bytes)?;
            V::Null
        }
        "finishUpload" | "cancelUpload" => {
            let tmp = home
                .pending
                .lock()
                .unwrap()
                .remove(db::string(&p, "token")?);
            if op == "cancelUpload" {
                return Ok(V::Null);
            }
            let tmp = tmp.ok_or_else(|| anyhow::anyhow!("临时文件已失效"))?;
            assets::import(
                &c,
                home,
                tmp.path(),
                db::string(&p, "name")?,
                db::string(&p, "source")?,
            )?
        }
        "saveFile" => {
            let dest = Path::new(db::string(&p, "destination")?);
            if let Some(layout) = p.get("layout") {
                ensure!(
                    dest.extension().is_some_and(|ext| ext == "json"),
                    "布局文件需要 .json 扩展名"
                );
                fs::write(dest, serde_json::to_vec_pretty(layout)?)?;
            } else {
                let src = assets::path(&c, home, db::string(&p, "id")?)?;
                ensure!(
                    fs::canonicalize(&src).ok() != fs::canonicalize(dest).ok(),
                    "不能覆盖原文件"
                );
                fs::copy(src, dest)?;
            }
            V::Null
        }
        "libraryRoot" => json!(home.root),
        "switchLibrary" => {
            ensure!(
                std::env::var_os("LIM_HOME").is_none(),
                "请先取消 LIM_HOME 环境变量"
            );
            let new = PathBuf::from(db::string(&p, "path")?);
            ensure!(new.is_absolute(), "请选择绝对路径");
            ensure!(
                new.join("data/library.db").is_file(),
                "请选择包含 data/library.db 的素材库根目录"
            );
            let _ = Library::new(new.clone())?;
            let dir = app.path().app_config_dir()?;
            fs::create_dir_all(&dir)?;
            fs::write(dir.join("library.json"), serde_json::to_vec(&new)?)?;
            app.restart()
        }
        "ready" => {
            if smoke_test() {
                json!(home.root.join("测试 图片.png"))
            } else {
                V::Null
            }
        }
        "smokeDone" if smoke_test() => {
            fs::write(home.root.join("smoke.ok"), "ready")?;
            app.exit(0);
            V::Null
        }
        _ => db::run(&mut c, op, p)?,
    };
    if matches!(op, "listAssets" | "importFiles" | "finishUpload") {
        let scope = app.asset_protocol_scope();
        for asset in value
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_else(|| std::slice::from_ref(&value))
        {
            let path = Path::new(db::string(asset, "filePath")?);
            if path.is_file()
                && matches!(
                    asset["kind"].as_str(),
                    Some("image" | "audio" | "video" | "pdf")
                )
            {
                scope.allow_file(path)?;
            }
        }
    }
    Ok(value)
}

#[tauri::command]
async fn workspace(app: AppHandle, op: String, payload: V) -> Result<V, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Library>();
        dispatch(&app, &state, &op, payload).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let home = Library::new(root(app.handle())?)?;
            app.manage(home);
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("thumb", |ctx, req, responder| {
            let home = ctx.app_handle().state::<Library>().inner().clone();
            let key = req.uri().path().trim_start_matches('/').to_string();
            let size = if req.uri().query() == Some("size=1600") {
                1600
            } else {
                320
            };
            tauri::async_runtime::spawn_blocking(move || {
                let response = tauri::http::Response::builder()
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Content-Security-Policy", "default-src 'none'; sandbox");
                let response = match media::thumbnail(&home, &key, size) {
                    Ok((mime, bytes)) => response.header("Content-Type", mime).body(bytes),
                    Err(_) => response.status(404).body(Vec::new()),
                };
                responder.respond(response.unwrap());
            });
        })
        .invoke_handler(tauri::generate_handler![workspace])
        .run(tauri::generate_context!())
        .expect("无法启动 LocalCanvas");
}
