use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const STORAGE_CONFIG_FILE: &str = "storage_config.json";
const MIRROR_DB_FILE: &str = "offline_mirror.db";
const DEFAULT_RETENTION_COUNT: usize = 10;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageConfig {
    pub vault_folder_path: Option<String>,
    pub auto_vault_sync: bool,
    pub backup_folder_path: Option<String>,
    pub auto_daily_backup: bool,
    pub backup_retention_count: usize,
    pub last_vault_export_at: Option<u64>,
    pub last_backup_at: Option<u64>,
}

impl Default for StorageConfig {
    fn default() -> Self {
        Self {
            vault_folder_path: None,
            auto_vault_sync: false,
            backup_folder_path: None,
            auto_daily_backup: true,
            backup_retention_count: DEFAULT_RETENTION_COUNT,
            last_vault_export_at: None,
            last_backup_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorHighlight {
    pub id: String,
    pub title: String,
    pub url: String,
    pub text: String,
    pub note: Option<String>,
    pub color: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub source_type: Option<String>,
    pub created_at: i64,
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorNote {
    pub id: String,
    pub title: String,
    pub note_type: String,
    pub markdown: String,
    pub plain_text: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorBookHighlight {
    pub id: String,
    pub book_id: String,
    pub book_title: String,
    pub chapter_title: String,
    pub text: String,
    pub note: Option<String>,
    pub color: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorTodo {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub due_at: Option<i64>,
    pub link: Option<String>,
    pub link_title: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorCollection {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineLibrarySnapshot {
    pub user_email: Option<String>,
    #[serde(default)]
    pub highlights: Vec<MirrorHighlight>,
    #[serde(default)]
    pub notes: Vec<MirrorNote>,
    #[serde(default)]
    pub book_highlights: Vec<MirrorBookHighlight>,
    #[serde(default)]
    pub todos: Vec<MirrorTodo>,
    #[serde(default)]
    pub collections: Vec<MirrorCollection>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineMirrorStats {
    pub db_path: String,
    pub db_size_bytes: u64,
    pub last_synced_at: Option<u64>,
    pub user_email: Option<String>,
    pub highlight_count: usize,
    pub note_count: usize,
    pub book_highlight_count: usize,
    pub todo_count: usize,
    pub collection_count: usize,
    pub pending_outbox_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalBackupEntry {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineStorageStatus {
    pub mirror: OfflineMirrorStats,
    pub config: StorageConfig,
    pub effective_backup_dir: String,
    pub backups: Vec<LocalBackupEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineSearchHit {
    pub kind: String, // "highlight" | "note" | "book_highlight" | "todo"
    pub item_id: String,
    pub title: String,
    pub body: String,
    pub subtitle: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineOutboxItem {
    pub id: i64,
    pub kind: String, // "todo" | "note" | "highlight"
    pub payload_json: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultExportResult {
    pub folder_path: String,
    pub files_written: usize,
    pub files_unchanged: usize,
    pub exported_at: u64,
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|err| format!("Could not resolve desktop config directory: {err}"))
}

pub fn mirror_db_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join(MIRROR_DB_FILE))
}

pub fn default_backup_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("backups"))
}

pub fn load_storage_config(app: &AppHandle) -> StorageConfig {
    let Ok(dir) = config_dir(app) else {
        return StorageConfig::default();
    };
    let path = dir.join(STORAGE_CONFIG_FILE);
    let Ok(raw) = fs::read_to_string(path) else {
        return StorageConfig::default();
    };
    let mut cfg = serde_json::from_str::<StorageConfig>(&raw).unwrap_or_default();
    cfg.backup_retention_count = cfg.backup_retention_count.clamp(3, 60);
    cfg
}

pub fn save_storage_config(app: &AppHandle, cfg: &StorageConfig) -> Result<(), String> {
    let dir = config_dir(app)?;
    fs::create_dir_all(&dir).map_err(|err| format!("Could not create config dir: {err}"))?;
    let path = dir.join(STORAGE_CONFIG_FILE);
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|err| format!("Could not serialize storage config: {err}"))?;
    fs::write(path, json).map_err(|err| format!("Could not save storage config: {err}"))?;
    Ok(())
}

pub fn open_mirror_db(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Could not create mirror directory: {err}"))?;
    }
    let conn =
        Connection::open(db_path).map_err(|err| format!("Could not open SQLite mirror: {err}"))?;
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS highlights (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            url TEXT NOT NULL,
            text TEXT NOT NULL,
            note TEXT,
            color TEXT NOT NULL,
            tags_json TEXT NOT NULL,
            source_type TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS notes (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            note_type TEXT NOT NULL,
            markdown TEXT NOT NULL,
            plain_text TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS book_highlights (
            id TEXT PRIMARY KEY,
            book_id TEXT NOT NULL,
            book_title TEXT NOT NULL,
            chapter_title TEXT NOT NULL,
            text TEXT NOT NULL,
            note TEXT,
            color TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS todos (
            id TEXT PRIMARY KEY,
            text TEXT NOT NULL,
            done INTEGER NOT NULL,
            due_at INTEGER,
            link TEXT,
            link_title TEXT,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS collections (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS offline_outbox (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kind TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS library_fts USING fts5(
            kind,
            item_id,
            title,
            body,
            subtitle,
            tokenize='unicode61'
        );
        ",
    )
    .map_err(|err| format!("Failed initializing SQLite mirror schema: {err}"))?;
    Ok(conn)
}

pub fn sync_snapshot_to_db(
    db_path: &Path,
    snapshot: &OfflineLibrarySnapshot,
) -> Result<OfflineMirrorStats, String> {
    let mut conn = open_mirror_db(db_path)?;
    let tx = conn
        .transaction()
        .map_err(|err| format!("Failed starting SQLite transaction: {err}"))?;

    tx.execute_batch(
        "
        DELETE FROM highlights;
        DELETE FROM notes;
        DELETE FROM book_highlights;
        DELETE FROM todos;
        DELETE FROM collections;
        DELETE FROM library_fts;
        ",
    )
    .map_err(|err| format!("Failed clearing stale mirror rows: {err}"))?;

    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO highlights (id, title, url, text, note, color, tags_json, source_type, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )
            .map_err(|e| format!("Prepare highlights failed: {e}"))?;
        let mut fts = tx
            .prepare(
                "INSERT INTO library_fts (kind, item_id, title, body, subtitle) VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| format!("Prepare FTS failed: {e}"))?;

        for h in &snapshot.highlights {
            let tags_json = serde_json::to_string(&h.tags).unwrap_or_else(|_| "[]".to_string());
            stmt.execute(params![
                h.id,
                h.title,
                h.url,
                h.text,
                h.note,
                h.color,
                tags_json,
                h.source_type,
                h.created_at,
                h.updated_at,
            ])
            .map_err(|e| format!("Insert highlight failed: {e}"))?;

            let body = match &h.note {
                Some(n) if !n.trim().is_empty() => format!("{}\n\nNote: {}", h.text, n.trim()),
                _ => h.text.clone(),
            };
            fts.execute(params!["highlight", h.id, h.title, body, h.url])
                .map_err(|e| format!("Insert highlight FTS failed: {e}"))?;
        }
    }

    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO notes (id, title, note_type, markdown, plain_text, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .map_err(|e| format!("Prepare notes failed: {e}"))?;
        let mut fts = tx
            .prepare(
                "INSERT INTO library_fts (kind, item_id, title, body, subtitle) VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| format!("Prepare note FTS failed: {e}"))?;

        for n in &snapshot.notes {
            stmt.execute(params![
                n.id,
                n.title,
                n.note_type,
                n.markdown,
                n.plain_text,
                n.created_at,
                n.updated_at,
            ])
            .map_err(|e| format!("Insert note failed: {e}"))?;

            let body = if !n.markdown.trim().is_empty() {
                &n.markdown
            } else {
                &n.plain_text
            };
            fts.execute(params!["note", n.id, n.title, body, n.note_type])
                .map_err(|e| format!("Insert note FTS failed: {e}"))?;
        }
    }

    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO book_highlights (id, book_id, book_title, chapter_title, text, note, color, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .map_err(|e| format!("Prepare book highlights failed: {e}"))?;
        let mut fts = tx
            .prepare(
                "INSERT INTO library_fts (kind, item_id, title, body, subtitle) VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| format!("Prepare book FTS failed: {e}"))?;

        for bh in &snapshot.book_highlights {
            stmt.execute(params![
                bh.id,
                bh.book_id,
                bh.book_title,
                bh.chapter_title,
                bh.text,
                bh.note,
                bh.color,
                bh.created_at,
            ])
            .map_err(|e| format!("Insert book highlight failed: {e}"))?;

            let body = match &bh.note {
                Some(n) if !n.trim().is_empty() => format!("{}\n\nNote: {}", bh.text, n.trim()),
                _ => bh.text.clone(),
            };
            fts.execute(params![
                "book_highlight",
                bh.id,
                bh.book_title,
                body,
                bh.chapter_title
            ])
            .map_err(|e| format!("Insert book highlight FTS failed: {e}"))?;
        }
    }

    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO todos (id, text, done, due_at, link, link_title, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .map_err(|e| format!("Prepare todos failed: {e}"))?;
        let mut fts = tx
            .prepare(
                "INSERT INTO library_fts (kind, item_id, title, body, subtitle) VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| format!("Prepare todo FTS failed: {e}"))?;

        for t in &snapshot.todos {
            stmt.execute(params![
                t.id,
                t.text,
                if t.done { 1 } else { 0 },
                t.due_at,
                t.link,
                t.link_title,
                t.created_at,
            ])
            .map_err(|e| format!("Insert todo failed: {e}"))?;

            let subtitle = if t.done { "Completed task" } else { "Open task" };
            fts.execute(params!["todo", t.id, t.text, t.link.as_deref().unwrap_or(""), subtitle])
                .map_err(|e| format!("Insert todo FTS failed: {e}"))?;
        }
    }

    {
        let mut stmt = tx
            .prepare("INSERT INTO collections (id, name) VALUES (?1, ?2)")
            .map_err(|e| format!("Prepare collections failed: {e}"))?;
        for c in &snapshot.collections {
            stmt.execute(params![c.id, c.name])
                .map_err(|e| format!("Insert collection failed: {e}"))?;
        }
    }

    let now = now_epoch_ms();
    tx.execute(
        "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('last_synced_at', ?1)",
        params![now.to_string()],
    )
    .map_err(|e| format!("Update sync_meta failed: {e}"))?;

    if let Some(email) = snapshot.user_email.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        tx.execute(
            "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('user_email', ?1)",
            params![email],
        )
        .map_err(|e| format!("Update user_email failed: {e}"))?;
    }

    tx.commit()
        .map_err(|err| format!("Failed committing SQLite mirror sync: {err}"))?;
    drop(conn);

    read_mirror_stats(db_path)
}

pub fn read_mirror_stats(db_path: &Path) -> Result<OfflineMirrorStats, String> {
    let conn = open_mirror_db(db_path)?;
    let count = |table: &str| -> usize {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get::<_, i64>(0))
            .unwrap_or(0)
            .max(0) as usize
    };

    let last_synced_at = conn
        .query_row(
            "SELECT value FROM sync_meta WHERE key = 'last_synced_at'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| s.parse::<u64>().ok());

    let user_email = conn
        .query_row(
            "SELECT value FROM sync_meta WHERE key = 'user_email'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok();

    let db_size_bytes = fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);

    Ok(OfflineMirrorStats {
        db_path: db_path.to_string_lossy().to_string(),
        db_size_bytes,
        last_synced_at,
        user_email,
        highlight_count: count("highlights"),
        note_count: count("notes"),
        book_highlight_count: count("book_highlights"),
        todo_count: count("todos"),
        collection_count: count("collections"),
        pending_outbox_count: count("offline_outbox"),
    })
}

/// Converts user search text into a safe FTS5 prefix-match query string.
pub fn build_fts5_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split_whitespace()
        .map(|w| {
            w.chars()
                .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
                .collect::<String>()
        })
        .filter(|w| !w.is_empty())
        .take(12)
        .map(|w| format!("\"{w}\"*"))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

pub fn search_mirror_db(
    db_path: &Path,
    query: &str,
    limit: usize,
) -> Result<Vec<OfflineSearchHit>, String> {
    let conn = open_mirror_db(db_path)?;
    let cap = limit.clamp(1, 100) as i64;
    let trimmed = query.trim();

    if trimmed.is_empty() {
        let mut stmt = conn
            .prepare(
                "SELECT kind, item_id, title, body, subtitle FROM library_fts LIMIT ?1",
            )
            .map_err(|e| format!("Prepare offline browse failed: {e}"))?;
        let rows = stmt
            .query_map(params![cap], |r| {
                Ok(OfflineSearchHit {
                    kind: r.get(0)?,
                    item_id: r.get(1)?,
                    title: r.get(2)?,
                    body: r.get(3)?,
                    subtitle: r.get(4)?,
                })
            })
            .map_err(|e| format!("Query offline browse failed: {e}"))?;
        return Ok(rows.filter_map(Result::ok).collect());
    }

    if let Some(fts_q) = build_fts5_query(trimmed) {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT kind, item_id, title, body, subtitle
             FROM library_fts
             WHERE library_fts MATCH ?1
             ORDER BY bm25(library_fts)
             LIMIT ?2",
        ) {
            if let Ok(rows) = stmt.query_map(params![fts_q, cap], |r| {
                Ok(OfflineSearchHit {
                    kind: r.get(0)?,
                    item_id: r.get(1)?,
                    title: r.get(2)?,
                    body: r.get(3)?,
                    subtitle: r.get(4)?,
                })
            }) {
                let hits: Vec<OfflineSearchHit> = rows.filter_map(Result::ok).collect();
                if !hits.is_empty() {
                    return Ok(hits);
                }
            }
        }
    }

    // Fallback substring LIKE search for symbols/URLs/non-token queries
    let like = format!("%{}%", trimmed.to_lowercase());
    let mut stmt = conn
        .prepare(
            "SELECT kind, item_id, title, body, subtitle
             FROM library_fts
             WHERE lower(title) LIKE ?1 OR lower(body) LIKE ?1 OR lower(subtitle) LIKE ?1
             LIMIT ?2",
        )
        .map_err(|e| format!("Prepare fallback search failed: {e}"))?;
    let rows = stmt
        .query_map(params![like, cap], |r| {
            Ok(OfflineSearchHit {
                kind: r.get(0)?,
                item_id: r.get(1)?,
                title: r.get(2)?,
                body: r.get(3)?,
                subtitle: r.get(4)?,
            })
        })
        .map_err(|e| format!("Execute fallback search failed: {e}"))?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn list_mirror_items_by_kind(
    db_path: &Path,
    kind: &str,
    limit: usize,
) -> Result<Vec<OfflineSearchHit>, String> {
    let conn = open_mirror_db(db_path)?;
    let cap = limit.clamp(1, 200) as i64;

    let sql = match kind {
        "highlight" => {
            "SELECT 'highlight', id, title,
                    CASE WHEN note IS NOT NULL AND trim(note) != '' THEN text || char(10) || char(10) || 'Note: ' || trim(note) ELSE text END,
                    url
             FROM highlights ORDER BY created_at DESC LIMIT ?1"
        }
        "note" => {
            "SELECT 'note', id, title,
                    CASE WHEN trim(markdown) != '' THEN markdown ELSE plain_text END,
                    note_type
             FROM notes ORDER BY updated_at DESC LIMIT ?1"
        }
        "book_highlight" => {
            "SELECT 'book_highlight', id, book_title,
                    CASE WHEN note IS NOT NULL AND trim(note) != '' THEN text || char(10) || char(10) || 'Note: ' || trim(note) ELSE text END,
                    chapter_title
             FROM book_highlights ORDER BY created_at DESC LIMIT ?1"
        }
        "todo" => {
            "SELECT 'todo', id, text, COALESCE(link, ''),
                    CASE WHEN done = 1 THEN 'Completed' ELSE 'Open' END
             FROM todos ORDER BY done ASC, created_at DESC LIMIT ?1"
        }
        _ => return Err(format!("Unsupported offline item kind: {kind}")),
    };

    let mut stmt = conn
        .prepare(sql)
        .map_err(|e| format!("Prepare offline list failed: {e}"))?;
    let rows = stmt
        .query_map(params![cap], |r| {
            Ok(OfflineSearchHit {
                kind: r.get(0)?,
                item_id: r.get(1)?,
                title: r.get(2)?,
                body: r.get(3)?,
                subtitle: r.get(4)?,
            })
        })
        .map_err(|e| format!("Query offline list failed: {e}"))?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn enqueue_outbox_item(
    db_path: &Path,
    kind: &str,
    payload_json: &str,
) -> Result<OfflineOutboxItem, String> {
    if !matches!(kind, "todo" | "note" | "highlight") {
        return Err(format!("Unsupported offline capture kind: {kind}"));
    }
    let conn = open_mirror_db(db_path)?;
    let now = now_epoch_ms();
    conn.execute(
        "INSERT INTO offline_outbox (kind, payload_json, created_at) VALUES (?1, ?2, ?3)",
        params![kind, payload_json, now as i64],
    )
    .map_err(|err| format!("Failed saving offline capture: {err}"))?;
    let id = conn.last_insert_rowid();
    Ok(OfflineOutboxItem {
        id,
        kind: kind.to_string(),
        payload_json: payload_json.to_string(),
        created_at: now,
    })
}

pub fn list_outbox_items(db_path: &Path) -> Result<Vec<OfflineOutboxItem>, String> {
    let conn = open_mirror_db(db_path)?;
    let mut stmt = conn
        .prepare("SELECT id, kind, payload_json, created_at FROM offline_outbox ORDER BY id ASC")
        .map_err(|e| format!("Prepare outbox query failed: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok(OfflineOutboxItem {
                id: r.get(0)?,
                kind: r.get(1)?,
                payload_json: r.get(2)?,
                created_at: r.get::<_, i64>(3)?.max(0) as u64,
            })
        })
        .map_err(|e| format!("Execute outbox query failed: {e}"))?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn remove_outbox_item(db_path: &Path, id: i64) -> Result<(), String> {
    let conn = open_mirror_db(db_path)?;
    conn.execute("DELETE FROM offline_outbox WHERE id = ?1", params![id])
        .map_err(|err| format!("Failed removing synced outbox item: {err}"))?;
    Ok(())
}

/// Sanitizes an arbitrary title into a Windows-safe Markdown filename stem.
pub fn sanitize_filename_stem(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => ' ',
            other => other,
        })
        .collect();
    let collapsed = cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(|c: char| c == '.' || c == '-' || c == ' ')
        .to_string();

    let truncated: String = collapsed.chars().take(72).collect();
    let final_stem = truncated.trim_end_matches(|c: char| c == '.' || c == ' ');
    let upper = final_stem.to_ascii_uppercase();
    let reserved = matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL"
            | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9"
            | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9"
    );
    if final_stem.is_empty() || reserved {
        fallback.to_string()
    } else {
        final_stem.to_string()
    }
}

fn yaml_escape(raw: &str) -> String {
    let clean = raw.replace('\r', " ").replace('\n', " ").replace('"', "\\\"");
    format!("\"{clean}\"")
}

fn write_if_changed(path: &Path, content: &str) -> Result<bool, String> {
    if let Ok(existing) = fs::read_to_string(path) {
        if existing == content {
            return Ok(false);
        }
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed creating vault folder: {err}"))?;
    }
    fs::write(path, content).map_err(|err| format!("Failed writing {}: {err}", path.display()))?;
    Ok(true)
}

/// Exports the user's Marginalia library directly into a clean Obsidian-compatible Markdown folder.
pub fn export_snapshot_to_vault(
    vault_dir: &Path,
    snapshot: &OfflineLibrarySnapshot,
) -> Result<VaultExportResult, String> {
    fs::create_dir_all(vault_dir)
        .map_err(|err| format!("Could not create vault folder: {err}"))?;

    let mut written = 0usize;
    let mut unchanged = 0usize;
    let mut record = |path: PathBuf, content: String| -> Result<(), String> {
        if write_if_changed(&path, &content)? {
            written += 1;
        } else {
            unchanged += 1;
        }
        Ok(())
    };

    // 1. Notes/<Title>.md
    let notes_dir = vault_dir.join("Notes");
    let mut used_note_names: BTreeMap<String, usize> = BTreeMap::new();
    for note in &snapshot.notes {
        let base = sanitize_filename_stem(&note.title, "Untitled Note");
        let lower = base.to_ascii_lowercase();
        let count = used_note_names.entry(lower).or_insert(0);
        *count += 1;
        let file_name = if *count == 1 {
            format!("{base}.md")
        } else {
            format!("{base} ({}).md", *count)
        };

        let body = if note.note_type == "whiteboard" {
            "_Excalidraw whiteboard canvas — preserved in Marginalia JSON backups._".to_string()
        } else if !note.markdown.trim().is_empty() {
            note.markdown.trim().to_string()
        } else {
            note.plain_text.trim().to_string()
        };

        let md = format!(
            "---\nsource: marginalia\nid: {}\ntitle: {}\ntype: {}\n---\n\n# {}\n\n{}\n",
            yaml_escape(&note.id),
            yaml_escape(&note.title),
            yaml_escape(&note.note_type),
            note.title.trim(),
            body,
        );
        record(notes_dir.join(file_name), md)?;
    }

    // 2. Highlights/<Article Title>.md (grouped by URL)
    let hl_dir = vault_dir.join("Highlights");
    let mut by_source: BTreeMap<String, Vec<&MirrorHighlight>> = BTreeMap::new();
    for h in &snapshot.highlights {
        let key = if !h.url.trim().is_empty() {
            h.url.trim().to_string()
        } else {
            h.title.trim().to_string()
        };
        by_source.entry(key).or_default().push(h);
    }
    let mut used_hl_names: BTreeMap<String, usize> = BTreeMap::new();
    for (url, list) in by_source {
        let title = list
            .first()
            .map(|h| h.title.trim())
            .filter(|t| !t.is_empty())
            .unwrap_or("Web Highlights");
        let base = sanitize_filename_stem(title, "Web Highlights");
        let lower = base.to_ascii_lowercase();
        let count = used_hl_names.entry(lower).or_insert(0);
        *count += 1;
        let file_name = if *count == 1 {
            format!("{base}.md")
        } else {
            format!("{base} ({}).md", *count)
        };

        let mut all_tags: Vec<String> = list
            .iter()
            .flat_map(|h| h.tags.iter().cloned())
            .collect();
        all_tags.sort();
        all_tags.dedup();

        let mut out = String::new();
        out.push_str("---\nsource: marginalia\ntype: highlights\n");
        out.push_str(&format!("title: {}\n", yaml_escape(title)));
        if !url.is_empty() {
            out.push_str(&format!("url: {}\n", yaml_escape(&url)));
        }
        if !all_tags.is_empty() {
            out.push_str("tags:\n");
            for t in &all_tags {
                out.push_str(&format!("  - {}\n", yaml_escape(t)));
            }
        }
        out.push_str(&format!("---\n\n# {title}\n\n"));
        if !url.is_empty() {
            out.push_str(&format!("Source: <{url}>\n\n"));
        }
        for h in list {
            let quoted = h
                .text
                .trim()
                .lines()
                .map(|l| format!("> {l}"))
                .collect::<Vec<_>>()
                .join("\n");
            out.push_str(&quoted);
            out.push_str("\n\n");
            if let Some(note) = h.note.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
                out.push_str(&format!("**Note:** {note}\n\n"));
            }
            if !h.tags.is_empty() {
                let tag_line = h
                    .tags
                    .iter()
                    .map(|t| format!("#{t}"))
                    .collect::<Vec<_>>()
                    .join(" ");
                out.push_str(&format!("{tag_line}\n\n"));
            }
            out.push_str("---\n\n");
        }
        record(hl_dir.join(file_name), out)?;
    }

    // 3. Books/<Book Title>.md (grouped by book & chapter)
    let books_dir = vault_dir.join("Books");
    let mut by_book: BTreeMap<String, Vec<&MirrorBookHighlight>> = BTreeMap::new();
    for bh in &snapshot.book_highlights {
        by_book.entry(bh.book_title.clone()).or_default().push(bh);
    }
    for (book_title, list) in by_book {
        let stem = sanitize_filename_stem(&book_title, "Book Highlights");
        let mut out = format!(
            "---\nsource: marginalia\ntype: book-highlights\ntitle: {}\n---\n\n# {}\n\n",
            yaml_escape(&book_title),
            book_title.trim(),
        );
        let mut last_chapter = String::new();
        for bh in list {
            if bh.chapter_title != last_chapter {
                last_chapter = bh.chapter_title.clone();
                out.push_str(&format!("## {}\n\n", bh.chapter_title.trim()));
            }
            let quoted = bh
                .text
                .trim()
                .lines()
                .map(|l| format!("> {l}"))
                .collect::<Vec<_>>()
                .join("\n");
            out.push_str(&quoted);
            out.push_str("\n\n");
            if let Some(note) = bh.note.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
                out.push_str(&format!("**Note:** {note}\n\n"));
            }
        }
        record(books_dir.join(format!("{stem}.md")), out)?;
    }

    // 4. Tasks.md
    let mut tasks_md = String::from("---\nsource: marginalia\ntype: tasks\n---\n\n# Tasks\n\n");
    let open: Vec<&MirrorTodo> = snapshot.todos.iter().filter(|t| !t.done).collect();
    let done: Vec<&MirrorTodo> = snapshot.todos.iter().filter(|t| t.done).collect();
    if !open.is_empty() {
        tasks_md.push_str("## Open\n\n");
        for t in open {
            let link_suffix = t
                .link
                .as_deref()
                .filter(|l| !l.trim().is_empty())
                .map(|l| format!(" ([source]({l}))"))
                .unwrap_or_default();
            tasks_md.push_str(&format!("- [ ] {}{}\n", t.text.trim(), link_suffix));
        }
        tasks_md.push('\n');
    }
    if !done.is_empty() {
        tasks_md.push_str("## Completed\n\n");
        for t in done {
            tasks_md.push_str(&format!("- [x] {}\n", t.text.trim()));
        }
        tasks_md.push('\n');
    }
    record(vault_dir.join("Tasks.md"), tasks_md)?;

    // 5. README.md summary
    let readme = format!(
        "# Marginalia Vault\n\n- **Notes:** {}\n- **Web & YouTube Highlights:** {}\n- **Book Highlights:** {}\n- **Tasks:** {}\n",
        snapshot.notes.len(),
        snapshot.highlights.len(),
        snapshot.book_highlights.len(),
        snapshot.todos.len(),
    );
    record(vault_dir.join("README.md"), readme)?;

    Ok(VaultExportResult {
        folder_path: vault_dir.to_string_lossy().to_string(),
        files_written: written,
        files_unchanged: unchanged,
        exported_at: now_epoch_ms(),
    })
}

pub fn list_backups_in_dir(backup_dir: &Path) -> Vec<LocalBackupEntry> {
    let Ok(entries) = fs::read_dir(backup_dir) else {
        return Vec::new();
    };
    let mut list = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with("marginalia-backup-") || !name.ends_with(".json") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let created_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        list.push(LocalBackupEntry {
            file_name: name.to_string(),
            path: path.to_string_lossy().to_string(),
            size_bytes: meta.len(),
            created_at,
        });
    }
    list.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.file_name.cmp(&a.file_name)));
    list
}

/// Writes an atomic JSON snapshot backup and prunes old snapshots beyond `retention_count`.
pub fn write_local_backup_file(
    backup_dir: &Path,
    snapshot: &OfflineLibrarySnapshot,
    retention_count: usize,
) -> Result<LocalBackupEntry, String> {
    fs::create_dir_all(backup_dir)
        .map_err(|err| format!("Could not create backups folder: {err}"))?;

    let now = now_epoch_ms();
    let file_name = format!("marginalia-backup-{now}.json");
    let final_path = backup_dir.join(&file_name);
    let part_path = backup_dir.join(format!("{file_name}.part"));

    let payload = serde_json::json!({
        "formatVersion": 1,
        "exportedAtMs": now,
        "userEmail": snapshot.user_email,
        "collections": snapshot.collections,
        "highlights": snapshot.highlights,
        "notes": snapshot.notes,
        "bookHighlights": snapshot.book_highlights,
        "todos": snapshot.todos,
    });
    let serialized = serde_json::to_string_pretty(&payload)
        .map_err(|err| format!("Failed serializing backup JSON: {err}"))?;
    fs::write(&part_path, &serialized)
        .map_err(|err| format!("Failed writing backup file: {err}"))?;
    fs::rename(&part_path, &final_path)
        .map_err(|err| format!("Failed finalizing backup file: {err}"))?;

    let keep = retention_count.clamp(3, 60);
    let all = list_backups_in_dir(backup_dir);
    for stale in all.iter().skip(keep) {
        let _ = fs::remove_file(&stale.path);
    }

    Ok(LocalBackupEntry {
        file_name,
        path: final_path.to_string_lossy().to_string(),
        size_bytes: serialized.len() as u64,
        created_at: now,
    })
}

#[cfg(target_os = "windows")]
pub fn pick_directory_native(title: &str) -> Result<Option<String>, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };

    let mut title_wide: Vec<u16> = std::ffi::OsStr::new(title).encode_wide().collect();
    title_wide.push(0);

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
            let _ = dialog.SetTitle(PCWSTR(title_wide.as_ptr()));

            if dialog.Show(None).is_err() {
                return Ok(None);
            }
            let item = dialog
                .GetResult()
                .map_err(|err| format!("Failed to read selected folder: {err}"))?;
            let pwstr = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|err| format!("Failed to read folder path: {err}"))?;
            let path = pwstr.to_string().map_err(|err| format!("Invalid path: {err}"));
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
pub fn pick_directory_native(_title: &str) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_snapshot() -> OfflineLibrarySnapshot {
        OfflineLibrarySnapshot {
            user_email: Some("reader@marginalia.dev".to_string()),
            highlights: vec![MirrorHighlight {
                id: "h1".to_string(),
                title: "Deep Work: Rules for Focused Success".to_string(),
                url: "https://example.com/deep-work".to_string(),
                text: "Clarity about what matters provides clarity about what does not.".to_string(),
                note: Some("Apply during morning blocks".to_string()),
                color: "amber".to_string(),
                tags: vec!["focus".to_string()],
                source_type: Some("web".to_string()),
                created_at: 1_700_000_000_000,
                updated_at: None,
            }],
            notes: vec![MirrorNote {
                id: "n1".to_string(),
                title: "Weekly Synthesis".to_string(),
                note_type: "note".to_string(),
                markdown: "# Synthesis\n\n- Build local-first habits".to_string(),
                plain_text: "Synthesis Build local-first habits".to_string(),
                created_at: 1_700_000_000_000,
                updated_at: 1_700_000_005_000,
            }],
            book_highlights: vec![MirrorBookHighlight {
                id: "bh1".to_string(),
                book_id: "b1".to_string(),
                book_title: "Meditations".to_string(),
                chapter_title: "Book IV".to_string(),
                text: "The impediment to action advances action.".to_string(),
                note: None,
                color: "sage".to_string(),
                created_at: 1_700_000_000_000,
            }],
            todos: vec![
                MirrorTodo {
                    id: "t1".to_string(),
                    text: "Review spaced repetition queue".to_string(),
                    done: false,
                    due_at: None,
                    link: Some("https://example.com".to_string()),
                    link_title: None,
                    created_at: 1_700_000_000_000,
                },
                MirrorTodo {
                    id: "t2".to_string(),
                    text: "Finish reading chapter 3".to_string(),
                    done: true,
                    due_at: None,
                    link: None,
                    link_title: None,
                    created_at: 1_700_000_000_000,
                },
            ],
            collections: vec![MirrorCollection {
                id: "c1".to_string(),
                name: "Philosophy".to_string(),
            }],
        }
    }

    #[test]
    fn syncs_searches_fts5_and_manages_outbox_in_sqlite() {
        let dir = std::env::temp_dir().join(format!("marginalia_sqlite_test_{}", now_epoch_ms()));
        let _ = fs::remove_dir_all(&dir);
        let db = dir.join("mirror.db");

        let stats = sync_snapshot_to_db(&db, &sample_snapshot()).expect("sync ok");
        assert_eq!(stats.highlight_count, 1);
        assert_eq!(stats.note_count, 1);
        assert_eq!(stats.book_highlight_count, 1);
        assert_eq!(stats.todo_count, 2);
        assert_eq!(stats.collection_count, 1);
        assert!(stats.last_synced_at.is_some());

        let hits = search_mirror_db(&db, "impediment", 10).expect("search ok");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].kind, "book_highlight");
        assert_eq!(hits[0].title, "Meditations");

        let note_hits = list_mirror_items_by_kind(&db, "note", 10).expect("list ok");
        assert_eq!(note_hits.len(), 1);
        assert_eq!(note_hits[0].title, "Weekly Synthesis");

        let queued = enqueue_outbox_item(&db, "todo", r#"{"text":"Buy coffee"}"#).expect("enqueue");
        assert_eq!(list_outbox_items(&db).expect("list outbox").len(), 1);
        remove_outbox_item(&db, queued.id).expect("remove outbox");
        assert_eq!(list_outbox_items(&db).expect("empty outbox").len(), 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn exports_obsidian_markdown_vault_idempotently() {
        let dir = std::env::temp_dir().join(format!("marginalia_vault_test_{}", now_epoch_ms()));
        let _ = fs::remove_dir_all(&dir);

        let first = export_snapshot_to_vault(&dir, &sample_snapshot()).expect("export 1");
        assert_eq!(first.files_written, 5);
        assert_eq!(first.files_unchanged, 0);
        assert!(dir.join("Notes").join("Weekly Synthesis.md").is_file());
        assert!(dir.join("Books").join("Meditations.md").is_file());
        assert!(dir.join("Tasks.md").is_file());

        // Second export with same content writes 0 files (diff-safe for Obsidian/Git)
        let second = export_snapshot_to_vault(&dir, &sample_snapshot()).expect("export 2");
        assert_eq!(second.files_written, 0);
        assert_eq!(second.files_unchanged, 5);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_backups_and_prunes_beyond_retention_limit() {
        let dir = std::env::temp_dir().join(format!("marginalia_backup_test_{}", now_epoch_ms()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        for i in 0..5u64 {
            let p = dir.join(format!("marginalia-backup-170000000000{i}.json"));
            fs::write(p, "{}").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        let created = write_local_backup_file(&dir, &sample_snapshot(), 3).expect("backup ok");
        assert!(Path::new(&created.path).is_file());
        let remaining = list_backups_in_dir(&dir);
        assert_eq!(remaining.len(), 3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sanitizes_windows_illegal_and_reserved_filenames() {
        assert_eq!(sanitize_filename_stem("A:B/C?D*E", "Fallback"), "A-B-C-D-E");
        assert_eq!(sanitize_filename_stem("CON", "Untitled"), "Untitled");
        assert_eq!(sanitize_filename_stem("   ...", "Untitled"), "Untitled");
    }
}
