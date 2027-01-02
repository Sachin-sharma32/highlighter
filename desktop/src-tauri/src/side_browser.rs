use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl};

pub const SIDE_BROWSER_LABEL_PREFIX: &str = "side-browser-";
pub const EVENT_SIDE_BROWSER_STATE: &str = "desktop://side-browser-state";
pub const EVENT_SIDE_BROWSER_NEW_TAB: &str = "desktop://side-browser-new-tab";
pub const DEFAULT_SIDE_BROWSER_URL: &str = "https://www.google.com";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SideBrowserSnapshot {
    pub tab_id: String,
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub visible: bool,
}

impl SideBrowserSnapshot {
    pub fn default_for_tab(tab_id: &str) -> Self {
        Self {
            tab_id: tab_id.to_string(),
            url: DEFAULT_SIDE_BROWSER_URL.to_string(),
            title: "New Tab".to_string(),
            loading: false,
            visible: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SideBrowserNewTabEvent {
    pub url: String,
    pub source_tab_id: String,
}

#[derive(Default)]
pub struct SideBrowserState {
    pub tabs: Mutex<HashMap<String, SideBrowserSnapshot>>,
    pub active_tab_id: Mutex<Option<String>>,
}

/// Sanitizes an arbitrary frontend tab ID into a safe Tauri webview label suffix.
pub fn sanitize_tab_id(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(40)
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

pub fn webview_label_for_tab(tab_id: &str) -> String {
    format!("{SIDE_BROWSER_LABEL_PREFIX}{}", sanitize_tab_id(tab_id))
}

fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for byte in input.as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char);
            }
            b' ' => out.push('+'),
            b => {
                out.push('%');
                out.push_str(&format!("{b:02X}"));
            }
        }
    }
    out
}

/// Normalizes an address-bar input into a safe `http://` or `https://` URL:
/// - Empty input defaults to Google.
/// - Explicit `http://` / `https://` URLs are preserved.
/// - Unsafe schemes (`javascript:`, `file:`, `data:`, `vbscript:`, `about:`, `chrome:`, `edge:`) are rejected.
/// - Bare domains (`github.com`, `docs.rs/tauri`, `localhost:5173`) get `https://` (or `http://` for localhost).
/// - Natural-language queries become a Google search URL.
pub fn normalize_browser_input(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_SIDE_BROWSER_URL.to_string());
    }

    let lower = trimmed.to_ascii_lowercase();
    for blocked in [
        "javascript:",
        "file:",
        "data:",
        "vbscript:",
        "about:",
        "chrome:",
        "edge:",
    ] {
        if lower.starts_with(blocked) {
            return Err("Only http:// and https:// web pages can be opened here.".to_string());
        }
    }

    if lower.starts_with("http://") || lower.starts_with("https://") {
        let parsed = Url::parse(trimmed).map_err(|_| "That web address is not valid.".to_string())?;
        return Ok(parsed.to_string());
    }

    let has_whitespace = trimmed.chars().any(char::is_whitespace);
    if !has_whitespace {
        let host_part = trimmed.split('/').next().unwrap_or("");
        let is_localhost = host_part.eq_ignore_ascii_case("localhost")
            || host_part.to_ascii_lowercase().starts_with("localhost:")
            || host_part.starts_with("127.0.0.1");
        let looks_like_domain = is_localhost
            || (host_part.contains('.')
                && !host_part.starts_with('.')
                && !host_part.ends_with('.')
                && host_part
                    .rsplit('.')
                    .next()
                    .map(|tld| {
                        tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphanumeric() || c == ':')
                    })
                    .unwrap_or(false));

        if looks_like_domain {
            let scheme = if is_localhost { "http://" } else { "https://" };
            let candidate = format!("{scheme}{trimmed}");
            if let Ok(parsed) = Url::parse(&candidate) {
                return Ok(parsed.to_string());
            }
        }
    }

    Ok(format!(
        "https://www.google.com/search?q={}",
        percent_encode_query(trimmed)
    ))
}

