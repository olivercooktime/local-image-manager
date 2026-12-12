use crate::{
    db::{self, id, millis, now, string},
    media, Library,
};
use anyhow::{anyhow, bail, ensure, Result};
use rusqlite::{params, Connection, Row};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Component, Path, PathBuf},
};

pub fn relative(root: &Path, raw: &str) -> Option<String> {
    let path = Path::new(raw);
    if let Ok(rel) = path.strip_prefix(root) {
        return Some(rel.to_string_lossy().replace('\\', "/"));
    }
    // 在另一台电脑上首次使用旧版素材库时，仅接受库内实际存在的副本。
    let normalized = raw.replace('\\', "/");
    for folder in ["library/", "uploads/"] {
        if let Some(pos) = normalized.rfind(&format!("/{folder}")) {
            let rel = &normalized[pos + 1..];
            if root.join(rel).is_file() {
                return Some(rel.to_string());
            }
        }
    }
    None
}
fn resolve(root: &Path, raw: String, rel: Option<String>) -> PathBuf {
    if let Some(rel) = rel {
        let path = Path::new(&rel);
        if path.components().all(|c| matches!(c, Component::Normal(_))) {
            return root.join(path);
        }
    }
    PathBuf::from(raw)
}
pub fn path(c: &Connection, home: &Library, key: &str) -> Result<PathBuf> {
    Ok(c.query_row(
        "SELECT file_path,relative_path FROM assets WHERE id=?",
        [key],
        |r| Ok(resolve(&home.root, r.get(0)?, r.get(1)?)),
    )?)
}
fn asset(root: &Path, r: &Row) -> rusqlite::Result<V> {
    let file = resolve(root, r.get("file_path")?, r.get("relative_path")?);
    let mime = r.get::<_, String>("mime_type")?;
    let tags: Vec<String> = serde_json::from_str(&r.get::<_, String>("tags")?).unwrap_or_default();
    Ok(
        json!({"id":r.get::<_,String>("id")?,"fileName":r.get::<_,String>("file_name")?,
        "filePath":file,"mimeType":mime,"kind":media::kind(&mime),"fileSize":r.get::<_,i64>("file_size")?,
        "originalWidth":r.get::<_,u32>("original_width")?,"originalHeight":r.get::<_,u32>("original_height")?,
        "source":r.get::<_,String>("source")?,"title":r.get::<_,String>("title")?,"remark":r.get::<_,String>("remark")?,
        "duration":r.get::<_,Option<f64>>("duration")?,"createdAt":r.get::<_,i64>("created_at")?,
        "modifiedAt":r.get::<_,i64>("modified_at")?,"importedAt":r.get::<_,i64>("imported_at")?,"tags":tags}),
    )
}
pub fn get(c: &Connection, home: &Library, key: &str) -> Result<V> {
    Ok(c.query_row("SELECT * FROM assets WHERE id=?", [key], |r| {
        asset(&home.root, r)
    })?)
}
pub fn safe_name(raw: &str) -> String {
    let name = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .replace(['<', '>', ':', '"', '|', '?', '*', '\0'], "_");
    let name = name.trim_end_matches(['.', ' ']);
    let base = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if name.is_empty() {
        "file".into()
    } else if ["CON", "PRN", "AUX", "NUL"].contains(&base.as_str())
        || ((base.starts_with("COM") || base.starts_with("LPT")) && base.len() == 4)
    {
        format!("_{name}")
    } else {
        name.to_string()
    }
}
fn digest(path: &Path) -> Result<String> {
    let mut hash = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}
fn existing(c: &Connection, home: &Library, size: u64, hash: &str) -> Result<Option<V>> {
    let mut stmt = c.prepare("SELECT * FROM assets WHERE file_size=?")?;
    let mut rows = stmt.query([size])?;
    while let Some(row) = rows.next()? {
        let a = asset(&home.root, row)?;
        let file = Path::new(string(&a, "filePath")?);
        let Ok(m) = file.metadata() else { continue };
        if m.len() != size {
            continue;
        }
        let mtime = m.modified().ok().map(millis);
        let cached = row.get::<_, Option<String>>("digest")?;
        if let Some(old) = cached.filter(|_| {
            mtime.is_some() && row.get::<_, Option<i64>>("digest_mtime").ok() == Some(mtime)
        }) {
            if old == hash {
                return Ok(Some(a));
            }
        } else if let Ok(old) = digest(file) {
            c.execute(
                "UPDATE assets SET digest=?,digest_mtime=? WHERE id=?",
                params![old, mtime, string(&a, "id")?],
            )?;
            if old == hash {
                return Ok(Some(a));
            }
        }
    }
    Ok(None)
}

