use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

pub const EVENT_OPEN_BOOK_FILE: &str = "desktop://open-book-file";
pub const EVENT_WATCHED_BOOKS_FOUND: &str = "desktop://watched-books-found";

const WATCH_CONFIG_FILE: &str = "books_watch.json";
const MAX_BOOK_FILE_BYTES: u64 = 50 * 1024 * 1024;
const WATCH_POLL_INTERVAL: Duration = Duration::from_secs(5);
const SUPPORTED_EXTENSIONS: &[&str] = &["epub", "txt", "md", "markdown"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookWatchConfig {
    pub folder_path: Option<String>,
    pub auto_watch: bool,
    #[serde(default)]
    pub imported_keys: HashMap<String, String>,
}

impl Default for BookWatchConfig {
    fn default() -> Self {
        Self {
            folder_path: None,
            auto_watch: true,
            imported_keys: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookWatchStatus {
    pub folder_path: Option<String>,
    pub auto_watch: bool,
    pub imported_count: usize,
    pub last_scan_at: Option<u64>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchedBookCandidate {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub size_bytes: u64,
    pub fingerprint: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalBookFilePayload {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub size_bytes: u64,
    pub base64: String,
}

pub struct BooksState {
    pub pending_open_paths: Mutex<Vec<String>>,
    pub watch_config: Mutex<BookWatchConfig>,
    pub emitted_fingerprints: Mutex<HashSet<String>>,
    pub last_scan_at: Mutex<Option<u64>>,
    pub last_error: Mutex<Option<String>>,
}

impl Default for BooksState {
    fn default() -> Self {
        Self {
            pending_open_paths: Mutex::new(Vec::new()),
            watch_config: Mutex::new(BookWatchConfig::default()),
            emitted_fingerprints: Mutex::new(HashSet::new()),
            last_scan_at: Mutex::new(None),
            last_error: Mutex::new(None),
        }
    }
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn book_extension(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.trim().to_ascii_lowercase();
    if SUPPORTED_EXTENSIONS.contains(&ext.as_str()) {
        Some(ext)
    } else {
        None
    }
}

pub fn is_supported_book_path(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    if name.starts_with('.') || name.starts_with('~') {
        return false;
    }
    book_extension(path).is_some()
}

pub fn normalize_watch_key(path: &str) -> String {
    let normalized = path.trim().replace('/', "\\");
    if cfg!(target_os = "windows") {
        normalized.to_ascii_lowercase()
    } else {
        path.trim().to_string()
    }
}

pub fn make_file_fingerprint(size_bytes: u64, modified: Option<SystemTime>) -> String {
    let mtime_ms = modified
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    format!("{size_bytes}:{mtime_ms}")
}

/// Extracts supported book file paths from process / single-instance CLI arguments.
/// Skips argv[0] (the executable) and flags starting with `-`.
pub fn extract_book_paths_from_args(args: &[String], cwd: Option<&str>) -> Vec<String> {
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

        if !is_supported_book_path(&resolved) {
            continue;
        }
        let path_str = resolved.to_string_lossy().to_string();
        let key = normalize_watch_key(&path_str);
        if seen.insert(key) {
            results.push(path_str);
        }
    }

    results
}

pub fn read_local_book_file(raw_path: &str) -> Result<LocalBookFilePayload, String> {
    let trimmed = raw_path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err("Book file path is empty".to_string());
    }
    let path = Path::new(trimmed);
    let extension = book_extension(path)
        .ok_or_else(|| "Unsupported book format. Use .epub, .txt, or .md files.".to_string())?;
    let meta = fs::metadata(path)
        .map_err(|err| format!("Could not read book file metadata: {err}"))?;
    if !meta.is_file() {
        return Err("Selected path is not a regular file".to_string());
    }
    if meta.len() == 0 {
        return Err("Book file is empty".to_string());
    }
    if meta.len() > MAX_BOOK_FILE_BYTES {
        return Err(format!(
            "Book file is too large ({:.1} MB). Maximum supported size is {} MB.",
            meta.len() as f64 / (1024.0 * 1024.0),
            MAX_BOOK_FILE_BYTES / (1024 * 1024)
        ));
    }

    let bytes = fs::read(path).map_err(|err| format!("Could not read book file: {err}"))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("book")
        .to_string();

    Ok(LocalBookFilePayload {
        path: trimmed.to_string(),
        file_name,
        extension,
        size_bytes: meta.len(),
        base64: BASE64_STANDARD.encode(&bytes),
    })
}

pub fn scan_folder_for_new_books(
    folder_path: &Path,
    imported_keys: &HashMap<String, String>,
) -> Result<Vec<WatchedBookCandidate>, String> {
    if !folder_path.exists() {
        return Err("Watched folder no longer exists".to_string());
    }
    if !folder_path.is_dir() {
        return Err("Watched path is not a folder".to_string());
    }

    let entries = fs::read_dir(folder_path)
        .map_err(|err| format!("Could not read watched folder: {err}"))?;

    let mut candidates = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !is_supported_book_path(&path) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_BOOK_FILE_BYTES {
            continue;
        }
        let Some(extension) = book_extension(&path) else {
            continue;
        };
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };

        let path_str = path.to_string_lossy().to_string();
        let fingerprint = make_file_fingerprint(meta.len(), meta.modified().ok());
        let key = normalize_watch_key(&path_str);

        if imported_keys.get(&key).map(String::as_str) == Some(fingerprint.as_str()) {
            continue;
        }

        candidates.push(WatchedBookCandidate {
            path: path_str,
            file_name: file_name.to_string(),
            extension,
            size_bytes: meta.len(),
            fingerprint,
        });
    }

    candidates.sort_by(|a, b| {
        a.file_name
            .to_ascii_lowercase()
            .cmp(&b.file_name.to_ascii_lowercase())
    });
    Ok(candidates)
}

fn watch_config_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(WATCH_CONFIG_FILE))
}

pub fn load_watch_config(app: &AppHandle) -> BookWatchConfig {
    let Some(path) = watch_config_path(app) else {
        return BookWatchConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return BookWatchConfig::default();
    };
    serde_json::from_str::<BookWatchConfig>(&raw).unwrap_or_default()
}

pub fn save_watch_config(app: &AppHandle, config: &BookWatchConfig) -> Result<(), String> {
    let path = watch_config_path(app)
        .ok_or_else(|| "Could not resolve desktop config directory".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create config directory: {err}"))?;
    }
    let json = serde_json::to_string_pretty(config)
        .map_err(|err| format!("Failed to serialize watch config: {err}"))?;
    fs::write(path, json).map_err(|err| format!("Failed to save watch config: {err}"))?;
    Ok(())
}

pub fn status_from_state(state: &BooksState) -> BookWatchStatus {
    let cfg = state
        .watch_config
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let last_scan_at = state.last_scan_at.lock().ok().and_then(|g| *g);
    let last_error = state.last_error.lock().ok().and_then(|g| g.clone());
    BookWatchStatus {
        folder_path: cfg.folder_path,
        auto_watch: cfg.auto_watch,
        imported_count: cfg.imported_keys.len(),
        last_scan_at,
        last_error,
    }
}

pub fn queue_open_book_paths(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<BooksState>() {
        if let Ok(mut pending) = state.pending_open_paths.lock() {
            for p in &paths {
                let key = normalize_watch_key(p);
                if !pending.iter().any(|existing| normalize_watch_key(existing) == key) {
                    pending.push(p.clone());
                }
            }
        }
    }
    for path in paths {
        let _ = app.emit(EVENT_OPEN_BOOK_FILE, path);
    }
}

pub fn run_watch_scan(app: &AppHandle, force_reemit: bool) -> Result<Vec<WatchedBookCandidate>, String> {
    let Some(state) = app.try_state::<BooksState>() else {
        return Ok(Vec::new());
    };
    let config = state
        .watch_config
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    let Some(folder) = config.folder_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
        if let Ok(mut err) = state.last_error.lock() {
            *err = None;
        }
        return Ok(Vec::new());
    };

    let result = scan_folder_for_new_books(Path::new(folder), &config.imported_keys);
    if let Ok(mut ts) = state.last_scan_at.lock() {
        *ts = Some(now_epoch_ms());
    }

    match result {
        Ok(candidates) => {
            if let Ok(mut err) = state.last_error.lock() {
                *err = None;
            }
            if force_reemit {
                if let Ok(mut emitted) = state.emitted_fingerprints.lock() {
                    emitted.clear();
                }
                return Ok(candidates);
            }
            let fresh: Vec<WatchedBookCandidate> = if let Ok(mut emitted) = state.emitted_fingerprints.lock() {
                candidates
                    .into_iter()
                    .filter(|c| {
                        let token = format!("{}|{}", normalize_watch_key(&c.path), c.fingerprint);
                        emitted.insert(token)
                    })
                    .collect()
            } else {
                candidates
            };
            Ok(fresh)
        }
        Err(err_msg) => {
            if let Ok(mut err) = state.last_error.lock() {
                *err = Some(err_msg.clone());
            }
            Err(err_msg)
        }
    }
}