/// Identifies OAuth / SSO sign-in popup URLs that should be allowed to open a
/// native popup window rather than opening a side tab.
pub fn is_auth_popup_url(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    let auth_hosts = [
        "accounts.google.com",
        "login.microsoftonline.com",
        "login.live.com",
        "appleid.apple.com",
        "auth0.com",
        "okta.com",
    ];
    if auth_hosts
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")))
    {
        return true;
    }
    path.contains("/oauth") || path.contains("/authorize") || path.contains("/login/oauth")
}

fn clamp_bounds(x: f64, y: f64, width: f64, height: f64) -> Rect {
    let safe_x = if x.is_finite() { x.max(0.0) } else { 0.0 };
    let safe_y = if y.is_finite() { y.max(0.0) } else { 0.0 };
    let safe_w = if width.is_finite() {
        width.max(1.0)
    } else {
        1.0
    };
    let safe_h = if height.is_finite() {
        height.max(1.0)
    } else {
        1.0
    };
    Rect {
        position: LogicalPosition::new(safe_x, safe_y).into(),
        size: LogicalSize::new(safe_w, safe_h).into(),
    }
}

fn emit_state(app: &AppHandle, snapshot: &SideBrowserSnapshot) {
    if let Some(main_webview) = app.get_webview("main") {
        let _ = main_webview.emit(EVENT_SIDE_BROWSER_STATE, snapshot);
    } else {
        let _ = app.emit(EVENT_SIDE_BROWSER_STATE, snapshot);
    }
}

fn emit_new_tab(app: &AppHandle, source_tab_id: &str, url: &str) {
    let payload = SideBrowserNewTabEvent {
        url: url.to_string(),
        source_tab_id: source_tab_id.to_string(),
    };
    if let Some(main_webview) = app.get_webview("main") {
        let _ = main_webview.emit(EVENT_SIDE_BROWSER_NEW_TAB, &payload);
    } else {
        let _ = app.emit(EVENT_SIDE_BROWSER_NEW_TAB, &payload);
    }
}

fn update_tab_snapshot<F>(app: &AppHandle, tab_id: &str, mutate: F) -> SideBrowserSnapshot
where
    F: FnOnce(&mut SideBrowserSnapshot),
{
    let safe_id = sanitize_tab_id(tab_id);
    let next = if let Some(state) = app.try_state::<SideBrowserState>() {
        if let Ok(mut map) = state.tabs.lock() {
            let entry = map
                .entry(safe_id.clone())
                .or_insert_with(|| SideBrowserSnapshot::default_for_tab(&safe_id));
            mutate(entry);
            entry.clone()
        } else {
            SideBrowserSnapshot::default_for_tab(&safe_id)
        }
    } else {
        SideBrowserSnapshot::default_for_tab(&safe_id)
    };
    emit_state(app, &next);
    next
}

fn hide_other_browser_tabs(app: &AppHandle, keep_label: Option<&str>) {
    for (label, webview) in app.webviews() {
        if label.starts_with(SIDE_BROWSER_LABEL_PREFIX) && keep_label != Some(label.as_str()) {
            let _ = webview.hide();
            let suffix = label.trim_start_matches(SIDE_BROWSER_LABEL_PREFIX);
            if let Some(state) = app.try_state::<SideBrowserState>() {
                if let Ok(mut map) = state.tabs.lock() {
                    if let Some(entry) = map.get_mut(suffix) {
                        entry.visible = false;
                    }
                }
            }
        }
    }
}

fn browser_profile_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app
        .path()
        .app_local_data_dir()
        .ok()?
        .join("side-browser-profile");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir)
}

