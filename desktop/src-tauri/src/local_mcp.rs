use crate::storage::{
    enqueue_outbox_item, list_mirror_items_by_kind, read_mirror_stats, search_mirror_db,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};

pub const DEFAULT_LOCAL_MCP_PORT: u16 = 17845;
const LOCAL_MCP_CONFIG_FILE: &str = "local_mcp.json";
const MAX_HTTP_BODY_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMcpConfig {
    pub enabled: bool,
    pub port: u16,
}

impl Default for LocalMcpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_LOCAL_MCP_PORT,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMcpStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub endpoint_url: String,
    pub last_error: Option<String>,
}

pub struct LocalMcpState {
    pub config: Mutex<LocalMcpConfig>,
    pub stop_flag: Mutex<Option<Arc<AtomicBool>>>,
    pub running: AtomicBool,
    pub active_port: Mutex<u16>,
    pub last_error: Mutex<Option<String>>,
}

impl Default for LocalMcpState {
    fn default() -> Self {
        Self {
            config: Mutex::new(LocalMcpConfig::default()),
            stop_flag: Mutex::new(None),
            running: AtomicBool::new(false),
            active_port: Mutex::new(DEFAULT_LOCAL_MCP_PORT),
            last_error: Mutex::new(None),
        }
    }
}

fn config_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join(LOCAL_MCP_CONFIG_FILE))
}

pub fn load_local_mcp_config(app: &AppHandle) -> LocalMcpConfig {
    let Some(path) = config_path(app) else {
        return LocalMcpConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return LocalMcpConfig::default();
    };
    let mut cfg = serde_json::from_str::<LocalMcpConfig>(&raw).unwrap_or_default();
    if cfg.port < 1024 {
        cfg.port = DEFAULT_LOCAL_MCP_PORT;
    }
    cfg
}

pub fn save_local_mcp_config(app: &AppHandle, cfg: &LocalMcpConfig) -> Result<(), String> {
    let path = config_path(app)
        .ok_or_else(|| "Could not resolve desktop config directory".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("Failed creating config dir: {err}"))?;
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|err| format!("Failed serializing MCP config: {err}"))?;
    fs::write(path, json).map_err(|err| format!("Failed writing MCP config: {err}"))?;
    Ok(())
}

pub fn mcp_status_from_state(state: &LocalMcpState) -> LocalMcpStatus {
    let cfg = state.config.lock().map(|g| g.clone()).unwrap_or_default();
    let running = state.running.load(Ordering::SeqCst);
    let port = if running {
        state
            .active_port
            .lock()
            .map(|p| *p)
            .unwrap_or(cfg.port)
    } else {
        cfg.port
    };
    let last_error = state.last_error.lock().ok().and_then(|g| g.clone());
    LocalMcpStatus {
        enabled: cfg.enabled,
        running,
        port,
        endpoint_url: format!("http://127.0.0.1:{port}/mcp"),
        last_error,
    }
}

pub fn mcp_tools_schema() -> Value {
    json!([
        {
            "name": "search_library",
            "description": "Full-text search across Marginalia's local offline SQLite mirror (highlights, notes, book quotes, and tasks).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Search keywords or phrase" },
                    "limit": { "type": "integer", "description": "Max results (1-50, default 15)" }
                },
                "required": ["query"]
            }
        },
        {
            "name": "list_items",
            "description": "List recent items from Marginalia's local offline SQLite mirror.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": {
                        "type": "string",
                        "enum": ["highlight", "note", "book_highlight", "todo"],
                        "description": "Item category to list"
                    },
                    "limit": { "type": "integer", "description": "Max items (1-100, default 25)" }
                },
                "required": ["kind"]
            }
        },
        {
            "name": "get_library_stats",
            "description": "Get item counts and sync status from Marginalia's local offline mirror.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "capture_task",
            "description": "Add a task to Marginalia (queues locally and syncs automatically to Convex).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string", "description": "Task text" }
                },
                "required": ["text"]
            }
        },
        {
            "name": "capture_note",
            "description": "Create a Markdown note in Marginalia (queues locally and syncs automatically to Convex).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "Note title" },
                    "markdown": { "type": "string", "description": "Markdown body" }
                },
                "required": ["title", "markdown"]
            }
        },
        {
            "name": "capture_highlight",
            "description": "Save a highlight quote into Marginalia (queues locally and syncs automatically to Convex).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "Source title" },
                    "text": { "type": "string", "description": "Highlighted quote" },
                    "url": { "type": "string", "description": "Optional source URL" }
                },
                "required": ["title", "text"]
            }
        }
    ])
}

