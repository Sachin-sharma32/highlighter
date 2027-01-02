use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const EVENT_OPEN_APKG_FILE: &str = "desktop://open-apkg-file";

const MAX_APKG_FILE_BYTES: u64 = 500 * 1024 * 1024; // 500 MB
const MAX_MEDIA_CACHE_ITEM_BYTES: u64 = 20 * 1024 * 1024; // 20 MB per media file
const SUPPORTED_APKG_EXTENSIONS: &[&str] = &["apkg", "colpkg"];

#[derive(Default)]
pub struct FlashcardsState {
    pub pending_apkg_paths: Mutex<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalApkgFilePayload {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub size_bytes: u64,
    pub base64: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaCacheFetchEntry {
    pub filename: String,
    pub remote_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedMediaItem {
    pub filename: String,
    pub mime_type: String,
    pub base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardMediaCacheStats {
    pub file_count: usize,
    pub total_bytes: u64,
    pub cache_dir: String,
}

pub fn apkg_extension(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.trim().to_ascii_lowercase();
    if SUPPORTED_APKG_EXTENSIONS.contains(&ext.as_str()) {
        Some(ext)
    } else {
        None
    }
}

pub fn is_supported_apkg_path(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    if name.starts_with('.') || name.starts_with('~') {
        return false;
    }
    apkg_extension(path).is_some()
}

fn normalize_path_key(path: &str) -> String {
    let normalized = path.trim().replace('/', "\\");
    if cfg!(target_os = "windows") {
        normalized.to_ascii_lowercase()
    } else {
        path.trim().to_string()
    }
}

/// Extracts deduplicated `.apkg`/`.colpkg` paths from cold-launch or single-instance CLI args.
pub fn extract_apkg_paths_from_args(args: &[String], cwd: Option<&str>) -> Vec<String> {
    let mut results = Vec::new();
    let mut seen = HashSet::new();

    for raw in args.iter().skip(1) {
        let trimmed = raw.trim().trim_matches('"');
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let candidate = Path::new(trimmed);
        let resolved = if candidate.is_absolute() {
            candidate.to_path_buf()
        } else if let Some(base) = cwd.filter(|c| !c.trim().is_empty()) {
            Path::new(base).join(candidate)
        } else {
            candidate.to_path_buf()
        };

        if !is_supported_apkg_path(&resolved) {
            continue;
        }
        let path_str = resolved.to_string_lossy().to_string();
        if seen.insert(normalize_path_key(&path_str)) {
            results.push(path_str);
        }
    }

    results
}

pub fn queue_open_apkg_paths(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<FlashcardsState>() {
        if let Ok(mut pending) = state.pending_apkg_paths.lock() {
            for p in &paths {
                let key = normalize_path_key(p);
                if !pending
                    .iter()
                    .any(|existing| normalize_path_key(existing) == key)
                {
                    pending.push(p.clone());
                }
            }
        }
    }
    for path in paths {
        let _ = app.emit(EVENT_OPEN_APKG_FILE, path);
    }
}

pub fn read_local_apkg_file_inner(raw_path: &str) -> Result<LocalApkgFilePayload, String> {
    let trimmed = raw_path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err("Anki package path is empty".to_string());
    }
    let path = Path::new(trimmed);
    let extension = apkg_extension(path)
        .ok_or_else(|| "Unsupported file format. Select an Anki .apkg or .colpkg file.".to_string())?;
    let meta = fs::metadata(path)
        .map_err(|err| format!("Could not read Anki package metadata: {err}"))?;
    if !meta.is_file() {
        return Err("Selected path is not a regular file".to_string());
    }
    if meta.len() == 0 {
        return Err("Anki package file is empty".to_string());
    }
    if meta.len() > MAX_APKG_FILE_BYTES {
        return Err(format!(
            "Anki package is too large ({:.1} MB). Maximum supported size is {} MB.",
            meta.len() as f64 / (1024.0 * 1024.0),
            MAX_APKG_FILE_BYTES / (1024 * 1024)
        ));
    }

    let bytes = fs::read(path).map_err(|err| format!("Could not read Anki package: {err}"))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("deck.apkg")
        .to_string();

    Ok(LocalApkgFilePayload {
        path: trimmed.to_string(),
        file_name,
        extension,
        size_bytes: meta.len(),
        base64: BASE64_STANDARD.encode(&bytes),
    })
}

/// Guesses MIME type from a flashcard media filename.
pub fn guess_media_mime(filename: &str) -> &'static str {
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "m4a" | "mp4" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "webm" => "audio/webm",
        _ => "application/octet-stream",
    }
}

/// Deterministic, path-traversal-safe cache filename derived from normalized media filename.
/// Uses a dual-seed 64-bit FNV-1a hash (128-bit hex) plus sanitized alphanumeric extension.
pub fn cache_key_filename(raw_name: &str) -> Option<String> {
    let clean = raw_name.trim();
    if clean.is_empty() {
        return None;
    }
    let lowered = clean.to_ascii_lowercase();
    let bytes = lowered.as_bytes();

    let mut h1: u64 = 0xcbf29ce484222325;
    let mut h2: u64 = 0x84222325cbf29ce4;
    for &b in bytes {
        h1 ^= b as u64;
        h1 = h1.wrapping_mul(0x100000001b3);
        h2 = h2.wrapping_mul(0x100000001b3);
        h2 ^= (b as u64).wrapping_add(0x9e);
    }

    let raw_ext = Path::new(clean)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin");
    let safe_ext: String = raw_ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let ext = if safe_ext.is_empty() {
        "bin".to_string()
    } else {
        safe_ext
    };

    Some(format!("{h1:016x}{h2:016x}.{ext}"))
}

pub fn media_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("Could not resolve desktop data directory: {err}"))?;
    Ok(base.join("flashcard_media"))
}