/// Opens (or re-shows/navigates) a specific browser tab's native Chromium Edge
/// WebView2 child webview inside the main window's Side Panel bounds, hiding
/// any other browser tabs so multiple live pages persist independently.
/// Must be called from a background thread (via `spawn_blocking`) on Windows so
/// `Window::add_child` never deadlocks the UI message loop.
pub fn open_or_show_side_browser(
    app: &AppHandle,
    main_window_label: &str,
    tab_id: &str,
    url: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<SideBrowserSnapshot, String> {
    let safe_id = sanitize_tab_id(tab_id);
    let label = webview_label_for_tab(&safe_id);
    let bounds = clamp_bounds(x, y, width, height);

    hide_other_browser_tabs(app, Some(&label));

    if let Some(state) = app.try_state::<SideBrowserState>() {
        if let Ok(mut active) = state.active_tab_id.lock() {
            *active = Some(safe_id.clone());
        }
    }

    if let Some(existing) = app.get_webview(&label) {
        existing
            .set_bounds(bounds)
            .map_err(|err| format!("Failed to position side browser tab: {err}"))?;
        if let Some(raw_url) = url {
            let trimmed = raw_url.trim();
            if !trimmed.is_empty() {
                let normalized = normalize_browser_input(trimmed)?;
                let parsed = Url::parse(&normalized)
                    .map_err(|err| format!("Invalid side browser URL: {err}"))?;
                existing
                    .navigate(parsed)
                    .map_err(|err| format!("Failed to navigate side browser tab: {err}"))?;
                let snap = update_tab_snapshot(app, &safe_id, |s| {
                    s.url = normalized;
                    s.loading = true;
                    s.visible = true;
                });
                let _ = existing.show();
                return Ok(snap);
            }
        }
        existing
            .show()
            .map_err(|err| format!("Failed to show side browser tab: {err}"))?;
        let current_url = existing.url().ok().map(|u| u.to_string());
        return Ok(update_tab_snapshot(app, &safe_id, |s| {
            if let Some(u) = current_url {
                if u.starts_with("http://") || u.starts_with("https://") {
                    s.url = u;
                }
            }
            s.visible = true;
        }));
    }

    let initial_url_str = match url {
        Some(ref raw) if !raw.trim().is_empty() => normalize_browser_input(raw)?,
        _ => DEFAULT_SIDE_BROWSER_URL.to_string(),
    };
    let parsed = Url::parse(&initial_url_str)
        .map_err(|err| format!("Invalid initial browser URL: {err}"))?;

    let main_window = app
        .get_window(main_window_label)
        .ok_or_else(|| "Main desktop window not found.".to_string())?;

    let app_for_nav = app.clone();
    let app_for_load = app.clone();
    let app_for_title = app.clone();
    let app_for_new_win = app.clone();
    let nav_tab_id = safe_id.clone();
    let load_tab_id = safe_id.clone();
    let title_tab_id = safe_id.clone();
    let new_win_tab_id = safe_id.clone();

    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed))
        .on_navigation(move |nav_url| {
            let scheme = nav_url.scheme();
            if scheme != "http" && scheme != "https" && scheme != "about" && scheme != "blob" {
                return false;
            }
            if scheme == "http" || scheme == "https" {
                let next_url = nav_url.to_string();
                let _ = update_tab_snapshot(&app_for_nav, &nav_tab_id, |s| {
                    s.url = next_url;
                });
            }
            true
        })
        .on_page_load(move |_webview, payload| {
            let next_url = payload.url().to_string();
            let is_loading = matches!(payload.event(), PageLoadEvent::Started);
            let _ = update_tab_snapshot(&app_for_load, &load_tab_id, |s| {
                if next_url.starts_with("http://") || next_url.starts_with("https://") {
                    s.url = next_url;
                }
                s.loading = is_loading;
            });
        })
        .on_document_title_changed(move |_webview, title| {
            let trimmed = title.trim().to_string();
            if !trimmed.is_empty() {
                let _ = update_tab_snapshot(&app_for_title, &title_tab_id, |s| {
                    s.title = trimmed;
                });
            }
        })
        .on_new_window(move |target_url, _features| {
            let scheme = target_url.scheme();
            if scheme != "http" && scheme != "https" {
                return NewWindowResponse::Deny;
            }
            if is_auth_popup_url(&target_url) {
                return NewWindowResponse::Allow;
            }
            emit_new_tab(&app_for_new_win, &new_win_tab_id, target_url.as_str());
            NewWindowResponse::Deny
        });

    if let Some(profile_dir) = browser_profile_dir(app) {
        builder = builder.data_directory(profile_dir);
    }

    let pos = LogicalPosition::new(
        if x.is_finite() { x.max(0.0) } else { 0.0 },
        if y.is_finite() { y.max(0.0) } else { 0.0 },
    );
    let size = LogicalSize::new(
        if width.is_finite() {
            width.max(1.0)
        } else {
            1.0
        },
        if height.is_finite() {
            height.max(1.0)
        } else {
            1.0
        },
    );

    main_window
        .add_child(builder, pos, size)
        .map_err(|err| format!("Failed to embed side browser tab: {err}"))?;

    Ok(update_tab_snapshot(app, &safe_id, |s| {
        s.url = initial_url_str;
        s.title = "Browser".to_string();
        s.loading = true;
        s.visible = true;
    }))
}

