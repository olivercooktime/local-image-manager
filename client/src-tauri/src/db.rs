use crate::{assets, Library};
use anyhow::{anyhow, bail, ensure, Result};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Value as V};
use std::collections::HashMap;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub fn id() -> String {
    Uuid::new_v4().to_string()
}
pub fn now() -> i64 {
    millis(SystemTime::now())
}
pub fn millis(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
pub fn string<'a>(v: &'a V, key: &str) -> Result<&'a str> {
    v[key].as_str().ok_or_else(|| anyhow!("缺少参数 {key}"))
}
pub fn list<'a>(v: &'a V, key: &str) -> Result<&'a Vec<V>> {
    v[key].as_array().ok_or_else(|| anyhow!("缺少列表 {key}"))
}
pub fn connect(home: &Library) -> Result<Connection> {
    let conn = Connection::open(home.root.join("data/library.db"))?;
    conn.busy_timeout(Duration::from_secs(10))?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    Ok(conn)
}

pub fn init(home: &Library) -> Result<()> {
    std::fs::create_dir_all(home.root.join("data"))?;
    let mut c = connect(home)?;
    c.pragma_update(None, "journal_mode", "WAL")?;
    let tx = c.transaction()?;
    tx.execute_batch(include_str!("schema.sql"))?;
    for (table, key, ty) in [
        ("items", "collapsed", "INTEGER NOT NULL DEFAULT 0"),
        ("items", "added_at", "INTEGER"),
        ("items", "decoration", "TEXT"),
        ("notes", "decoration", "TEXT"),
        ("assets", "duration", "REAL"),
        ("assets", "relative_path", "TEXT"),
        ("assets", "digest", "TEXT"),
        ("assets", "digest_mtime", "INTEGER"),
    ] {
        if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name=?2)",
            [table, key],
            |r| r.get::<_, bool>(0),
        )? {
            tx.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {key} {ty}"))?;
        }
    }
    tx.execute("UPDATE items SET added_at=(SELECT imported_at FROM assets WHERE assets.id=items.asset_id) WHERE added_at IS NULL",[])?;
    tx.execute("INSERT INTO canvases(id,name,created_at) SELECT ?1,'画布 1',?2 WHERE NOT EXISTS(SELECT 1 FROM canvases)",params![id(),now()])?;
    // 旧库保留原始路径，同时记录可随库移动的相对路径。
    {
        let mut stmt = tx.prepare("SELECT id,file_path FROM assets WHERE relative_path IS NULL")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (key, path) = row?;
            if let Some(rel) = assets::relative(&home.root, &path) {
                tx.execute(
                    "UPDATE assets SET relative_path=? WHERE id=?",
                    params![rel, key],
                )?;
            }
        }
    }
    tx.commit()?;
    Ok(())
}

