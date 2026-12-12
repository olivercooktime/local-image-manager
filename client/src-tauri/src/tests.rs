use super::*;
#[test]
fn round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let home = Library::new(dir.path().into()).unwrap();
    let mut c = db::connect(&home).unwrap();
    let canvas = db::run(&mut c, "listCanvases", V::Null).unwrap()[0]["id"].clone();
    assert!(db::run(&mut c, "deleteCanvas", json!({"id":canvas})).is_err());
    let file = dir.path().join("样例.png");
    image::RgbaImage::new(301, 80).save(&file).unwrap();
    let a = assets::import(&c, &home, &file, "照片.png", "upload").unwrap();
    let b = assets::import(&c, &home, &file, "重复.png", "upload").unwrap();
    assert_eq!(a["id"], b["id"]);
    assert_eq!(a["originalWidth"], 301);
    assert_eq!(
        media::thumbnail(&home, a["id"].as_str().unwrap(), 320)
            .unwrap()
            .0,
        "image/webp"
    );
    let first = json!({"id":"a","assetId":a["id"],"x":0,"y":0,"width":300,"height":80,"frame":"项目","links":["b"]});
    let second =
        json!({"id":"b","markdown":"# 标题","x":20,"y":40,"width":150,"height":80,"frame":"项目"});
    db::run(
        &mut c,
        "saveItems",
        json!({"canvasId":canvas,"items":[first,second]}),
    )
    .unwrap();
    let exported = db::run(&mut c, "exportCanvas", json!({"id":canvas})).unwrap();
    let result = db::run(&mut c, "importCanvas", exported).unwrap();
    assert_eq!(result["missing"], 0);
    let items = db::run(&mut c, "listItems", json!({"id":result["canvas"]["id"]})).unwrap();
    assert_eq!(items.as_array().unwrap().len(), 2);
    assert_eq!(items[0]["links"][0], items[1]["id"]);
    assert_eq!(items[1]["markdown"], "# 标题");
    assert_eq!(items[0]["frame"], "项目");
    let old = assets::path(&c, &home, a["id"].as_str().unwrap()).unwrap();
    drop(c);
    let next = dir.path().join("relocated");
    fs::create_dir(&next).unwrap();
    for sub in ["library", "data"] {
        fs::rename(dir.path().join(sub), next.join(sub)).unwrap();
    }
    let moved = Library::new(next).unwrap();
    let resolved = assets::path(
        &db::connect(&moved).unwrap(),
        &moved,
        a["id"].as_str().unwrap(),
    )
    .unwrap();
    assert!(resolved.is_file() && resolved != old);
}

#[test]
fn legacy_schema_is_upgraded_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    fs::create_dir(&data).unwrap();
    let c = rusqlite::Connection::open(data.join("library.db")).unwrap();
    c.execute_batch(include_str!("schema.sql")).unwrap();
    c.execute(
        "INSERT INTO canvases(id,name,created_at) VALUES('old','既有画布',1)",
        [],
    )
    .unwrap();
    c.execute("INSERT INTO assets VALUES('asset','demo','uploads/demo','image/png',1,1,1,'upload','test','[]','',1,1,5)",[]).unwrap();
    c.execute(
        "INSERT INTO items VALUES('i','old','asset',1,2,3,4,5,NULL)",
        [],
    )
    .unwrap();
    drop(c);
    let home = Library::new(dir.path().into()).unwrap();
    let mut c = db::connect(&home).unwrap();
    let items = db::run(&mut c, "listItems", json!({"id":"old"})).unwrap();
    assert_eq!(items[0]["addedAt"], 5);
    assert_eq!(items[0]["width"], 3.0);
}