pub fn update_side_browser_bounds_inner(
    app: &AppHandle,
    tab_id: &str,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let safe_id = sanitize_tab_id(tab_id);
    let label = webview_label_for_tab(&safe_id);
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    if !visible || width < 2.0 || height < 2.0 {
        let _ = webview.hide();
        let _ = update_tab_snapshot(app, &safe_id, |s| {
            s.visible = false;
        });
        return Ok(());
    }
    hide_other_browser_tabs(app, Some(&label));
    webview
        .set_bounds(clamp_bounds(x, y, width, height))
        .map_err(|err| format!("Failed to resize side browser tab: {err}"))?;
    webview
        .show()
        .map_err(|err| format!("Failed to show side browser tab: {err}"))?;
    if let Some(state) = app.try_state::<SideBrowserState>() {
        if let Ok(mut active) = state.active_tab_id.lock() {
            *active = Some(safe_id.clone());
        }
        if let Ok(mut map) = state.tabs.lock() {
            if let Some(entry) = map.get_mut(&safe_id) {
                entry.visible = true;
            }
        }
    }
    Ok(())
}

pub fn navigate_side_browser_inner(
    app: &AppHandle,
    tab_id: &str,
    input: &str,
) -> Result<SideBrowserSnapshot, String> {
    let safe_id = sanitize_tab_id(tab_id);
    let label = webview_label_for_tab(&safe_id);
    let normalized = normalize_browser_input(input)?;
    let parsed = Url::parse(&normalized).map_err(|err| format!("Invalid URL: {err}"))?;
    let webview = app
        .get_webview(&label)
        .ok_or_else(|| "Side browser tab is not open yet.".to_string())?;
    webview
        .navigate(parsed)
        .map_err(|err| format!("Failed to navigate side browser tab: {err}"))?;
    Ok(update_tab_snapshot(app, &safe_id, |s| {
        s.url = normalized;
        s.loading = true;
    }))
}

pub fn side_browser_action_inner(
    app: &AppHandle,
    tab_id: &str,
    action: &str,
) -> Result<(), String> {
    let label = webview_label_for_tab(tab_id);
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    match action {
        "back" => webview
            .eval("window.history.back()")
            .map_err(|err| format!("Failed to go back: {err}")),
        "forward" => webview
            .eval("window.history.forward()")
            .map_err(|err| format!("Failed to go forward: {err}")),
        "reload" => webview
            .reload()
            .map_err(|err| format!("Failed to reload: {err}")),
        "stop" => webview
            .eval("window.stop()")
            .map_err(|err| format!("Failed to stop loading: {err}")),
        other => Err(format!("Unsupported side browser action: {other}")),
    }
}

pub fn hide_side_browser_inner(app: &AppHandle, tab_id: Option<&str>) -> Result<(), String> {
    match tab_id {
        Some(id) if !id.trim().is_empty() => {
            let safe_id = sanitize_tab_id(id);
            let label = webview_label_for_tab(&safe_id);
            if let Some(webview) = app.get_webview(&label) {
                let _ = webview.hide();
            }
            let _ = update_tab_snapshot(app, &safe_id, |s| {
                s.visible = false;
            });
        }
        _ => {
            hide_other_browser_tabs(app, None);
            if let Some(state) = app.try_state::<SideBrowserState>() {
                if let Ok(mut active) = state.active_tab_id.lock() {
                    *active = None;
                }
            }
        }
    }
    Ok(())
}

