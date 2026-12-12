use crate::{assets, db, Library};
use anyhow::{bail, Result};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use std::{fs, io::Cursor, path::Path, process::Command};

pub fn kind(mime: &str) -> &'static str {
    if mime.starts_with("image/") {
        "image"
    } else if mime.starts_with("audio/") {
        "audio"
    } else if mime.starts_with("video/") {
        "video"
    } else if mime == "application/pdf" {
        "pdf"
    } else if ["zip", "rar", "7z", "tar", "gzip"]
        .iter()
        .any(|k| mime.contains(k))
    {
        "archive"
    } else {
        "file"
    }
}

fn tool(name: &str) -> Command {
    #[cfg(target_os = "macos")]
    let mut cmd = ["/opt/homebrew/bin", "/usr/local/bin"]
        .iter()
        .map(|dir| Path::new(dir).join(name))
        .find(|p| p.is_file())
        .map(Command::new)
        .unwrap_or_else(|| Command::new(name));
    #[cfg(not(target_os = "macos"))]
    let mut cmd = Command::new(name);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args(["-v", "error", "-protocol_whitelist", "file,pipe"]);
    cmd
}
pub fn decode(path: &Path) -> Result<DynamicImage> {
    let mut decoder = ImageReader::open(path)?
        .with_guessed_format()?
        .into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut img = DynamicImage::from_decoder(decoder)?;
    img.apply_orientation(orientation);
    Ok(img)
}
pub fn inspect(path: &Path, category: &str) -> (u32, u32, Option<f64>) {
    if category == "image" {
        if let Ok(im) = decode(path) {
            return (im.width(), im.height(), None);
        }
    }
    if matches!(category, "video" | "audio" | "image") {
        if let Ok(out) = tool("ffprobe")
            .args([
                "-show_entries",
                "format=duration:stream=codec_type,width,height",
                "-of",
                "json",
            ])
            .arg(path)
            .output()
        {
            if let Ok(info) = serde_json::from_slice::<serde_json::Value>(&out.stdout) {
                let duration = info["format"]["duration"]
                    .as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .filter(|v| v.is_finite());
                if category != "audio" {
                    if let Some(s) = info["streams"]
                        .as_array()
                        .and_then(|streams| streams.iter().find(|s| s["codec_type"] == "video"))
                    {
                        if let (Some(w), Some(h)) = (s["width"].as_u64(), s["height"].as_u64()) {
                            if w > 0 && h > 0 {
                                return (w as u32, h as u32, duration);
                            }
                        }
                    }
                }
                return (360, 180, duration);
            }
        }
    }
    (360, 180, None)
}

pub fn thumbnail(home: &Library, key: &str, size: u32) -> Result<(&'static str, Vec<u8>)> {
    uuid::Uuid::parse_str(key)?;
    let cache = home.root.join("data/thumbs");
    let dest = cache.join(format!("{key}_{size}.webp"));
    if let Ok(bytes) = fs::read(&dest) {
        return Ok(("image/webp", bytes));
    }
    let a = assets::get(&db::connect(home)?, home, key)?;
    let file = Path::new(db::string(&a, "filePath")?);
    let category = db::string(&a, "kind")?;
    if matches!(category, "image" | "video") {
        if !file.is_file() {
            bail!("文件不存在")
        }
        let image = if category == "image" {
            decode(file).ok()
        } else {
            None
        };
        let image = image.or_else(|| {
            let out = tool("ffmpeg")
                .args(["-i"])
                .arg(file)
                .args([
                    "-frames:v",
                    "1",
                    "-vf",
                    &format!("scale={size}:-2"),
                    "-f",
                    "image2pipe",
                    "-vcodec",
                    "png",
                    "-",
                ])
                .output()
                .ok()?;
            image::load_from_memory(&out.stdout).ok()
        });
        if let Some(img) = image {
            let mut buf = Cursor::new(Vec::new());
            img.thumbnail(size, size)
                .write_to(&mut buf, ImageFormat::WebP)?;
            let bytes = buf.into_inner();
            fs::create_dir_all(&cache)?;
            let mut tmp = tempfile::NamedTempFile::new_in(cache)?;
            std::io::Write::write_all(&mut tmp, &bytes)?;
            let _ = tmp.persist_noclobber(dest);
            return Ok(("image/webp", bytes));
        }
        if category == "image" && file.metadata()?.len() < 32 * 1024 * 1024 {
            let mime = match db::string(&a, "mimeType")? {
                "image/svg+xml" => Some("image/svg+xml"),
                "image/avif" => Some("image/avif"),
                _ => None,
            };
            if let Some(m) = mime {
                return Ok((m, fs::read(file)?));
            }
        }
    }
    let color = match category {
        "pdf" => "#ba4337",
        "audio" => "#087d74",
        "archive" => "#915f16",
        _ => "#6251dc",
    };
    let clean = |s: &str, n| {
        s.chars()
            .take(n)
            .filter(|c| !c.is_control())
            .collect::<String>()
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let name = clean(db::string(&a, "fileName")?, 19);
    let ext = clean(
        &file
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_uppercase(),
        10,
    );
    let size = a["fileSize"].as_u64().unwrap_or_default().div_ceil(1024);
    let duration = a["duration"]
        .as_f64()
        .map(|n| format!(" · {n:.1} s"))
        .unwrap_or_default();
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="720" height="360"><rect width="720" height="360" rx="22" fill="white"/><g font-family="sans-serif" font-size="32"><text x="44" y="86" fill="{color}" font-weight="bold">{ext}</text><text x="44" y="186">{name}</text><text x="44" y="282" fill="slategray">{size} KB{duration}</text></g></svg>"#
    );
    Ok(("image/svg+xml", svg.into_bytes()))
}