pub fn start_watch_folder_thread(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(WATCH_POLL_INTERVAL);

        let should_scan = app
            .try_state::<BooksState>()
            .and_then(|s| s.watch_config.lock().ok().map(|c| c.auto_watch && c.folder_path.is_some()))
            .unwrap_or(false);

        if !should_scan {
            continue;
        }

        if let Ok(fresh) = run_watch_scan(&app, false) {
            if !fresh.is_empty() {
                let _ = app.emit(EVENT_WATCHED_BOOKS_FOUND, &fresh);
            }
        }
    });
}

#[cfg(target_os = "windows")]
pub fn pick_folder_native() -> Result<Option<String>, String> {
    use windows::core::w;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };

    unsafe {
        let init_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = init_hr.is_ok();

        let outcome = (|| -> Result<Option<String>, String> {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                    .map_err(|err| format!("Failed to open folder picker: {err}"))?;
            let current_opts = dialog
                .GetOptions()
                .map_err(|err| format!("Failed to read dialog options: {err}"))?;
            dialog
                .SetOptions(current_opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)
                .map_err(|err| format!("Failed to configure folder picker: {err}"))?;
            dialog
                .SetTitle(w!("Choose Books Folder for Marginalia"))
                .map_err(|err| format!("Failed to set folder picker title: {err}"))?;

            if dialog.Show(None).is_err() {
                // User cancelled the dialog.
                return Ok(None);
            }

            let item = dialog
                .GetResult()
                .map_err(|err| format!("Failed to read selected folder: {err}"))?;
            let pwstr = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|err| format!("Failed to read folder path: {err}"))?;
            let path = pwstr.to_string().map_err(|err| format!("Invalid folder path: {err}"));
            CoTaskMemFree(Some(pwstr.as_ptr() as *const _));
            Ok(Some(path?))
        })();

        if should_uninit {
            CoUninitialize();
        }
        outcome
    }
}