/// Processes a single JSON-RPC 2.0 MCP message against the local SQLite mirror DB.
pub fn handle_mcp_jsonrpc(db_path: &Path, req: &Value) -> Option<Value> {
    let id = req.get("id").cloned();
    let method = req.get("method").and_then(Value::as_str).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    // JSON-RPC notifications (no id) require no response payload.
    if id.is_none() && method.starts_with("notifications/") {
        return None;
    }

    let ok_resp = |result: Value| -> Value {
        json!({
            "jsonrpc": "2.0",
            "id": id.clone().unwrap_or(Value::Null),
            "result": result,
        })
    };
    let err_resp = |code: i32, message: &str| -> Value {
        json!({
            "jsonrpc": "2.0",
            "id": id.clone().unwrap_or(Value::Null),
            "error": { "code": code, "message": message },
        })
    };

    match method {
        "initialize" => Some(ok_resp(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": { "tools": {} },
            "serverInfo": {
                "name": "marginalia-desktop-local-mcp",
                "version": env!("CARGO_PKG_VERSION"),
            }
        }))),
        "ping" => Some(ok_resp(json!({}))),
        "tools/list" => Some(ok_resp(json!({ "tools": mcp_tools_schema() }))),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            let tool_result: Result<Value, String> = match name {
                "search_library" => {
                    let query = args.get("query").and_then(Value::as_str).unwrap_or("");
                    let limit = args
                        .get("limit")
                        .and_then(Value::as_u64)
                        .unwrap_or(15)
                        .clamp(1, 50) as usize;
                    search_mirror_db(db_path, query, limit).map(|hits| json!({ "hits": hits }))
                }
                "list_items" => {
                    let kind = args.get("kind").and_then(Value::as_str).unwrap_or("note");
                    let limit = args
                        .get("limit")
                        .and_then(Value::as_u64)
                        .unwrap_or(25)
                        .clamp(1, 100) as usize;
                    list_mirror_items_by_kind(db_path, kind, limit)
                        .map(|items| json!({ "items": items }))
                }
                "get_library_stats" => {
                    read_mirror_stats(db_path).map(|stats| serde_json::to_value(stats).unwrap_or_default())
                }
                "capture_task" => {
                    let text = args
                        .get("text")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .unwrap_or("");
                    if text.is_empty() {
                        Err("text is required".to_string())
                    } else {
                        let payload = json!({ "text": text }).to_string();
                        enqueue_outbox_item(db_path, "todo", &payload)
                            .map(|item| json!({ "queued": true, "id": item.id, "kind": "todo" }))
                    }
                }
                "capture_note" => {
                    let title = args
                        .get("title")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .unwrap_or("");
                    let markdown = args
                        .get("markdown")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    if title.is_empty() {
                        Err("title is required".to_string())
                    } else {
                        let payload = json!({ "title": title, "markdown": markdown }).to_string();
                        enqueue_outbox_item(db_path, "note", &payload)
                            .map(|item| json!({ "queued": true, "id": item.id, "kind": "note" }))
                    }
                }
                "capture_highlight" => {
                    let title = args
                        .get("title")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .unwrap_or("Local MCP Capture");
                    let text = args
                        .get("text")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .unwrap_or("");
                    let url = args
                        .get("url")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    if text.is_empty() {
                        Err("text is required".to_string())
                    } else {
                        let payload = json!({
                            "title": title,
                            "text": text,
                            "url": url,
                            "color": "amber",
                            "tags": ["desktop", "local-mcp"],
                        })
                        .to_string();
                        enqueue_outbox_item(db_path, "highlight", &payload).map(|item| {
                            json!({ "queued": true, "id": item.id, "kind": "highlight" })
                        })
                    }
                }
                _ => Err(format!("Unknown MCP tool: {name}")),
            };

            match tool_result {
                Ok(data) => Some(ok_resp(json!({
                    "content": [{
                        "type": "text",
                        "text": serde_json::to_string_pretty(&data).unwrap_or_default(),
                    }],
                    "isError": false,
                }))),
                Err(msg) => Some(ok_resp(json!({
                    "content": [{
                        "type": "text",
                        "text": msg,
                    }],
                    "isError": true,
                }))),
            }
        }
        _ => Some(err_resp(-32601, &format!("Method not found: {method}"))),
    }
}

fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_http_connection(mut stream: TcpStream, db_path: &Path) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() || request_line.trim().is_empty() {
        return;
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        write_http_response(&mut stream, "400 Bad Request", "application/json", b"{\"error\":\"bad request\"}");
        return;
    }
    let method = parts[0];
    let path = parts[1];

    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("content-length") {
                        content_length = v.trim().parse::<usize>().unwrap_or(0);
                    }
                }
            }
        }
    }

    if method == "OPTIONS" {
        write_http_response(&mut stream, "204 No Content", "text/plain", b"");
        return;
    }

    if method == "GET" && (path == "/health" || path == "/") {
        let body = json!({
            "ok": true,
            "server": "marginalia-desktop-local-mcp",
            "endpoint": "/mcp"
        })
        .to_string();
        write_http_response(&mut stream, "200 OK", "application/json", body.as_bytes());
        return;
    }

    if method == "POST" && (path == "/mcp" || path == "/") {
        if content_length > MAX_HTTP_BODY_BYTES {
            write_http_response(
                &mut stream,
                "413 Payload Too Large",
                "application/json",
                b"{\"error\":\"payload too large\"}",
            );
            return;
        }
        let mut body = vec![0u8; content_length];
        if content_length > 0 && reader.read_exact(&mut body).is_err() {
            write_http_response(
                &mut stream,
                "400 Bad Request",
                "application/json",
                b"{\"error\":\"incomplete body\"}",
            );
            return;
        }
        let Ok(req_val) = serde_json::from_slice::<Value>(&body) else {
            write_http_response(
                &mut stream,
                "400 Bad Request",
                "application/json",
                b"{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"Parse error\"}}",
            );
            return;
        };

        match handle_mcp_jsonrpc(db_path, &req_val) {
            Some(resp) => {
                let bytes = serde_json::to_vec(&resp).unwrap_or_default();
                write_http_response(&mut stream, "200 OK", "application/json", &bytes);
            }
            None => {
                write_http_response(&mut stream, "202 Accepted", "application/json", b"");
            }
        }
        return;
    }

    write_http_response(
        &mut stream,
        "404 Not Found",
        "application/json",
        b"{\"error\":\"not found\"}",
    );
}