pub fn read_cached_media_from_dir(
    cache_dir: &Path,
    filenames: &[String],
) -> HashMap<String, CachedMediaItem> {
    let mut found = HashMap::new();
    for raw in filenames.iter().take(100) {
        let Some(key_name) = cache_key_filename(raw) else {
            continue;
        };
        let path = cache_dir.join(&key_name);
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_MEDIA_CACHE_ITEM_BYTES {
            continue;
        }
        if let Ok(bytes) = fs::read(&path) {
            found.insert(
                raw.clone(),
                CachedMediaItem {
                    filename: raw.clone(),
                    mime_type: guess_media_mime(raw).to_string(),
                    base64: BASE64_STANDARD.encode(&bytes),
                },
            );
        }
    }
    found
}

pub fn compute_media_cache_stats(cache_dir: &Path) -> FlashcardMediaCacheStats {
    let mut file_count = 0usize;
    let mut total_bytes = 0u64;
    if let Ok(entries) = fs::read_dir(cache_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("part") {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    file_count += 1;
                    total_bytes += meta.len();
                }
            }
        }
    }
    FlashcardMediaCacheStats {
        file_count,
        total_bytes,
        cache_dir: cache_dir.to_string_lossy().to_string(),
    }
}

pub fn clear_media_cache_dir(cache_dir: &Path) -> Result<u64, String> {
    if !cache_dir.exists() {
        return Ok(0);
    }
    let stats = compute_media_cache_stats(cache_dir);
    fs::remove_dir_all(cache_dir)
        .map_err(|err| format!("Could not clear flashcard media cache: {err}"))?;
    Ok(stats.total_bytes)
}