pub fn import(c: &Connection, home: &Library, file: &Path, raw: &str, source: &str) -> Result<V> {
    let _guard = home
        .import_lock
        .lock()
        .map_err(|_| anyhow!("导入队列不可用"))?;
    ensure!(file.is_file(), "请选择文件");
    let name = safe_name(raw);
    let meta = file.metadata()?;
    let hash = digest(file)?;
    if let Some(a) = existing(c, home, meta.len(), &hash)? {
        return Ok(a);
    }
    let key = id();
    let mime = mime_guess::from_path(&name)
        .first_or_octet_stream()
        .essence_str()
        .to_owned();
    let kind = media::kind(&mime);
    let rel = format!("library/{kind}/{key}/{name}");
    let dest = home.root.join(&rel);
    fs::create_dir_all(dest.parent().unwrap())?;
    let mut copy = tempfile::NamedTempFile::new_in(dest.parent().unwrap())?;
    io::copy(&mut fs::File::open(file)?, &mut copy)?;
    copy.as_file().sync_all()?;
    ensure!(
        copy.as_file().metadata()?.len() == meta.len(),
        "导入期间源文件发生变化"
    );
    let stored = copy.persist_noclobber(&dest)?;
    let mtime = stored.metadata()?.modified().ok().map(millis);
    drop(stored);
    let (w, h, duration) = media::inspect(&dest, kind);
    let title = Path::new(&name)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    let time = now();
    let result=c.execute("INSERT INTO assets(id,file_name,file_path,relative_path,mime_type,file_size,original_width,original_height,source,title,created_at,modified_at,imported_at,duration,digest,digest_mtime)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",params![key,name,dest.to_string_lossy(),rel,mime,meta.len(),w,h,source,title,
        meta.created().map(millis).unwrap_or(time),meta.modified().map(millis).unwrap_or(time),time,duration,hash,mtime]);
    if let Err(e) = result {
        let _ = fs::remove_file(dest);
        return Err(e.into());
    }
    get(c, home, &key)
}

pub fn run(c: &Connection, home: &Library, op: &str, p: V) -> Result<V> {
    match op {
        "listAssets" => {
            let mut stmt = c.prepare("SELECT * FROM assets ORDER BY imported_at")?;
            let rows = stmt
                .query_map([], |r| asset(&home.root, r))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(V::Array(rows))
        }
        "importFiles" => {
            let mut output = vec![];
            for v in db::list(&p, "paths")? {
                let file = Path::new(v.as_str().ok_or_else(|| anyhow!("无效路径"))?);
                if file.is_dir() {
                    continue;
                }
                let name = file.file_name().unwrap_or_default().to_string_lossy();
                output.push(import(c, home, file, &name, "upload")?);
            }
            Ok(V::Array(output))
        }
        "updateAsset" => {
            let key = string(&p, "id")?;
            let patch = &p["patch"];
            let tags = patch["tags"].as_array().map(|_| patch["tags"].to_string());
            c.execute("UPDATE assets SET title=COALESCE(?,title),remark=COALESCE(?,remark),tags=COALESCE(?,tags) WHERE id=?",
               params![patch["title"].as_str(),patch["remark"].as_str(),tags,key])?;
            get(c, home, key)
        }
        "deleteAsset" => {
            let key = string(&p, "id")?;
            let file = path(c, home, key)?;
            if p["deleteFile"] == true && file.exists() {
                fs::remove_file(file)?;
            }
            c.execute("DELETE FROM assets WHERE id=?", [key])?;
            if uuid::Uuid::parse_str(key).is_ok() {
                for size in [320, 1600] {
                    let _ =
                        fs::remove_file(home.root.join(format!("data/thumbs/{key}_{size}.webp")));
                }
            }
            Ok(V::Null)
        }
        _ => bail!("无效资源操作"),
    }
}