pub fn stop_local_mcp_server(state: &LocalMcpState) {
    if let Ok(mut flag_guard) = state.stop_flag.lock() {
        if let Some(flag) = flag_guard.take() {
            flag.store(true, Ordering::SeqCst);
        }
    }
    state.running.store(false, Ordering::SeqCst);
}

pub fn start_local_mcp_server(
    app: &AppHandle,
    state: &LocalMcpState,
    port: u16,
) -> Result<LocalMcpStatus, String> {
    stop_local_mcp_server(state);

    let db_path = crate::storage::mirror_db_path(app)?;
    let bind_addr = format!("127.0.0.1:{port}");
    let listener = TcpListener::bind(&bind_addr).map_err(|err| {
        let msg = format!("Could not bind local MCP server on {bind_addr}: {err}");
        if let Ok(mut e) = state.last_error.lock() {
            *e = Some(msg.clone());
        }
        msg
    })?;
    listener
        .set_nonblocking(true)
        .map_err(|err| format!("Failed configuring MCP listener: {err}"))?;

    let stop = Arc::new(AtomicBool::new(false));
    if let Ok(mut g) = state.stop_flag.lock() {
        *g = Some(stop.clone());
    }
    if let Ok(mut p) = state.active_port.lock() {
        *p = port;
    }
    if let Ok(mut e) = state.last_error.lock() {
        *e = None;
    }
    state.running.store(true, Ordering::SeqCst);

    let app_handle = app.clone();
    std::thread::spawn(move || {
        while !stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _addr)) => {
                    let db = db_path.clone();
                    std::thread::spawn(move || handle_http_connection(stream, &db));
                }
                Err(ref err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(60));
                }
                Err(_) => {
                    std::thread::sleep(Duration::from_millis(120));
                }
            }
        }
        if let Some(st) = app_handle.try_state::<LocalMcpState>() {
            st.running.store(false, Ordering::SeqCst);
        }
    });

    Ok(mcp_status_from_state(state))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{
        now_epoch_ms, sync_snapshot_to_db, MirrorHighlight, OfflineLibrarySnapshot,
    };

    #[test]
    fn handles_mcp_initialize_tools_list_search_and_capture() {
        let dir = std::env::temp_dir().join(format!("marginalia_mcp_test_{}", now_epoch_ms()));
        let _ = fs::remove_dir_all(&dir);
        let db = dir.join("mirror.db");

        let snap = OfflineLibrarySnapshot {
            user_email: None,
            highlights: vec![MirrorHighlight {
                id: "h1".to_string(),
                title: "Designing Data-Intensive Applications".to_string(),
                url: "https://example.com/ddia".to_string(),
                text: "Reliability means continuing to work correctly even when things go wrong.".to_string(),
                note: None,
                color: "amber".to_string(),
                tags: vec!["systems".to_string()],
                source_type: Some("web".to_string()),
                created_at: 1000,
                updated_at: None,
            }],
            notes: vec![],
            book_highlights: vec![],
            todos: vec![],
            collections: vec![],
        };
        sync_snapshot_to_db(&db, &snap).expect("sync ok");

        let init = handle_mcp_jsonrpc(&db, &json!({"jsonrpc":"2.0","id":1,"method":"initialize"}))
            .expect("init resp");
        assert_eq!(init["result"]["serverInfo"]["name"], "marginalia-desktop-local-mcp");

        let list = handle_mcp_jsonrpc(&db, &json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}))
            .expect("tools list");
        assert!(list["result"]["tools"].as_array().unwrap().len() >= 6);

        let search = handle_mcp_jsonrpc(
            &db,
            &json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": { "name": "search_library", "arguments": { "query": "reliability" } }
            }),
        )
        .expect("search resp");
        assert_eq!(search["result"]["isError"], false);
        assert!(search["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Designing Data-Intensive Applications"));

        let cap = handle_mcp_jsonrpc(
            &db,
            &json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": { "name": "capture_task", "arguments": { "text": "Read chapter 5" } }
            }),
        )
        .expect("capture resp");
        assert_eq!(cap["result"]["isError"], false);

        let _ = fs::remove_dir_all(&dir);
    }
}