pub async fn cache_remote_media_entries(
    cache_dir: PathBuf,
    entries: Vec<MediaCacheFetchEntry>,
) -> Result<usize, String> {
    if entries.is_empty() {
        return Ok(0);
    }
    fs::create_dir_all(&cache_dir)
        .map_err(|err| format!("Could not create flashcard media cache folder: {err}"))?;

    let client = reqwest::Client::builder()
        .user_agent("marginalia-desktop")
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|err| format!("Could not build HTTP client: {err}"))?;

    let mut saved = 0usize;
    for entry in entries.into_iter().take(60) {
        let url = entry.remote_url.trim();
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            continue;
        }
        let Some(key_name) = cache_key_filename(&entry.filename) else {
            continue;
        };
        let dest = cache_dir.join(&key_name);
        if dest.is_file() {
            continue;
        }
        let Ok(resp) = client.get(url).send().await else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        if let Some(len) = resp.content_length() {
            if len == 0 || len > MAX_MEDIA_CACHE_ITEM_BYTES {
                continue;
            }
        }
        let Ok(bytes) = resp.bytes().await else {
            continue;
        };
        if bytes.is_empty() || (bytes.len() as u64) > MAX_MEDIA_CACHE_ITEM_BYTES {
            continue;
        }
        let part = cache_dir.join(format!("{key_name}.part"));
        if fs::write(&part, &bytes).is_ok() {
            if fs::rename(&part, &dest).is_ok() {
                saved += 1;
            } else {
                let _ = fs::remove_file(&part);
            }
        }
    }

    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_only_valid_anki_package_paths() {
        assert!(is_supported_apkg_path(Path::new("C:\\Decks\\German_A1.apkg")));
        assert!(is_supported_apkg_path(Path::new("C:\\Decks\\collection.COLPKG")));
        assert!(!is_supported_apkg_path(Path::new("C:\\Decks\\.hidden.apkg")));
        assert!(!is_supported_apkg_path(Path::new("C:\\Decks\\~$temp.apkg")));
        assert!(!is_supported_apkg_path(Path::new("C:\\Decks\\book.epub")));
    }

    #[test]
    fn extracts_deduplicated_apkg_paths_from_cli_args() {
        let args = vec![
            "marginalia-desktop.exe".to_string(),
            "--flag".to_string(),
            "\"C:\\Decks\\JLPT_N5.apkg\"".to_string(),
            "C:\\Decks\\jlpt_n5.apkg".to_string(),
            "subdir\\backup.colpkg".to_string(),
            "C:\\Books\\novel.epub".to_string(),
        ];
        let found = extract_apkg_paths_from_args(&args, Some("C:\\Users\\Reader"));
        assert_eq!(found.len(), 2);
        assert_eq!(found[0], "C:\\Decks\\JLPT_N5.apkg");
        assert!(found[1].ends_with("subdir\\backup.colpkg"));
    }

    #[test]
    fn generates_safe_deterministic_cache_keys_without_traversal() {
        let k1 = cache_key_filename("../../etc/passwd.png").expect("key");
        let k2 = cache_key_filename("../../etc/passwd.PNG").expect("key");
        assert_eq!(k1, k2);
        assert!(k1.ends_with(".png"));
        assert!(!k1.contains('/'));
        assert!(!k1.contains('\\'));
        assert!(!k1.contains(".."));

        let unicode = cache_key_filename("Straße_Übung.mp3").expect("unicode key");
        assert!(unicode.ends_with(".mp3"));
        assert!(unicode.is_ascii());
    }

    #[test]
    fn reads_stats_and_clears_local_media_cache_directory() {
        let dir = std::env::temp_dir().join("marginalia_media_cache_unit_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create dir");

        let key = cache_key_filename("hello.mp3").unwrap();
        fs::write(dir.join(&key), b"ID3fake-mp3-data").expect("write media");

        let hits = read_cached_media_from_dir(&dir, &["hello.mp3".to_string(), "missing.png".to_string()]);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits["hello.mp3"].mime_type, "audio/mpeg");

        let stats = compute_media_cache_stats(&dir);
        assert_eq!(stats.file_count, 1);
        assert_eq!(stats.total_bytes, 16);

        let freed = clear_media_cache_dir(&dir).expect("clear ok");
        assert_eq!(freed, 16);
        assert!(!dir.exists());
    }
}