fn canvas(r: &Row) -> rusqlite::Result<V> {
    Ok(
        json!({"id":r.get::<_,String>("id")?,"name":r.get::<_,String>("name")?,
        "viewport":{"x":r.get::<_,f64>("view_x")?,"y":r.get::<_,f64>("view_y")?,"scale":r.get::<_,f64>("view_scale")?}}),
    )
}
fn item(r: &Row) -> rusqlite::Result<V> {
    let mut v = json!({"id":r.get::<_,String>("id")?,"assetId":r.get::<_,String>("asset_id")?,
        "x":r.get::<_,f64>("x")?,"y":r.get::<_,f64>("y")?,"width":r.get::<_,f64>("width")?,"height":r.get::<_,f64>("height")?,
        "addedAt":r.get::<_,i64>("added_at")?,"zIndex":r.get::<_,i64>("z_index")?,
        "groupId":r.get::<_,Option<String>>("group_id")?,"collapsed":r.get::<_,bool>("collapsed")?});
    if let Some(text) = r.get::<_, Option<String>>("markdown")? {
        v["markdown"] = json!(text);
    }
    if let Some(s) = r.get::<_, Option<String>>("decoration")? {
        if let Ok(d) = serde_json::from_str::<V>(&s) {
            if d["links"].is_array() {
                v["links"] = d["links"].clone();
            }
            if d["frame"].is_string() {
                v["frame"] = d["frame"].clone();
            }
        }
    }
    Ok(v)
}
fn items(c: &Connection, key: &str) -> Result<Vec<V>> {
    let mut q=c.prepare("SELECT id,asset_id,NULL AS markdown,x,y,width,height,z_index,group_id,collapsed,added_at,decoration FROM items WHERE canvas_id=?1
        UNION ALL SELECT id,'',markdown,x,y,width,height,z_index,group_id,collapsed,added_at,decoration FROM notes WHERE canvas_id=?1 ORDER BY z_index")?;
    let values = q.query_map([key], item)?.collect::<rusqlite::Result<_>>()?;
    Ok(values)
}
fn put(c: &Connection, key: &str, it: &V) -> Result<()> {
    let (table, column, value) = if let Some(text) = it["markdown"].as_str() {
        ("notes", "markdown", text)
    } else {
        ("items", "asset_id", string(it, "assetId")?)
    };
    let num = |k: &str| it[k].as_f64().ok_or_else(|| anyhow!("无效的位置或尺寸"));
    let width = num("width")?;
    let height = num("height")?;
    ensure!(width > 0.0 && height > 0.0, "无效尺寸");
    let decoration = json!({"frame":it["frame"],"links":it["links"]}).to_string();
    let sql=format!("INSERT INTO {table}(id,canvas_id,{column},x,y,width,height,z_index,group_id,collapsed,added_at,decoration)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET {column}=excluded.{column},
        x=excluded.x,y=excluded.y,width=excluded.width,height=excluded.height,z_index=excluded.z_index,
        group_id=excluded.group_id,collapsed=excluded.collapsed,decoration=excluded.decoration
        WHERE canvas_id=excluded.canvas_id");
    let n = c.execute(
        &sql,
        params![
            string(it, "id")?,
            key,
            value,
            num("x")?,
            num("y")?,
            width,
            height,
            it["zIndex"].as_i64().unwrap_or(0),
            it["groupId"].as_str(),
            it["collapsed"].as_bool().unwrap_or(false),
            it["addedAt"].as_i64().unwrap_or_else(now),
            decoration
        ],
    )?;
    ensure!(n == 1, "画布元素归属冲突");
    Ok(())
}
fn viewport(c: &Connection, key: &str, v: &V) -> Result<()> {
    c.execute(
        "UPDATE canvases SET view_x=?,view_y=?,view_scale=? WHERE id=?",
        params![
            v["x"].as_f64().unwrap_or(0.),
            v["y"].as_f64().unwrap_or(0.),
            v["scale"].as_f64().unwrap_or(1.).clamp(0.02, 8.),
            key
        ],
    )?;
    Ok(())
}
fn create(c: &mut Connection, p: &V, import: bool) -> Result<V> {
    let key = id();
    let tx = c.transaction()?;
    let name = p["name"].as_str().unwrap_or("").trim();
    tx.execute(
        "INSERT INTO canvases(id,name,created_at) VALUES(?,?,?)",
        params![
            key,
            if name.is_empty() {
                "未命名画布"
            } else {
                name
            },
            now()
        ],
    )?;
    let mut missing = 0;
    if import {
        viewport(&tx, &key, &p["viewport"])?;
        let rows = list(p, "items")?;
        let map: HashMap<_, _> = rows
            .iter()
            .filter_map(|it| Some((it["id"].as_str()?, id())))
            .collect();
        for old in rows {
            let mut it = old.clone();
            it["id"] = json!(old["id"]
                .as_str()
                .and_then(|k| map.get(k))
                .cloned()
                .unwrap_or_else(id));
            if let Some(links) = old["links"].as_array() {
                it["links"] = json!(links
                    .iter()
                    .filter_map(|i| map.get(i.as_str()?))
                    .collect::<Vec<_>>());
            }
            if !it["markdown"].is_string() {
                let asset=tx.query_row("SELECT id FROM assets WHERE id=? OR file_path=? OR relative_path=? LIMIT 1",
                    params![it["assetId"].as_str(),it["filePath"].as_str(),it["relativePath"].as_str()],|r|r.get::<_,String>(0)).optional()?;
                if let Some(a) = asset {
                    it["assetId"] = json!(a);
                } else {
                    missing += 1;
                    continue;
                }
            }
            put(&tx, &key, &it)?;
        }
    }
    let value = tx.query_row("SELECT * FROM canvases WHERE id=?", [key], canvas)?;
    tx.commit()?;
    Ok(if import {
        json!({"canvas":value,"missing":missing})
    } else {
        value
    })
}

pub fn run(c: &mut Connection, op: &str, p: V) -> Result<V> {
    let key = || string(&p, "id");
    match op {
        "listCanvases" => {
            let mut stmt = c.prepare("SELECT * FROM canvases ORDER BY created_at")?;
            let rows = stmt
                .query_map([], canvas)?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            return Ok(V::Array(rows));
        }
        "createCanvas" => return create(c, &p, false),
        "importCanvas" => return create(c, &p, true),
        "renameCanvas" => {
            let name = string(&p, "name")?.trim();
            ensure!(!name.is_empty(), "请输入画布名称");
            c.execute("UPDATE canvases SET name=? WHERE id=?", [name, key()?])?;
        }
        "deleteCanvas" => {
            ensure!(
                c.execute(
                    "DELETE FROM canvases WHERE id=? AND (SELECT count(*) FROM canvases)>1",
                    [key()?]
                )? > 0,
                "至少保留一个画布"
            );
        }
        "saveViewport" => viewport(c, key()?, &p["viewport"])?,
        "listItems" => return Ok(V::Array(items(c, key()?)?)),
        "exportCanvas" => {
            let mut value = c.query_row("SELECT * FROM canvases WHERE id=?", [key()?], canvas)?;
            let mut list = items(c, key()?)?;
            for it in &mut list {
                if it["markdown"].is_string() {
                    continue;
                }
                let (path, rel) = c.query_row(
                    "SELECT file_path,relative_path FROM assets WHERE id=?",
                    [string(it, "assetId")?],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
                )?;
                it["filePath"] = json!(path);
                it["relativePath"] = json!(rel);
            }
            value["version"] = json!(3);
            value["items"] = V::Array(list);
            return Ok(value);
        }
        "locations" => {
            let mut stmt = c.prepare("SELECT id,asset_id,canvas_id FROM items")?;
            let rows=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,String>(0)?,"assetId":r.get::<_,String>(1)?,"canvasId":r.get::<_,String>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            return Ok(V::Array(rows));
        }
        "saveItems" => {
            let tx = c.transaction()?;
            for it in list(&p, "items")? {
                put(&tx, string(&p, "canvasId")?, it)?;
            }
            tx.commit()?;
        }
        "deleteItems" => {
            let tx = c.transaction()?;
            for i in list(&p, "ids")? {
                let id = i.as_str().ok_or_else(|| anyhow!("缺少元素 ID"))?;
                tx.execute("DELETE FROM items WHERE id=?", [id])?;
                tx.execute("DELETE FROM notes WHERE id=?", [id])?;
            }
            tx.commit()?;
        }
        _ => bail!("未知操作 {op}"),
    }
    Ok(V::Null)
}