pub fn close_side_browser_inner(app: &AppHandle, tab_id: Option<&str>) -> Result<(), String> {
    match tab_id {
        Some(id) if !id.trim().is_empty() => {
            let safe_id = sanitize_tab_id(id);
            let label = webview_label_for_tab(&safe_id);
            if let Some(webview) = app.get_webview(&label) {
                let _ = webview.close();
            }
            if let Some(state) = app.try_state::<SideBrowserState>() {
                if let Ok(mut map) = state.tabs.lock() {
                    map.remove(&safe_id);
                }
                if let Ok(mut active) = state.active_tab_id.lock() {
                    if active.as_deref() == Some(safe_id.as_str()) {
                        *active = None;
                    }
                }
            }
        }
        _ => {
            let labels: Vec<String> = app
                .webviews()
                .into_keys()
                .filter(|k| k.starts_with(SIDE_BROWSER_LABEL_PREFIX))
                .collect();
            for label in labels {
                if let Some(wv) = app.get_webview(&label) {
                    let _ = wv.close();
                }
            }
            if let Some(state) = app.try_state::<SideBrowserState>() {
                if let Ok(mut map) = state.tabs.lock() {
                    map.clear();
                }
                if let Ok(mut active) = state.active_tab_id.lock() {
                    *active = None;
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        is_auth_popup_url, normalize_browser_input, sanitize_tab_id, webview_label_for_tab,
        DEFAULT_SIDE_BROWSER_URL,
    };
    use tauri::Url;

    #[test]
    fn sanitizes_tab_ids_for_safe_webview_labels() {
        assert_eq!(sanitize_tab_id("tab-1_abc"), "tab-1_abc");
        assert_eq!(sanitize_tab_id("tab/../../evil"), "tabevil");
        assert_eq!(sanitize_tab_id("   "), "default");
        assert_eq!(webview_label_for_tab("tab-2"), "side-browser-tab-2");
    }

    #[test]
    fn empty_input_defaults_to_google() {
        assert_eq!(
            normalize_browser_input("").unwrap(),
            DEFAULT_SIDE_BROWSER_URL
        );
        assert_eq!(
            normalize_browser_input("   ").unwrap(),
            DEFAULT_SIDE_BROWSER_URL
        );
    }

    #[test]
    fn preserves_explicit_http_and_https_urls() {
        assert_eq!(
            normalize_browser_input("https://github.com/tauri-apps/tauri").unwrap(),
            "https://github.com/tauri-apps/tauri"
        );
        assert_eq!(
            normalize_browser_input("http://localhost:5173/notes").unwrap(),
            "http://localhost:5173/notes"
        );
    }

    #[test]
    fn promotes_bare_domains_and_localhost() {
        assert_eq!(
            normalize_browser_input("github.com").unwrap(),
            "https://github.com/"
        );
        assert_eq!(
            normalize_browser_input("en.wikipedia.org/wiki/Rust").unwrap(),
            "https://en.wikipedia.org/wiki/Rust"
        );
        assert_eq!(
            normalize_browser_input("localhost:3000/docs").unwrap(),
            "http://localhost:3000/docs"
        );
    }

    #[test]
    fn turns_search_queries_into_google_search_urls() {
        assert_eq!(
            normalize_browser_input("spaced repetition fsrs").unwrap(),
            "https://www.google.com/search?q=spaced+repetition+fsrs"
        );
        assert_eq!(
            normalize_browser_input("marginalia").unwrap(),
            "https://www.google.com/search?q=marginalia"
        );
    }

    #[test]
    fn rejects_unsafe_schemes() {
        assert!(normalize_browser_input("javascript:alert(1)").is_err());
        assert!(normalize_browser_input("file:///C:/Windows/win.ini").is_err());
        assert!(normalize_browser_input("data:text/html,<h1>x</h1>").is_err());
        assert!(normalize_browser_input("chrome://settings").is_err());
    }

    #[test]
    fn detects_oauth_popup_urls() {
        assert!(is_auth_popup_url(
            &Url::parse("https://accounts.google.com/o/oauth2/v2/auth?client_id=1").unwrap()
        ));
        assert!(is_auth_popup_url(
            &Url::parse("https://github.com/login/oauth/authorize?client_id=1").unwrap()
        ));
        assert!(!is_auth_popup_url(
            &Url::parse("https://en.wikipedia.org/wiki/Marginalia").unwrap()
        ));
    }
}
