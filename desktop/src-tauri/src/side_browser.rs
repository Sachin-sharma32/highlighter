use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl};

pub const WEBVIEW_SIDE_BROWSER: &str = "side-browser";
pub const EVENT_SIDE_BROWSER_STATE: &str = "desktop://side-browser-state";
pub const DEFAULT_SIDE_BROWSER_URL: &str = "https://www.google.com";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SideBrowserSnapshot {
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub visible: bool,
}

impl Default for SideBrowserSnapshot {
    fn default() -> Self {
        Self {
            url: DEFAULT_SIDE_BROWSER_URL.to_string(),
            title: "Browser".to_string(),
            loading: false,
            visible: false,
        }
    }
}

pub struct SideBrowserState {
    pub snapshot: Mutex<SideBrowserSnapshot>,
}

impl Default for SideBrowserState {
    fn default() -> Self {
        Self {
            snapshot: Mutex::new(SideBrowserSnapshot::default()),
        }
    }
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
/// - Unsafe schemes (`javascript:`, `file:`, `data:`, `vbscript:`, `about:`, `chrome:`) are rejected.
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
                    .map(|tld| tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphanumeric() || c == ':'))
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
/// native popup window rather than hijacking the embedded pane.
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

fn update_snapshot<F>(app: &AppHandle, mutate: F) -> SideBrowserSnapshot
where
    F: FnOnce(&mut SideBrowserSnapshot),
{
    let next = if let Some(state) = app.try_state::<SideBrowserState>() {
        if let Ok(mut guard) = state.snapshot.lock() {
            mutate(&mut guard);
            guard.clone()
        } else {
            SideBrowserSnapshot::default()
        }
    } else {
        SideBrowserSnapshot::default()
    };
    emit_state(app, &next);
    next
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

/// Opens (or re-shows/navigates) the native Chromium Edge WebView2 browser
/// directly inside the main window's Side Panel bounds.
/// Must be called from a background thread (via `spawn_blocking`) on Windows so
/// `Window::add_child` never deadlocks the UI message loop.
pub fn open_or_show_side_browser(
    app: &AppHandle,
    main_window_label: &str,
    url: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<SideBrowserSnapshot, String> {
    let bounds = clamp_bounds(x, y, width, height);

    if let Some(existing) = app.get_webview(WEBVIEW_SIDE_BROWSER) {
        existing
            .set_bounds(bounds)
            .map_err(|err| format!("Failed to position side browser: {err}"))?;
        if let Some(raw_url) = url {
            let trimmed = raw_url.trim();
            if !trimmed.is_empty() {
                let normalized = normalize_browser_input(trimmed)?;
                let parsed = Url::parse(&normalized)
                    .map_err(|err| format!("Invalid side browser URL: {err}"))?;
                existing
                    .navigate(parsed)
                    .map_err(|err| format!("Failed to navigate side browser: {err}"))?;
                let snap = update_snapshot(app, |s| {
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
            .map_err(|err| format!("Failed to show side browser: {err}"))?;
        let current_url = existing.url().ok().map(|u| u.to_string());
        return Ok(update_snapshot(app, |s| {
            if let Some(u) = current_url {
                if !u.is_empty() {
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

    let mut builder = WebviewBuilder::new(WEBVIEW_SIDE_BROWSER, WebviewUrl::External(parsed))
        .on_navigation(move |nav_url| {
            let scheme = nav_url.scheme();
            if scheme != "http" && scheme != "https" && scheme != "about" && scheme != "blob" {
                return false;
            }
            if scheme == "http" || scheme == "https" {
                let next_url = nav_url.to_string();
                let _ = update_snapshot(&app_for_nav, |s| {
                    s.url = next_url;
                });
            }
            true
        })
        .on_page_load(move |_webview, payload| {
            let next_url = payload.url().to_string();
            let is_loading = matches!(payload.event(), PageLoadEvent::Started);
            let _ = update_snapshot(&app_for_load, |s| {
                if next_url.starts_with("http://") || next_url.starts_with("https://") {
                    s.url = next_url;
                }
                s.loading = is_loading;
            });
        })
        .on_document_title_changed(move |_webview, title| {
            let trimmed = title.trim().to_string();
            if !trimmed.is_empty() {
                let _ = update_snapshot(&app_for_title, |s| {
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
            let handle = app_for_new_win.clone();
            let dest = target_url.clone();
            std::thread::spawn(move || {
                if let Some(wv) = handle.get_webview(WEBVIEW_SIDE_BROWSER) {
                    let _ = wv.navigate(dest);
                }
            });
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
        .map_err(|err| format!("Failed to embed side browser: {err}"))?;

    Ok(update_snapshot(app, |s| {
        s.url = initial_url_str;
        s.title = "Browser".to_string();
        s.loading = true;
        s.visible = true;
    }))
}

pub fn update_side_browser_bounds_inner(
    app: &AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let Some(webview) = app.get_webview(WEBVIEW_SIDE_BROWSER) else {
        return Ok(());
    };
    if !visible || width < 2.0 || height < 2.0 {
        let _ = webview.hide();
        let _ = update_snapshot(app, |s| {
            s.visible = false;
        });
        return Ok(());
    }
    webview
        .set_bounds(clamp_bounds(x, y, width, height))
        .map_err(|err| format!("Failed to resize side browser: {err}"))?;
    webview
        .show()
        .map_err(|err| format!("Failed to show side browser: {err}"))?;
    if let Some(state) = app.try_state::<SideBrowserState>() {
        if let Ok(mut guard) = state.snapshot.lock() {
            guard.visible = true;
        }
    }
    Ok(())
}

pub fn navigate_side_browser_inner(
    app: &AppHandle,
    input: &str,
) -> Result<SideBrowserSnapshot, String> {
    let normalized = normalize_browser_input(input)?;
    let parsed = Url::parse(&normalized).map_err(|err| format!("Invalid URL: {err}"))?;
    let webview = app
        .get_webview(WEBVIEW_SIDE_BROWSER)
        .ok_or_else(|| "Side browser is not open yet.".to_string())?;
    webview
        .navigate(parsed)
        .map_err(|err| format!("Failed to navigate side browser: {err}"))?;
    Ok(update_snapshot(app, |s| {
        s.url = normalized;
        s.loading = true;
    }))
}

pub fn side_browser_action_inner(app: &AppHandle, action: &str) -> Result<(), String> {
    let Some(webview) = app.get_webview(WEBVIEW_SIDE_BROWSER) else {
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

pub fn hide_side_browser_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(webview) = app.get_webview(WEBVIEW_SIDE_BROWSER) {
        let _ = webview.hide();
    }
    let _ = update_snapshot(app, |s| {
        s.visible = false;
    });
    Ok(())
}

pub fn close_side_browser_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(webview) = app.get_webview(WEBVIEW_SIDE_BROWSER) {
        let _ = webview.close();
    }
    let _ = update_snapshot(app, |s| {
        *s = SideBrowserSnapshot::default();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{is_auth_popup_url, normalize_browser_input, DEFAULT_SIDE_BROWSER_URL};
    use tauri::Url;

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