#[cfg(not(target_os = "windows"))]
pub fn pick_folder_native() -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn accepts_only_supported_non_hidden_book_extensions() {
        assert!(is_supported_book_path(Path::new("C:\\Books\\Dune.epub")));
        assert!(is_supported_book_path(Path::new("C:\\Books\\notes.MD")));
        assert!(is_supported_book_path(Path::new("C:\\Books\\story.txt")));
        assert!(is_supported_book_path(Path::new("C:\\Books\\guide.markdown")));

        assert!(!is_supported_book_path(Path::new("C:\\Books\\.hidden.epub")));
        assert!(!is_supported_book_path(Path::new("C:\\Books\\~$draft.md")));
        assert!(!is_supported_book_path(Path::new("C:\\Books\\photo.png")));
        assert!(!is_supported_book_path(Path::new("C:\\Books\\archive.zip")));
    }

    #[test]
    fn extracts_deduplicated_book_paths_from_cli_args() {
        let args = vec![
            "C:\\Program Files\\Marginalia\\marginalia-desktop.exe".to_string(),
            "--minimized".to_string(),
            "\"C:\\Books\\Meditations.epub\"".to_string(),
            "C:\\Books\\meditations.epub".to_string(),
            "relative\\chapter.md".to_string(),
            "C:\\Books\\cover.jpg".to_string(),
        ];
        let found = extract_book_paths_from_args(&args, Some("C:\\Users\\Reader"));
        assert_eq!(found.len(), 2);
        assert_eq!(found[0], "C:\\Books\\Meditations.epub");
        assert!(found[1].ends_with("relative\\chapter.md"));
    }

    #[test]
    fn scans_watch_folder_and_skips_already_imported_fingerprints() {
        let dir = std::env::temp_dir().join(format!("marginalia_watch_test_{}", now_epoch_ms()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");

        let book_a = dir.join("Alpha.txt");
        let book_b = dir.join("Beta.md");
        let ignored = dir.join("ignore.png");
        let hidden = dir.join(".hidden.epub");
        fs::write(&book_a, b"hello alpha").expect("write alpha");
        fs::write(&book_b, b"# Beta").expect("write beta");
        fs::write(&ignored, b"not a book").expect("write png");
        fs::write(&hidden, b"hidden").expect("write hidden");

        let meta_a = fs::metadata(&book_a).unwrap();
        let fp_a = make_file_fingerprint(meta_a.len(), meta_a.modified().ok());
        let mut imported = HashMap::new();
        imported.insert(normalize_watch_key(&book_a.to_string_lossy()), fp_a);

        let found = scan_folder_for_new_books(&dir, &imported).expect("scan ok");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].file_name, "Beta.md");
        assert_eq!(found[0].extension, "md");

        // Changing fingerprint causes re-detection
        imported.insert(
            normalize_watch_key(&book_a.to_string_lossy()),
            make_file_fingerprint(999, Some(UNIX_EPOCH + Duration::from_secs(1))),
        );
        let found2 = scan_folder_for_new_books(&dir, &imported).expect("scan ok");
        assert_eq!(found2.len(), 2);
        assert_eq!(found2[0].file_name, "Alpha.txt");
        assert_eq!(found2[1].file_name, "Beta.md");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_unsupported_and_empty_book_reads() {
        assert!(read_local_book_file("").is_err());
        assert!(read_local_book_file("C:\\Books\\song.mp3").is_err());
    }
}
