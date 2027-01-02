mod books;
mod capture;
mod flashcards;
mod hardware;
mod local_ai;
mod local_mcp;
mod local_tts;
mod os_status;
mod shortcuts;
mod side_browser;
mod storage;
mod windows_shell;

use books::{
    extract_book_paths_from_args, load_watch_config, normalize_watch_key, pick_folder_native,
    queue_open_book_paths, read_local_book_file as read_book_file_inner, run_watch_scan,
    save_watch_config, start_watch_folder_thread, status_from_state, BookWatchStatus, BooksState,
    LocalBookFilePayload, WatchedBookCandidate, EVENT_WATCHED_BOOKS_FOUND,
};
use capture::{
    capture_foreground_app, capture_selected_text, capture_virtual_screen, crop_bgra,
    encode_bgra_to_png_data_url, now_epoch_ms, run_windows_ocr, CachedScreenshot, CapturePayload,
    ForegroundAppInfo, SnipPreview,
};
use flashcards::{
    cache_remote_media_entries, clear_media_cache_dir, compute_media_cache_stats,
    extract_apkg_paths_from_args, media_cache_dir, queue_open_apkg_paths,
    read_cached_media_from_dir, read_local_apkg_file_inner, CachedMediaItem,
    FlashcardMediaCacheStats, FlashcardsState, LocalApkgFilePayload, MediaCacheFetchEntry,
};
use hardware::{detect_system_hardware, SystemHardware};
use local_ai::{
    ask_local_ai_inner, probe_all_local_ai, LocalAiAnswer, LocalAiChatMessage,
    LocalAiProviderProbe,
};
use local_mcp::{
    load_local_mcp_config, mcp_status_from_state, save_local_mcp_config, start_local_mcp_server,
    stop_local_mcp_server, LocalMcpConfig, LocalMcpState, LocalMcpStatus, DEFAULT_LOCAL_MCP_PORT,
};
use local_tts::{
    cancel_local_tts_install_inner, get_local_tts_catalog_inner, install_local_tts_model_inner,
    pick_reference_audio_native, stop_all_servers, synthesize_local_tts_inner,
    uninstall_local_tts_model_inner, LocalTtsAudioResult, LocalTtsCatalogResponse, LocalTtsState,
};
use os_status::{
    compute_anchored_hud_origin, compute_bottom_right_origin, compute_top_center_origin,
    focus_hud_dimensions, hide_window_native, show_window_no_activate, PhysicalRectPx,
};
use serde::Serialize;
use shortcuts::{
    load_persisted_shortcuts, parse_desktop_shortcuts, save_persisted_shortcuts, DesktopShortcuts,
};
use side_browser::{
    close_side_browser_inner, hide_side_browser_inner, navigate_side_browser_inner,
    open_or_show_side_browser, sanitize_tab_id, side_browser_action_inner,
    update_side_browser_bounds_inner, SideBrowserSnapshot, SideBrowserState,
};
use storage::{
    default_backup_dir, enqueue_outbox_item, export_snapshot_to_vault, list_backups_in_dir,
    list_mirror_items_by_kind, list_outbox_items, load_storage_config, mirror_db_path,
    pick_directory_native, read_mirror_stats, remove_outbox_item, save_storage_config,
    search_mirror_db, sync_snapshot_to_db, write_local_backup_file, LocalBackupEntry,
    OfflineLibrarySnapshot, OfflineMirrorStats, OfflineOutboxItem, OfflineSearchHit,
    OfflineStorageStatus, StorageConfig, VaultExportResult,
};
use windows_shell::{
    extract_deep_link_from_args, get_chrome_profiles_info, launch_chrome_with_profile,
    register_marginalia_url_protocol, register_windows_jump_list, ChromeLaunchResult,
    ChromeProfilesResponse, DeepLinkAction,
};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

const TRAY_ID: &str = "marginalia-tray";
const MENU_SHOW_ID: &str = "tray_show";
const MENU_FOCUS_HUD_ID: &str = "tray_focus_hud";
const MENU_MICRO_REVIEW_ID: &str = "tray_micro_review";
const MENU_BUNNY_ID: &str = "tray_bunny";
const MENU_SPOTLIGHT_ID: &str = "tray_spotlight";
const MENU_SNIP_OCR_ID: &str = "tray_snip_ocr";
const MENU_HIDE_ID: &str = "tray_hide";
const MENU_CHECK_UPDATES_ID: &str = "tray_check_updates";
const MENU_QUIT_ID: &str = "tray_quit";

const WINDOW_MAIN: &str = "main";
const WINDOW_QUICK_CAPTURE: &str = "quick-capture";
const WINDOW_SPOTLIGHT: &str = "spotlight";
const WINDOW_SNIP_OVERLAY: &str = "snip-overlay";
const WINDOW_FOCUS_HUD: &str = "focus-hud";
const WINDOW_BUNNY_OVERLAY: &str = "bunny-overlay";
const WINDOW_MICRO_REVIEW: &str = "micro-review";

const EVENT_WINDOW_MAXIMIZED: &str = "desktop://window-maximized";
const EVENT_UPDATE_PROGRESS: &str = "desktop://update-progress";
const EVENT_CHECK_UPDATES: &str = "desktop://check-updates";
const EVENT_CAPTURE_PAYLOAD: &str = "desktop://capture-payload";
const EVENT_SNIP_READY: &str = "desktop://snip-ready";
const EVENT_SPOTLIGHT_OPENED: &str = "desktop://spotlight-opened";
const EVENT_NAVIGATE: &str = "desktop://navigate";
const EVENT_SHORTCUTS_UPDATED: &str = "desktop://shortcuts-updated";
const EVENT_BUNNY_SUMMON: &str = "desktop://bunny-summon";
const EVENT_BUNNY_DISMISSED: &str = "desktop://bunny-dismissed";
const EVENT_HUD_RESET_MODE: &str = "desktop://hud-reset-mode";
const EVENT_MICRO_REVIEW_OPENED: &str = "desktop://micro-review-opened";

const BUNNY_WIDTH_LOGICAL: f64 = 408.0;
const BUNNY_DEFAULT_HEIGHT_LOGICAL: f64 = 260.0;
const BUNNY_MIN_HEIGHT_LOGICAL: f64 = 220.0;
const BUNNY_MAX_HEIGHT_LOGICAL: f64 = 560.0;
// Overlay has 36px bottom transparent shadow gutter -> 60 + 36 = 96px above taskbar
// matching `bottom-24` (96px) on the website & desktop main window.
const BUNNY_BOTTOM_MARGIN_LOGICAL: f64 = 60.0;
const HUD_MARGIN_TOP_LOGICAL: f64 = 12.0;
const MICRO_REVIEW_WIDTH_LOGICAL: f64 = 480.0;
const MICRO_REVIEW_HEIGHT_LOGICAL: f64 = 520.0;

#[derive(Default)]
struct CaptureState {
    pending_capture: Mutex<Option<CapturePayload>>,
    cached_screenshot: Mutex<Option<CachedScreenshot>>,
}

struct FocusHudState {
    auto_show_enabled: AtomicBool,
    /// True while a Pomodoro session is active (`running` or `paused`); false when `idle` / reset.
    timer_active: AtomicBool,
    auto_shown: AtomicBool,
    /// Set when the user explicitly dismisses the floating pill (`×` or toggle off)
    /// or resets the Pomodoro timer. Persists across main-window focus/blur until
    /// re-armed (starting a Pomodoro or manually opening Focus HUD from the tray).
    user_dismissed: AtomicBool,
    ready: AtomicBool,
    pending_reveal: AtomicBool,
    pending_activate: AtomicBool,
    transition_seq: AtomicU64,
}

impl Default for FocusHudState {
    fn default() -> Self {
        Self {
            auto_show_enabled: AtomicBool::new(true),
            timer_active: AtomicBool::new(false),
            auto_shown: AtomicBool::new(false),
            user_dismissed: AtomicBool::new(false),
            ready: AtomicBool::new(false),
            pending_reveal: AtomicBool::new(false),
            pending_activate: AtomicBool::new(false),
            transition_seq: AtomicU64::new(0),
        }
    }
}

/// Pure gating helper: auto-show the floating Pomodoro pill only when the user
/// has auto-show enabled, a Pomodoro session is active (not reset/idle), and
/// the user hasn't dismissed it.
pub fn should_auto_show_focus_hud(
    auto_show_enabled: bool,
    timer_active: bool,
    user_dismissed: bool,
) -> bool {
    auto_show_enabled && timer_active && !user_dismissed
}

struct BunnyOverlayState {
    ready: AtomicBool,
    pending_reveal: AtomicBool,
    pending_reason: Mutex<String>,
    height_logical: Mutex<f64>,
}

impl Default for BunnyOverlayState {
    fn default() -> Self {
        Self {
            ready: AtomicBool::new(false),
            pending_reveal: AtomicBool::new(false),
            pending_reason: Mutex::new("reminder".to_string()),
            height_logical: Mutex::new(BUNNY_DEFAULT_HEIGHT_LOGICAL),
        }
    }
}

pub fn clamp_bunny_overlay_height(height: f64) -> f64 {
    if !height.is_finite() {
        return BUNNY_DEFAULT_HEIGHT_LOGICAL;
    }
    height.clamp(BUNNY_MIN_HEIGHT_LOGICAL, BUNNY_MAX_HEIGHT_LOGICAL)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MicroReviewOpenPayload {
    deck_id: Option<String>,
    reason: String,
}

struct MicroReviewState {
    ready: AtomicBool,
    pending_reveal: AtomicBool,
    pending_activate: AtomicBool,
    pending_payload: Mutex<MicroReviewOpenPayload>,
}

impl Default for MicroReviewState {
    fn default() -> Self {
        Self {
            ready: AtomicBool::new(false),
            pending_reveal: AtomicBool::new(false),
            pending_activate: AtomicBool::new(true),
            pending_payload: Mutex::new(MicroReviewOpenPayload {
                deck_id: None,
                reason: "manual".to_string(),
            }),
        }
    }
}

#[derive(Default)]
struct DeepLinkState {
    pending_route: Mutex<Option<String>>,
}

struct ShortcutsState {
    current: Mutex<DesktopShortcuts>,
}

impl Default for ShortcutsState {
    fn default() -> Self {
        Self {
            current: Mutex::new(DesktopShortcuts::default()),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    pub platform: &'static str,
    pub arch: &'static str,
    pub version: String,
    pub is_dev: bool,
    pub always_on_top: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateInfo {
    pub current_version: String,
    pub version: String,
    pub notes: Option<String>,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
}

const PROD_DASHBOARD_HOST: &str = "highlighter-web-gdqs.vercel.app";

/// Validates that an external URL uses an explicit `http://` or `https://` scheme.
pub fn is_allowed_external_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

/// Validates that an internal dashboard navigation path is a safe relative route.
pub fn is_safe_app_route(path: &str) -> bool {
    let trimmed = path.trim();
    trimmed.starts_with('/') && !trimmed.starts_with("//")
}

/// Intercepts the Convex/Google OAuth redirect to the hosted web dashboard and
/// bounces the `?code=...` exchange back into the local Tauri WebView origin so
/// `@convex-dev/auth` pairs it with the PKCE verifier stored locally.
pub fn extract_oauth_callback_redirect(url: &tauri::Url, is_dev: bool) -> Option<String> {
    if url.host_str() != Some(PROD_DASHBOARD_HOST) {
        return None;
    }
    let has_code = url
        .query_pairs()
        .any(|(k, v)| k == "code" && !v.trim().is_empty());
    if !has_code {
        return None;
    }
    let query = url.query()?;
    let local_base = if is_dev {
        "http://localhost:5173/signin"
    } else {
        "http://tauri.localhost/signin"
    };
    Some(format!("{local_base}?{query}"))
}

fn reveal_main_window(app: &AppHandle) {
    if let Some(window) = app.get_window(WINDOW_MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_window(WINDOW_MAIN) {
        let _ = window.hide();
    }
}

fn open_or_focus_quick_capture(app: &AppHandle, payload: CapturePayload) -> Result<(), String> {
    if let Some(state) = app.try_state::<CaptureState>() {
        if let Ok(mut guard) = state.pending_capture.lock() {
            *guard = Some(payload.clone());
        }
    }

    if let Some(window) = app.get_webview_window(WINDOW_QUICK_CAPTURE) {
        let _ = window.center();
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(EVENT_CAPTURE_PAYLOAD, &payload);
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_QUICK_CAPTURE,
        WebviewUrl::App("desktop/capture".into()),
    )
    .title("Marginalia Quick Capture")
    .inner_size(560.0, 460.0)
    .min_inner_size(460.0, 360.0)
    .center()
    .resizable(true)
    .decorations(false)
    .shadow(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .build()
    .map_err(|err| format!("Failed to open Quick Capture window: {err}"))?;

    let win_for_close = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_for_close.hide();
        }
    });

    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit(EVENT_CAPTURE_PAYLOAD, &payload);
    Ok(())
}

fn toggle_spotlight_window(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(WINDOW_SPOTLIGHT) {
        if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
            let _ = window.hide();
            return Ok(());
        }
        let _ = window.center();
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(EVENT_SPOTLIGHT_OPENED, ());
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_SPOTLIGHT,
        WebviewUrl::App("desktop/spotlight".into()),
    )
    .title("Marginalia Spotlight")
    .inner_size(640.0, 480.0)
    .min_inner_size(520.0, 380.0)
    .center()
    .resizable(false)
    .decorations(false)
    .shadow(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .build()
    .map_err(|err| format!("Failed to open Spotlight window: {err}"))?;

    let win_for_events = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = win_for_events.hide();
        }
        WindowEvent::Focused(false) => {
            let _ = win_for_events.hide();
        }
        _ => {}
    });

    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit(EVENT_SPOTLIGHT_OPENED, ());
    Ok(())
}

fn launch_screen_snip_flow(app: &AppHandle) -> Result<(), String> {
    // Hide our own overlay windows briefly so they don't obstruct the screenshot
    if let Some(w) = app.get_webview_window(WINDOW_SPOTLIGHT) {
        let _ = w.hide();
    }
    if let Some(w) = app.get_webview_window(WINDOW_QUICK_CAPTURE) {
        let _ = w.hide();
    }
    if let Some(w) = app.get_webview_window(WINDOW_SNIP_OVERLAY) {
        let _ = w.hide();
    }

    let source = capture_foreground_app();
    let screenshot = capture_virtual_screen(source)?;
    let preview = SnipPreview {
        image_data_url: encode_bgra_to_png_data_url(
            &screenshot.bgra,
            screenshot.width,
            screenshot.height,
        )?,
        screen_x: screenshot.screen_x,
        screen_y: screenshot.screen_y,
        width: screenshot.width,
        height: screenshot.height,
        source: screenshot.source.clone(),
    };

    let sx = screenshot.screen_x;
    let sy = screenshot.screen_y;
    let sw = screenshot.width;
    let sh = screenshot.height;

    if let Some(state) = app.try_state::<CaptureState>() {
        if let Ok(mut guard) = state.cached_screenshot.lock() {
            *guard = Some(screenshot);
        }
    }

    if let Some(window) = app.get_webview_window(WINDOW_SNIP_OVERLAY) {
        let _ = window.set_position(PhysicalPosition::new(sx, sy));
        let _ = window.set_size(PhysicalSize::new(sw, sh));
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(EVENT_SNIP_READY, &preview);
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_SNIP_OVERLAY,
        WebviewUrl::App("desktop/snip".into()),
    )
    .title("Marginalia Screen Snip OCR")
    .decorations(false)
    .shadow(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    .map_err(|err| format!("Failed to open Screen Snip overlay: {err}"))?;

    let _ = window.set_position(PhysicalPosition::new(sx, sy));
    let _ = window.set_size(PhysicalSize::new(sw, sh));

    let win_for_close = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_for_close.hide();
        }
    });

    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit(EVENT_SNIP_READY, &preview);
    Ok(())
}

fn trigger_selection_capture_flow(app: AppHandle) {
    // Run on a worker thread so Win32 SendInput + clipboard wait and WebviewWindowBuilder
    // never block or deadlock the Windows WebView2 main message loop.
    std::thread::spawn(move || {
        let source = capture_foreground_app();
        let text = capture_selected_text();
        let payload = CapturePayload {
            mode: "highlight".to_string(),
            text,
            source,
            captured_at: now_epoch_ms(),
        };
        if let Err(err) = open_or_focus_quick_capture(&app, payload) {
            eprintln!("[marginalia] quick capture error: {err}");
        }
    });
}

fn spawn_screen_snip_flow(app: AppHandle) {
    // Must run off the main UI thread: WebviewWindowBuilder::build() dispatches to the
    // main event loop and deadlocks on Windows if called from a main-thread callback.
    std::thread::spawn(move || {
        if let Err(err) = launch_screen_snip_flow(&app) {
            eprintln!("[marginalia] screen snip error: {err}");
        }
    });
}

fn spawn_spotlight_flow(app: AppHandle) {
    // Must run off the main UI thread to avoid WebviewWindowBuilder deadlock on Windows.
    std::thread::spawn(move || {
        if let Err(err) = toggle_spotlight_window(&app) {
            eprintln!("[marginalia] spotlight error: {err}");
        }
    });
}

fn monitor_work_area_px(app: &AppHandle, window: &WebviewWindow) -> Option<(PhysicalRectPx, f64)> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| {
            app.get_window(WINDOW_MAIN)
                .and_then(|main| main.current_monitor().ok().flatten())
        })
        .or_else(|| window.primary_monitor().ok().flatten())?;

    let scale = monitor.scale_factor();
    let work_area = monitor.work_area();
    Some((
        PhysicalRectPx {
            x: work_area.position.x,
            y: work_area.position.y,
            width: work_area.size.width as i32,
            height: work_area.size.height as i32,
        },
        scale,
    ))
}

fn position_window_top_center(
    app: &AppHandle,
    window: &WebviewWindow,
    width_logical: f64,
    margin_top_logical: f64,
) {
    if let Some((area, scale)) = monitor_work_area_px(app, window) {
        let win_w = window
            .outer_size()
            .ok()
            .filter(|s| s.width > 0)
            .map(|s| s.width as i32)
            .unwrap_or_else(|| (width_logical * scale).round() as i32);
        let mt = (margin_top_logical * scale).round() as i32;
        let (x, y) = compute_top_center_origin(area, win_w, mt);
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

fn position_bunny_right_edge(
    app: &AppHandle,
    window: &WebviewWindow,
    height_logical_override: Option<f64>,
) {
    if let Some((area, scale)) = monitor_work_area_px(app, window) {
        let win_w = (BUNNY_WIDTH_LOGICAL * scale).round() as i32;
        let logical_h = height_logical_override.unwrap_or_else(|| {
            app.try_state::<BunnyOverlayState>()
                .and_then(|s| s.height_logical.lock().ok().map(|g| *g))
                .unwrap_or(BUNNY_DEFAULT_HEIGHT_LOGICAL)
        });
        let win_h = (clamp_bunny_overlay_height(logical_h) * scale).round() as i32;
        let margin_bottom_px = (BUNNY_BOTTOM_MARGIN_LOGICAL * scale).round() as i32;
        let (x, y) = compute_bottom_right_origin(area, win_w, win_h, 0, margin_bottom_px);
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

fn is_aux_overlay_focused(app: &AppHandle) -> bool {
    for label in [
        WINDOW_FOCUS_HUD,
        WINDOW_SPOTLIGHT,
        WINDOW_QUICK_CAPTURE,
        WINDOW_SNIP_OVERLAY,
        WINDOW_BUNNY_OVERLAY,
        WINDOW_MICRO_REVIEW,
    ] {
        if let Some(w) = app.get_webview_window(label) {
            if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) {
                return true;
            }
        }
    }
    false
}

fn is_capture_overlay_visible(app: &AppHandle) -> bool {
    for label in [WINDOW_SPOTLIGHT, WINDOW_QUICK_CAPTURE, WINDOW_SNIP_OVERLAY] {
        if let Some(w) = app.get_webview_window(label) {
            if w.is_visible().unwrap_or(false) {
                return true;
            }
        }
    }
    false
}

fn ensure_focus_hud_window(app: &AppHandle) -> Result<(WebviewWindow, bool), String> {
    if let Some(window) = app.get_webview_window(WINDOW_FOCUS_HUD) {
        return Ok((window, false));
    }

    let (pill_w, pill_h) = focus_hud_dimensions("pill");
    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_FOCUS_HUD,
        WebviewUrl::App("desktop/hud".into()),
    )
    .title("Marginalia Focus HUD")
    .inner_size(pill_w, pill_h)
    .min_inner_size(84.0, 32.0)
    .resizable(false)
    .decorations(false)
    .shadow(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|err| format!("Failed to open Focus HUD window: {err}"))?;

    position_window_top_center(app, &window, pill_w, HUD_MARGIN_TOP_LOGICAL);

    let win_for_close = window.clone();
    let app_for_close = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            hide_window_native(&win_for_close);
            if let Some(state) = app_for_close.try_state::<FocusHudState>() {
                state.transition_seq.fetch_add(1, Ordering::SeqCst);
                state.auto_shown.store(false, Ordering::SeqCst);
                state.pending_reveal.store(false, Ordering::SeqCst);
                state.user_dismissed.store(true, Ordering::SeqCst);
            }
        }
    });

    Ok((window, true))
}

fn reveal_focus_hud_now(app: &AppHandle, window: &WebviewWindow, activate: bool) {
    let (pill_w, _) = focus_hud_dimensions("pill");
    position_window_top_center(app, window, pill_w, HUD_MARGIN_TOP_LOGICAL);
    if activate {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        show_window_no_activate(window);
    }
    position_window_top_center(app, window, pill_w, HUD_MARGIN_TOP_LOGICAL);
}

fn show_focus_hud_window(
    app: &AppHandle,
    activate: bool,
    reset_to_pill: bool,
) -> Result<(), String> {
    let (window, created) = ensure_focus_hud_window(app)?;
    let (pill_w, pill_h) = focus_hud_dimensions("pill");

    if reset_to_pill || created {
        let _ = window.set_size(LogicalSize::new(pill_w, pill_h));
        let _ = window.emit(EVENT_HUD_RESET_MODE, "pill");
        position_window_top_center(app, &window, pill_w, HUD_MARGIN_TOP_LOGICAL);
    }

    let is_ready = app
        .try_state::<FocusHudState>()
        .map(|s| s.ready.load(Ordering::SeqCst))
        .unwrap_or(false);

    if !is_ready {
        // Defer showing until Convex data finishes loading so "Loading..." never flashes.
        if let Some(state) = app.try_state::<FocusHudState>() {
            state.pending_activate.store(activate, Ordering::SeqCst);
            state.pending_reveal.store(true, Ordering::SeqCst);
        }
        return Ok(());
    }

    if let Some(state) = app.try_state::<FocusHudState>() {
        state.pending_reveal.store(false, Ordering::SeqCst);
    }
    reveal_focus_hud_now(app, &window, activate);
    Ok(())
}

fn schedule_auto_focus_hud(app: AppHandle, from_hide_to_tray: bool) {
    let Some(state) = app.try_state::<FocusHudState>() else {
        return;
    };
    if !should_auto_show_focus_hud(
        state.auto_show_enabled.load(Ordering::SeqCst),
        state.timer_active.load(Ordering::SeqCst),
        state.user_dismissed.load(Ordering::SeqCst),
    ) {
        return;
    }
    let seq = state.transition_seq.fetch_add(1, Ordering::SeqCst) + 1;

    std::thread::spawn(move || {
        let delay_ms = if from_hide_to_tray { 40 } else { 180 };
        std::thread::sleep(Duration::from_millis(delay_ms));

        let Some(state) = app.try_state::<FocusHudState>() else {
            return;
        };
        if state.transition_seq.load(Ordering::SeqCst) != seq {
            return;
        }
        if !should_auto_show_focus_hud(
            state.auto_show_enabled.load(Ordering::SeqCst),
            state.timer_active.load(Ordering::SeqCst),
            state.user_dismissed.load(Ordering::SeqCst),
        ) {
            return;
        }

        if let Some(main) = app.get_window(WINDOW_MAIN) {
            let main_visible = main.is_visible().unwrap_or(false);
            let main_minimized = main.is_minimized().unwrap_or(false);
            let main_focused = main.is_focused().unwrap_or(false);
            if main_visible && !main_minimized && main_focused {
                return;
            }
        }

        if !from_hide_to_tray && (is_aux_overlay_focused(&app) || is_capture_overlay_visible(&app)) {
            return;
        }

        // Preserve an already-visible HUD (don't collapse if the user expanded it)
        if let Some(hud) = app.get_webview_window(WINDOW_FOCUS_HUD) {
            if hud.is_visible().unwrap_or(false) {
                return;
            }
        }

        if let Err(err) = show_focus_hud_window(&app, false, true) {
            eprintln!("[marginalia] auto focus HUD error: {err}");
        } else {
            state.auto_shown.store(true, Ordering::SeqCst);
        }
    });
}

fn handle_main_window_focused(app: &AppHandle) {
    if let Some(state) = app.try_state::<FocusHudState>() {
        state.transition_seq.fetch_add(1, Ordering::SeqCst);
        state.pending_reveal.store(false, Ordering::SeqCst);
        if state.auto_shown.swap(false, Ordering::SeqCst) {
            if let Some(hud) = app.get_webview_window(WINDOW_FOCUS_HUD) {
                hide_window_native(&hud);
            }
        }
    }
}

fn toggle_focus_hud_window(app: &AppHandle) -> Result<bool, String> {
    if let Some(window) = app.get_webview_window(WINDOW_FOCUS_HUD) {
        if window.is_visible().unwrap_or(false) {
            hide_window_native(&window);
            if let Some(state) = app.try_state::<FocusHudState>() {
                state.transition_seq.fetch_add(1, Ordering::SeqCst);
                state.auto_shown.store(false, Ordering::SeqCst);
                state.pending_reveal.store(false, Ordering::SeqCst);
                state.user_dismissed.store(true, Ordering::SeqCst);
            }
            return Ok(false);
        }
    }

    if let Some(state) = app.try_state::<FocusHudState>() {
        state.auto_shown.store(false, Ordering::SeqCst);
        state.user_dismissed.store(false, Ordering::SeqCst);
    }
    show_focus_hud_window(app, true, true)?;
    Ok(true)
}

fn emit_bunny_dismissed_to_main(app: &AppHandle) {
    if let Some(main_webview) = app.get_webview(WINDOW_MAIN) {
        let _ = main_webview.emit(EVENT_BUNNY_DISMISSED, ());
    }
}

fn reveal_bunny_now(app: &AppHandle, window: &WebviewWindow) {
    // Ensure main window never shows a second in-app bunny concurrently.
    emit_bunny_dismissed_to_main(app);
    let height_logical = app
        .try_state::<BunnyOverlayState>()
        .and_then(|s| s.height_logical.lock().ok().map(|g| *g))
        .unwrap_or(BUNNY_DEFAULT_HEIGHT_LOGICAL);
    let clamped = clamp_bunny_overlay_height(height_logical);
    let _ = window.set_size(LogicalSize::new(BUNNY_WIDTH_LOGICAL, clamped));
    position_bunny_right_edge(app, window, Some(clamped));
    show_window_no_activate(window);
    position_bunny_right_edge(app, window, Some(clamped));
}

fn show_bunny_overlay_window(app: &AppHandle, reason: String) -> Result<(), String> {
    emit_bunny_dismissed_to_main(app);
    if let Some(state) = app.try_state::<BunnyOverlayState>() {
        if let Ok(mut guard) = state.pending_reason.lock() {
            *guard = reason.clone();
        }
        state.pending_reveal.store(true, Ordering::SeqCst);
    }

    if let Some(window) = app.get_webview_window(WINDOW_BUNNY_OVERLAY) {
        let is_ready = app
            .try_state::<BunnyOverlayState>()
            .map(|s| s.ready.load(Ordering::SeqCst))
            .unwrap_or(false);
        if is_ready {
            // Let the overlay load the fresh reminder, measure & resize to fit
            // multiline content, and then call `reveal_overlay_window`.
            let _ = window.emit(EVENT_BUNNY_SUMMON, &reason);
        }
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_BUNNY_OVERLAY,
        WebviewUrl::App("desktop/bunny".into()),
    )
    .title("Marginalia Margin Bunny")
    .inner_size(BUNNY_WIDTH_LOGICAL, BUNNY_DEFAULT_HEIGHT_LOGICAL)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|err| format!("Failed to open Margin Bunny overlay: {err}"))?;

    position_bunny_right_edge(app, &window, Some(BUNNY_DEFAULT_HEIGHT_LOGICAL));

    let win_for_close = window.clone();
    let app_for_close = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Some(state) = app_for_close.try_state::<BunnyOverlayState>() {
                state.pending_reveal.store(false, Ordering::SeqCst);
            }
            hide_window_native(&win_for_close);
        }
    });

    Ok(())
}

fn spawn_focus_hud_toggle(app: AppHandle) {
    std::thread::spawn(move || {
        if let Err(err) = toggle_focus_hud_window(&app) {
            eprintln!("[marginalia] focus HUD error: {err}");
        }
    });
}

fn reveal_micro_review_now(
    app: &AppHandle,
    window: &WebviewWindow,
    activate: bool,
    payload: &MicroReviewOpenPayload,
) {
    if activate {
        let _ = window.center();
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        if let Some((area, scale)) = monitor_work_area_px(app, window) {
            let win_w = window
                .outer_size()
                .ok()
                .filter(|s| s.width > 0)
                .map(|s| s.width as i32)
                .unwrap_or_else(|| (MICRO_REVIEW_WIDTH_LOGICAL * scale).round() as i32);
            let win_h = window
                .outer_size()
                .ok()
                .filter(|s| s.height > 0)
                .map(|s| s.height as i32)
                .unwrap_or_else(|| (MICRO_REVIEW_HEIGHT_LOGICAL * scale).round() as i32);
            let margin = (18.0 * scale).round() as i32;
            let (x, y) = compute_bottom_right_origin(area, win_w, win_h, margin, margin);
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
        show_window_no_activate(window);
    }
    let _ = window.emit(EVENT_MICRO_REVIEW_OPENED, payload);
}

fn open_micro_review_window(
    app: &AppHandle,
    deck_id: Option<String>,
    reason: String,
    activate: bool,
    toggle_if_visible: bool,
) -> Result<bool, String> {
    if toggle_if_visible {
        if let Some(window) = app.get_webview_window(WINDOW_MICRO_REVIEW) {
            if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
                if let Some(state) = app.try_state::<MicroReviewState>() {
                    state.pending_reveal.store(false, Ordering::SeqCst);
                }
                hide_window_native(&window);
                return Ok(false);
            }
        }
    }

    let payload = MicroReviewOpenPayload { deck_id, reason };
    if let Some(state) = app.try_state::<MicroReviewState>() {
        if let Ok(mut guard) = state.pending_payload.lock() {
            *guard = payload.clone();
        }
        state.pending_activate.store(activate, Ordering::SeqCst);
    }

    if let Some(window) = app.get_webview_window(WINDOW_MICRO_REVIEW) {
        let is_ready = app
            .try_state::<MicroReviewState>()
            .map(|s| s.ready.load(Ordering::SeqCst))
            .unwrap_or(false);
        if !is_ready {
            if let Some(state) = app.try_state::<MicroReviewState>() {
                state.pending_reveal.store(true, Ordering::SeqCst);
            }
            return Ok(true);
        }
        if let Some(state) = app.try_state::<MicroReviewState>() {
            state.pending_reveal.store(false, Ordering::SeqCst);
        }
        reveal_micro_review_now(app, &window, activate, &payload);
        return Ok(true);
    }

    if let Some(state) = app.try_state::<MicroReviewState>() {
        state.pending_reveal.store(true, Ordering::SeqCst);
    }

    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_MICRO_REVIEW,
        WebviewUrl::App("desktop/micro-review".into()),
    )
    .title("Marginalia Micro-Review")
    .inner_size(MICRO_REVIEW_WIDTH_LOGICAL, MICRO_REVIEW_HEIGHT_LOGICAL)
    .min_inner_size(380.0, 400.0)
    .center()
    .resizable(true)
    .decorations(false)
    .shadow(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|err| format!("Failed to open Micro-Review window: {err}"))?;

    let win_for_close = window.clone();
    let app_for_close = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Some(state) = app_for_close.try_state::<MicroReviewState>() {
                state.pending_reveal.store(false, Ordering::SeqCst);
            }
            hide_window_native(&win_for_close);
        }
    });

    Ok(true)
}

fn spawn_micro_review_toggle(app: AppHandle) {
    std::thread::spawn(move || {
        if let Err(err) =
            open_micro_review_window(&app, None, "manual".to_string(), true, true)
        {
            eprintln!("[marginalia] micro-review error: {err}");
        }
    });
}

fn spawn_bunny_overlay(app: AppHandle, reason: String) {
    std::thread::spawn(move || {
        if let Err(err) = show_bunny_overlay_window(&app, reason) {
            eprintln!("[marginalia] bunny overlay error: {err}");
        }
    });
}

fn dispatch_deep_link_action(app: &AppHandle, action: DeepLinkAction, is_cold_launch: bool) {
    match action {
        DeepLinkAction::Navigate { path } => {
            if !is_safe_app_route(&path) {
                return;
            }
            if is_cold_launch {
                if let Some(state) = app.try_state::<DeepLinkState>() {
                    if let Ok(mut guard) = state.pending_route.lock() {
                        *guard = Some(path);
                    }
                }
            } else {
                reveal_main_window(app);
                if let Some(main) = app.get_webview(WINDOW_MAIN) {
                    let _ = main.emit(EVENT_NAVIGATE, path);
                }
            }
        }
        DeepLinkAction::Spotlight => {
            spawn_spotlight_flow(app.clone());
        }
        DeepLinkAction::ScreenSnip => {
            spawn_screen_snip_flow(app.clone());
        }
        DeepLinkAction::MicroReview { deck_id } => {
            let app_handle = app.clone();
            std::thread::spawn(move || {
                if let Err(err) = open_micro_review_window(
                    &app_handle,
                    deck_id,
                    "deeplink".to_string(),
                    true,
                    false,
                ) {
                    eprintln!("[marginalia] deep-link micro-review error: {err}");
                }
            });
        }
        DeepLinkAction::FocusHud => {
            spawn_focus_hud_toggle(app.clone());
        }
        DeepLinkAction::Bunny => {
            spawn_bunny_overlay(app.clone(), "deeplink".to_string());
        }
        DeepLinkAction::QuickCapture { text, title } => {
            let app_handle = app.clone();
            std::thread::spawn(move || {
                let source_name = title.clone().unwrap_or_else(|| "Deep Link".to_string());
                let payload = CapturePayload {
                    mode: "highlight".to_string(),
                    text,
                    source: ForegroundAppInfo {
                        window_title: title.unwrap_or_else(|| "Marginalia Deep Link".to_string()),
                        process_name: "marginalia-uri".to_string(),
                        app_name: source_name,
                        executable_path: None,
                    },
                    captured_at: now_epoch_ms(),
                };
                if let Err(err) = open_or_focus_quick_capture(&app_handle, payload) {
                    eprintln!("[marginalia] deep-link capture error: {err}");
                }
            });
        }
    }
}

#[tauri::command]
fn get_pending_book_files(state: State<'_, BooksState>) -> Vec<String> {
    state
        .pending_open_paths
        .lock()
        .map(|mut guard| std::mem::take(&mut *guard))
        .unwrap_or_default()
}

#[tauri::command]
async fn read_local_book_file(path: String) -> Result<LocalBookFilePayload, String> {
    tauri::async_runtime::spawn_blocking(move || read_book_file_inner(&path))
        .await
        .map_err(|err| format!("Failed to read book file: {err}"))?
}

#[tauri::command]
fn get_books_watch_status(state: State<'_, BooksState>) -> BookWatchStatus {
    status_from_state(&state)
}

#[tauri::command]
async fn pick_books_watch_folder(app: AppHandle) -> Result<Option<BookWatchStatus>, String> {
    let chosen = tauri::async_runtime::spawn_blocking(pick_folder_native)
        .await
        .map_err(|err| format!("Folder picker failed: {err}"))??;

    let Some(folder) = chosen else {
        return Ok(None);
    };

    let status = {
        let state = app
            .try_state::<BooksState>()
            .ok_or_else(|| "Books state unavailable".to_string())?;
        let next_cfg = {
            let mut guard = state
                .watch_config
                .lock()
                .map_err(|_| "Books watch config lock error".to_string())?;
            guard.folder_path = Some(folder);
            guard.auto_watch = true;
            guard.clone()
        };
        if let Ok(mut emitted) = state.emitted_fingerprints.lock() {
            emitted.clear();
        }
        if let Ok(mut err) = state.last_error.lock() {
            *err = None;
        }
        save_watch_config(&app, &next_cfg)?;
        status_from_state(&state)
    };

    let scan_app = app.clone();
    std::thread::spawn(move || {
        if let Ok(fresh) = run_watch_scan(&scan_app, false) {
            if !fresh.is_empty() {
                let _ = scan_app.emit(EVENT_WATCHED_BOOKS_FOUND, &fresh);
            }
        }
    });

    Ok(Some(status))
}

#[tauri::command]
fn set_books_watch_folder(
    app: AppHandle,
    folder_path: Option<String>,
    auto_watch: Option<bool>,
) -> Result<BookWatchStatus, String> {
    let state = app
        .try_state::<BooksState>()
        .ok_or_else(|| "Books state unavailable".to_string())?;
    let next_cfg = {
        let mut guard = state
            .watch_config
            .lock()
            .map_err(|_| "Books watch config lock error".to_string())?;
        if let Some(raw_folder) = folder_path {
            let trimmed = raw_folder.trim();
            guard.folder_path = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
        if let Some(enabled) = auto_watch {
            guard.auto_watch = enabled;
        }
        guard.clone()
    };
    if let Ok(mut emitted) = state.emitted_fingerprints.lock() {
        emitted.clear();
    }
    if next_cfg.folder_path.is_none() {
        if let Ok(mut err) = state.last_error.lock() {
            *err = None;
        }
    }
    save_watch_config(&app, &next_cfg)?;
    Ok(status_from_state(&state))
}

#[tauri::command]
async fn clear_books_watch_folder(app: AppHandle) -> Result<BookWatchStatus, String> {
    set_books_watch_folder(app, Some(String::new()), Some(false))
}

#[tauri::command]
async fn scan_books_watch_folder(app: AppHandle) -> Result<Vec<WatchedBookCandidate>, String> {
    tauri::async_runtime::spawn_blocking(move || run_watch_scan(&app, true))
        .await
        .map_err(|err| format!("Books folder scan failed: {err}"))?
}

#[tauri::command]
fn mark_watched_book_imported(
    app: AppHandle,
    state: State<'_, BooksState>,
    path: String,
    fingerprint: String,
) -> Result<(), String> {
    let key = normalize_watch_key(&path);
    let next_cfg = {
        let mut guard = state
            .watch_config
            .lock()
            .map_err(|_| "Books watch config lock error".to_string())?;
        guard.imported_keys.insert(key, fingerprint);
        guard.clone()
    };
    save_watch_config(&app, &next_cfg)
}

#[tauri::command]
fn get_system_hardware(app: AppHandle) -> Result<SystemHardware, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("Could not resolve desktop data directory: {err}"))?;
    Ok(detect_system_hardware(&dir.join("tts")))
}

#[tauri::command]
fn get_local_tts_catalog(
    app: AppHandle,
    state: State<'_, LocalTtsState>,
) -> Result<LocalTtsCatalogResponse, String> {
    get_local_tts_catalog_inner(&app, &state)
}

#[tauri::command]
async fn install_local_tts_model(
    app: AppHandle,
    state: State<'_, LocalTtsState>,
    model_id: String,
) -> Result<(), String> {
    install_local_tts_model_inner(app, state, model_id).await
}

#[tauri::command]
fn cancel_local_tts_install(state: State<'_, LocalTtsState>, model_id: String) {
    cancel_local_tts_install_inner(&state, &model_id);
}

#[tauri::command]
fn uninstall_local_tts_model(
    app: AppHandle,
    state: State<'_, LocalTtsState>,
    model_id: String,
) -> Result<(), String> {
    uninstall_local_tts_model_inner(&app, &state, &model_id)
}

#[tauri::command]
async fn synthesize_local_tts(
    app: AppHandle,
    state: State<'_, LocalTtsState>,
    model_id: String,
    text: String,
    voice: Option<String>,
    ref_audio_path: Option<String>,
    ref_text: Option<String>,
) -> Result<LocalTtsAudioResult, String> {
    synthesize_local_tts_inner(app, state, model_id, text, voice, ref_audio_path, ref_text).await
}

#[tauri::command]
fn stop_local_tts_servers(state: State<'_, LocalTtsState>) {
    stop_all_servers(&state);
}

#[tauri::command]
async fn pick_tts_reference_audio() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(pick_reference_audio_native)
        .await
        .map_err(|err| format!("Audio picker failed: {err}"))?
}

#[tauri::command]
fn get_pending_apkg_files(state: State<'_, FlashcardsState>) -> Vec<String> {
    state
        .pending_apkg_paths
        .lock()
        .map(|mut guard| std::mem::take(&mut *guard))
        .unwrap_or_default()
}

#[tauri::command]
async fn read_local_apkg_file(path: String) -> Result<LocalApkgFilePayload, String> {
    tauri::async_runtime::spawn_blocking(move || read_local_apkg_file_inner(&path))
        .await
        .map_err(|err| format!("Failed to read Anki package: {err}"))?
}

#[tauri::command]
async fn get_cached_flashcard_media(
    app: AppHandle,
    filenames: Vec<String>,
) -> Result<std::collections::HashMap<String, CachedMediaItem>, String> {
    let dir = media_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_cached_media_from_dir(&dir, &filenames))
        .await
        .map_err(|err| format!("Failed to read flashcard media cache: {err}"))
}

#[tauri::command]
async fn cache_flashcard_media(
    app: AppHandle,
    entries: Vec<MediaCacheFetchEntry>,
) -> Result<usize, String> {
    let dir = media_cache_dir(&app)?;
    cache_remote_media_entries(dir, entries).await
}

#[tauri::command]
async fn get_flashcard_media_cache_stats(
    app: AppHandle,
) -> Result<FlashcardMediaCacheStats, String> {
    let dir = media_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || compute_media_cache_stats(&dir))
        .await
        .map_err(|err| format!("Failed to inspect media cache: {err}"))
}

#[tauri::command]
async fn clear_flashcard_media_cache(app: AppHandle) -> Result<u64, String> {
    let dir = media_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || clear_media_cache_dir(&dir))
        .await
        .map_err(|err| format!("Failed to clear media cache: {err}"))?
}

#[tauri::command]
async fn open_micro_review(
    app: AppHandle,
    deck_id: Option<String>,
    reason: Option<String>,
    activate: Option<bool>,
) -> Result<bool, String> {
    let tag = reason.unwrap_or_else(|| "manual".to_string());
    let should_activate = activate.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        open_micro_review_window(&app, deck_id, tag, should_activate, false)
    })
    .await
    .map_err(|err| format!("Micro-Review task failed: {err}"))?
}

#[tauri::command]
async fn toggle_micro_review(app: AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        open_micro_review_window(&app, None, "manual".to_string(), true, true)
    })
    .await
    .map_err(|err| format!("Micro-Review toggle failed: {err}"))?
}

#[tauri::command]
fn get_pending_micro_review(state: State<'_, MicroReviewState>) -> MicroReviewOpenPayload {
    state
        .pending_payload
        .lock()
        .map(|g| g.clone())
        .unwrap_or(MicroReviewOpenPayload {
            deck_id: None,
            reason: "manual".to_string(),
        })
}

fn build_storage_status(app: &AppHandle) -> Result<OfflineStorageStatus, String> {
    let db = mirror_db_path(app)?;
    let mirror = read_mirror_stats(&db)?;
    let config = load_storage_config(app);
    let backup_dir = config
        .backup_folder_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from)
        .unwrap_or(default_backup_dir(app)?);
    let backups = list_backups_in_dir(&backup_dir);
    Ok(OfflineStorageStatus {
        mirror,
        config,
        effective_backup_dir: backup_dir.to_string_lossy().to_string(),
        backups,
    })
}

#[tauri::command]
async fn get_offline_storage_status(app: AppHandle) -> Result<OfflineStorageStatus, String> {
    tauri::async_runtime::spawn_blocking(move || build_storage_status(&app))
        .await
        .map_err(|err| format!("Failed reading offline storage status: {err}"))?
}

#[tauri::command]
async fn sync_offline_mirror(
    app: AppHandle,
    snapshot: OfflineLibrarySnapshot,
) -> Result<OfflineMirrorStats, String> {
    let db = mirror_db_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || sync_snapshot_to_db(&db, &snapshot))
        .await
        .map_err(|err| format!("Offline mirror sync failed: {err}"))?
}

#[tauri::command]
async fn search_offline_mirror(
    app: AppHandle,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<OfflineSearchHit>, String> {
    let db = mirror_db_path(&app)?;
    let cap = limit.unwrap_or(30);
    tauri::async_runtime::spawn_blocking(move || search_mirror_db(&db, &query, cap))
        .await
        .map_err(|err| format!("Offline search failed: {err}"))?
}

#[tauri::command]
async fn list_offline_items(
    app: AppHandle,
    kind: String,
    limit: Option<usize>,
) -> Result<Vec<OfflineSearchHit>, String> {
    let db = mirror_db_path(&app)?;
    let cap = limit.unwrap_or(80);
    tauri::async_runtime::spawn_blocking(move || list_mirror_items_by_kind(&db, &kind, cap))
        .await
        .map_err(|err| format!("Offline list failed: {err}"))?
}

#[tauri::command]
async fn enqueue_offline_outbox(
    app: AppHandle,
    kind: String,
    payload_json: String,
) -> Result<OfflineOutboxItem, String> {
    let db = mirror_db_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || enqueue_outbox_item(&db, &kind, &payload_json))
        .await
        .map_err(|err| format!("Failed queueing offline item: {err}"))?
}

#[tauri::command]
async fn get_offline_outbox(app: AppHandle) -> Result<Vec<OfflineOutboxItem>, String> {
    let db = mirror_db_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || list_outbox_items(&db))
        .await
        .map_err(|err| format!("Failed reading offline queue: {err}"))?
}

#[tauri::command]
async fn remove_offline_outbox_item(app: AppHandle, id: i64) -> Result<(), String> {
    let db = mirror_db_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || remove_outbox_item(&db, id))
        .await
        .map_err(|err| format!("Failed removing synced item: {err}"))?
}

#[tauri::command]
async fn pick_vault_export_folder(app: AppHandle) -> Result<Option<StorageConfig>, String> {
    let chosen = tauri::async_runtime::spawn_blocking(|| {
        pick_directory_native("Choose Markdown / Obsidian Vault Folder")
    })
    .await
    .map_err(|err| format!("Folder picker failed: {err}"))??;

    let Some(folder) = chosen else {
        return Ok(None);
    };
    let mut cfg = load_storage_config(&app);
    cfg.vault_folder_path = Some(folder);
    cfg.auto_vault_sync = true;
    save_storage_config(&app, &cfg)?;
    Ok(Some(cfg))
}

#[tauri::command]
fn set_storage_config(
    app: AppHandle,
    vault_folder_path: Option<String>,
    auto_vault_sync: Option<bool>,
    backup_folder_path: Option<String>,
    auto_daily_backup: Option<bool>,
    backup_retention_count: Option<usize>,
) -> Result<StorageConfig, String> {
    let mut cfg = load_storage_config(&app);
    if let Some(v) = vault_folder_path {
        let trimmed = v.trim();
        cfg.vault_folder_path = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if let Some(b) = auto_vault_sync {
        cfg.auto_vault_sync = b;
    }
    if let Some(v) = backup_folder_path {
        let trimmed = v.trim();
        cfg.backup_folder_path = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if let Some(b) = auto_daily_backup {
        cfg.auto_daily_backup = b;
    }
    if let Some(n) = backup_retention_count {
        cfg.backup_retention_count = n.clamp(3, 60);
    }
    save_storage_config(&app, &cfg)?;
    Ok(cfg)
}

#[tauri::command]
async fn pick_backup_folder(app: AppHandle) -> Result<Option<StorageConfig>, String> {
    let chosen = tauri::async_runtime::spawn_blocking(|| {
        pick_directory_native("Choose Marginalia Local Backups Folder")
    })
    .await
    .map_err(|err| format!("Folder picker failed: {err}"))??;

    let Some(folder) = chosen else {
        return Ok(None);
    };
    let mut cfg = load_storage_config(&app);
    cfg.backup_folder_path = Some(folder);
    save_storage_config(&app, &cfg)?;
    Ok(Some(cfg))
}

#[tauri::command]
async fn export_markdown_vault(
    app: AppHandle,
    snapshot: OfflineLibrarySnapshot,
) -> Result<VaultExportResult, String> {
    let mut cfg = load_storage_config(&app);
    let folder = cfg
        .vault_folder_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Choose a Markdown vault folder first.".to_string())?
        .to_string();

    let path_buf = std::path::PathBuf::from(&folder);
    let result = tauri::async_runtime::spawn_blocking(move || {
        export_snapshot_to_vault(&path_buf, &snapshot)
    })
    .await
    .map_err(|err| format!("Vault export failed: {err}"))??;

    cfg.last_vault_export_at = Some(result.exported_at);
    let _ = save_storage_config(&app, &cfg);
    Ok(result)
}

#[tauri::command]
async fn create_local_backup(
    app: AppHandle,
    snapshot: OfflineLibrarySnapshot,
) -> Result<LocalBackupEntry, String> {
    let mut cfg = load_storage_config(&app);
    let backup_dir = cfg
        .backup_folder_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from)
        .unwrap_or(default_backup_dir(&app)?);
    let retention = cfg.backup_retention_count;

    let entry = tauri::async_runtime::spawn_blocking(move || {
        write_local_backup_file(&backup_dir, &snapshot, retention)
    })
    .await
    .map_err(|err| format!("Local backup failed: {err}"))??;

    cfg.last_backup_at = Some(entry.created_at);
    let _ = save_storage_config(&app, &cfg);
    Ok(entry)
}

#[tauri::command]
fn open_local_folder(app: AppHandle, path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path is empty".to_string());
    }
    let dir = std::path::Path::new(trimmed);
    if !dir.exists() {
        std::fs::create_dir_all(dir)
            .map_err(|err| format!("Could not create folder: {err}"))?;
    }
    app.opener()
        .open_path(trimmed, None::<&str>)
        .map_err(|err| format!("Could not open folder in Explorer: {err}"))
}

#[tauri::command]
async fn probe_local_ai(
    ollama_url: Option<String>,
    lmstudio_url: Option<String>,
) -> Vec<LocalAiProviderProbe> {
    probe_all_local_ai(ollama_url, lmstudio_url).await
}

#[tauri::command]
async fn ask_local_ai(
    provider: String,
    base_url: String,
    model: String,
    system_prompt: String,
    messages: Vec<LocalAiChatMessage>,
) -> Result<LocalAiAnswer, String> {
    ask_local_ai_inner(&provider, &base_url, &model, &system_prompt, messages).await
}

#[tauri::command]
fn get_local_mcp_status(state: State<'_, LocalMcpState>) -> LocalMcpStatus {
    mcp_status_from_state(&state)
}

#[tauri::command]
fn configure_local_mcp(
    app: AppHandle,
    state: State<'_, LocalMcpState>,
    enabled: bool,
    port: Option<u16>,
) -> Result<LocalMcpStatus, String> {
    let next_port = port
        .filter(|&p| p >= 1024)
        .unwrap_or_else(|| {
            state
                .config
                .lock()
                .map(|g| g.port)
                .unwrap_or(DEFAULT_LOCAL_MCP_PORT)
        });
    let next_cfg = LocalMcpConfig {
        enabled,
        port: next_port,
    };
    if let Ok(mut guard) = state.config.lock() {
        *guard = next_cfg.clone();
    }
    save_local_mcp_config(&app, &next_cfg)?;

    if enabled {
        start_local_mcp_server(&app, &state, next_port)
    } else {
        stop_local_mcp_server(&state);
        if let Ok(mut err) = state.last_error.lock() {
            *err = None;
        }
        Ok(mcp_status_from_state(&state))
    }
}

#[tauri::command]
fn get_pending_deep_link_route(state: State<'_, DeepLinkState>) -> Option<String> {
    state
        .pending_route
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
}

#[tauri::command]
async fn refresh_windows_jump_list() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        register_marginalia_url_protocol()?;
        register_windows_jump_list()?;
        Ok(())
    })
    .await
    .map_err(|err| format!("Windows shell refresh task failed: {err}"))?
}

#[tauri::command]
fn desktop_info(app: AppHandle, window: tauri::Window) -> DesktopInfo {
    DesktopInfo {
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        version: app.package_info().version.to_string(),
        is_dev: cfg!(debug_assertions),
        always_on_top: window.is_always_on_top().unwrap_or(false),
    }
}

#[tauri::command]
fn get_desktop_shortcuts(state: State<'_, ShortcutsState>) -> DesktopShortcuts {
    state
        .current
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn update_desktop_shortcuts(
    app: AppHandle,
    state: State<'_, ShortcutsState>,
    shortcuts: DesktopShortcuts,
) -> Result<DesktopShortcuts, String> {
    let previous = state
        .current
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();

    let applied = apply_global_shortcuts(&app, &shortcuts, Some(&previous))?;
    save_persisted_shortcuts(&app, &applied)?;

    if let Ok(mut guard) = state.current.lock() {
        *guard = applied.clone();
    }
    let _ = refresh_tray_menu(&app, &applied);
    let _ = app.emit(EVENT_SHORTCUTS_UPDATED, &applied);
    Ok(applied)
}

#[tauri::command]
fn reset_desktop_shortcuts(
    app: AppHandle,
    state: State<'_, ShortcutsState>,
) -> Result<DesktopShortcuts, String> {
    let defaults = DesktopShortcuts::default();
    let previous = state
        .current
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();

    let applied = apply_global_shortcuts(&app, &defaults, Some(&previous))?;
    save_persisted_shortcuts(&app, &applied)?;

    if let Ok(mut guard) = state.current.lock() {
        *guard = applied.clone();
    }
    let _ = refresh_tray_menu(&app, &applied);
    let _ = app.emit(EVENT_SHORTCUTS_UPDATED, &applied);
    Ok(applied)
}

#[tauri::command]
fn set_always_on_top(window: tauri::Window, enabled: bool) -> Result<bool, String> {
    window
        .set_always_on_top(enabled)
        .map_err(|err| format!("Failed to update always-on-top state: {err}"))?;
    Ok(enabled)
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !is_allowed_external_url(trimmed) {
        return Err("Only http:// and https:// URLs can be opened externally".to_string());
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|err| format!("Failed to open URL: {err}"))
}

#[tauri::command]
fn show_main_window(app: AppHandle) {
    reveal_main_window(&app);
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) {
    hide_main_window(&app);
    schedule_auto_focus_hud(app, true);
}

#[tauri::command]
fn hide_overlay_window(app: AppHandle, window: WebviewWindow) {
    let label = window.label().to_string();
    if label == WINDOW_FOCUS_HUD {
        if let Some(state) = app.try_state::<FocusHudState>() {
            state.transition_seq.fetch_add(1, Ordering::SeqCst);
            state.auto_shown.store(false, Ordering::SeqCst);
            state.pending_reveal.store(false, Ordering::SeqCst);
            state.user_dismissed.store(true, Ordering::SeqCst);
        }
    } else if label == WINDOW_BUNNY_OVERLAY {
        if let Some(state) = app.try_state::<BunnyOverlayState>() {
            state.pending_reveal.store(false, Ordering::SeqCst);
        }
    } else if label == WINDOW_MICRO_REVIEW {
        if let Some(state) = app.try_state::<MicroReviewState>() {
            state.pending_reveal.store(false, Ordering::SeqCst);
        }
    }
    hide_window_native(&window);
}

#[tauri::command]
fn reveal_overlay_window(app: AppHandle, window: WebviewWindow) {
    let label = window.label().to_string();
    if label == WINDOW_FOCUS_HUD {
        if let Some(state) = app.try_state::<FocusHudState>() {
            state.ready.store(true, Ordering::SeqCst);
            if state.pending_reveal.swap(false, Ordering::SeqCst) {
                let activate = state.pending_activate.load(Ordering::SeqCst);
                if let Some(main) = app.get_window(WINDOW_MAIN) {
                    if !activate
                        && main.is_visible().unwrap_or(false)
                        && !main.is_minimized().unwrap_or(false)
                        && main.is_focused().unwrap_or(false)
                    {
                        return;
                    }
                }
                if !activate {
                    state.auto_shown.store(true, Ordering::SeqCst);
                }
                reveal_focus_hud_now(&app, &window, activate);
            }
        }
    } else if label == WINDOW_BUNNY_OVERLAY {
        if let Some(state) = app.try_state::<BunnyOverlayState>() {
            state.ready.store(true, Ordering::SeqCst);
            if state.pending_reveal.swap(false, Ordering::SeqCst) {
                reveal_bunny_now(&app, &window);
            }
        }
    } else if label == WINDOW_MICRO_REVIEW {
        if let Some(state) = app.try_state::<MicroReviewState>() {
            state.ready.store(true, Ordering::SeqCst);
            if state.pending_reveal.swap(false, Ordering::SeqCst) {
                let activate = state.pending_activate.load(Ordering::SeqCst);
                let payload = state
                    .pending_payload
                    .lock()
                    .map(|g| g.clone())
                    .unwrap_or(MicroReviewOpenPayload {
                        deck_id: None,
                        reason: "manual".to_string(),
                    });
                reveal_micro_review_now(&app, &window, activate, &payload);
            }
        }
    }
}

#[tauri::command]
fn open_main_route(app: AppHandle, path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if !is_safe_app_route(trimmed) {
        return Err("Navigation path must be a relative route starting with /".to_string());
    }
    if let Some(w) = app.get_webview_window(WINDOW_SPOTLIGHT) {
        let _ = w.hide();
    }
    if let Some(w) = app.get_webview_window(WINDOW_QUICK_CAPTURE) {
        let _ = w.hide();
    }
    reveal_main_window(&app);
    if let Some(main) = app.get_webview(WINDOW_MAIN) {
        let _ = main.emit(EVENT_NAVIGATE, trimmed.to_string());
    }
    Ok(())
}

#[tauri::command]
fn get_pending_capture(state: State<'_, CaptureState>) -> Option<CapturePayload> {
    state
        .pending_capture
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

#[tauri::command]
async fn start_screen_snip(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || launch_screen_snip_flow(&app))
        .await
        .map_err(|err| format!("Screen snip task failed: {err}"))?
}

#[tauri::command]
fn get_pending_snip(state: State<'_, CaptureState>) -> Result<Option<SnipPreview>, String> {
    let maybe = state
        .cached_screenshot
        .lock()
        .ok()
        .and_then(|guard| guard.clone());
    match maybe {
        Some(shot) => Ok(Some(SnipPreview {
            image_data_url: encode_bgra_to_png_data_url(&shot.bgra, shot.width, shot.height)?,
            screen_x: shot.screen_x,
            screen_y: shot.screen_y,
            width: shot.width,
            height: shot.height,
            source: shot.source,
        })),
        None => Ok(None),
    }
}

#[tauri::command]
async fn complete_screen_snip(
    app: AppHandle,
    state: State<'_, CaptureState>,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
) -> Result<CapturePayload, String> {
    if let Some(w) = app.get_webview_window(WINDOW_SNIP_OVERLAY) {
        let _ = w.hide();
    }

    let screenshot = state
        .cached_screenshot
        .lock()
        .map_err(|_| "Failed to access cached screenshot".to_string())?
        .take()
        .ok_or_else(|| "No active screenshot to OCR".to_string())?;

    let cropped = crop_bgra(
        &screenshot.bgra,
        screenshot.width,
        screenshot.height,
        x,
        y,
        width,
        height,
    )?;

    let clamped_w = width.min(screenshot.width.saturating_sub(x));
    let clamped_h = height.min(screenshot.height.saturating_sub(y));
    let source = screenshot.source;

    let text = tauri::async_runtime::spawn_blocking(move || {
        run_windows_ocr(&cropped, clamped_w, clamped_h)
    })
    .await
    .map_err(|err| format!("OCR task failed: {err}"))??;

    let payload = CapturePayload {
        mode: "ocr".to_string(),
        text,
        source,
        captured_at: now_epoch_ms(),
    };

    open_or_focus_quick_capture(&app, payload.clone())?;
    Ok(payload)
}

#[tauri::command]
fn cancel_screen_snip(app: AppHandle, state: State<'_, CaptureState>) {
    if let Some(w) = app.get_webview_window(WINDOW_SNIP_OVERLAY) {
        let _ = w.hide();
    }
    if let Ok(mut guard) = state.cached_screenshot.lock() {
        *guard = None;
    }
}

#[tauri::command]
async fn open_spotlight(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || toggle_spotlight_window(&app))
        .await
        .map_err(|err| format!("Spotlight task failed: {err}"))?
}

#[tauri::command]
async fn toggle_focus_hud(app: AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || toggle_focus_hud_window(&app))
        .await
        .map_err(|err| format!("Focus HUD task failed: {err}"))?
}

#[tauri::command]
fn set_focus_hud_mode(app: AppHandle, mode: String) -> Result<(), String> {
    let Some(window) = app.get_webview_window(WINDOW_FOCUS_HUD) else {
        return Ok(());
    };
    let (target_w_logical, target_h_logical) = focus_hud_dimensions(mode.as_str());
    let current_pos = window.outer_position().ok();
    let current_size = window.outer_size().ok();
    let area_and_scale = monitor_work_area_px(&app, &window);

    window
        .set_size(LogicalSize::new(target_w_logical, target_h_logical))
        .map_err(|err| format!("Failed to resize Focus HUD: {err}"))?;

    if let (Some(pos), Some(size), Some((area, scale))) =
        (current_pos, current_size, area_and_scale)
    {
        let actual_size = window.outer_size().ok().filter(|s| s.width > 0);
        let new_w = actual_size
            .map(|s| s.width as i32)
            .unwrap_or_else(|| (target_w_logical * scale).round() as i32);
        let new_h = actual_size
            .map(|s| s.height as i32)
            .unwrap_or_else(|| (target_h_logical * scale).round() as i32);
        let current = PhysicalRectPx {
            x: pos.x,
            y: pos.y,
            width: size.width as i32,
            height: size.height as i32,
        };
        let (nx, ny) = compute_anchored_hud_origin(area, current, new_w, new_h);
        let _ = window.set_position(PhysicalPosition::new(nx, ny));
    }
    Ok(())
}

#[tauri::command]
fn set_focus_hud_compact(app: AppHandle, compact: bool) -> Result<(), String> {
    set_focus_hud_mode(app, if compact { "controls" } else { "tasks" }.to_string())
}

#[tauri::command]
fn set_focus_hud_auto_show(state: State<'_, FocusHudState>, enabled: bool) -> bool {
    state.auto_show_enabled.store(enabled, Ordering::SeqCst);
    if enabled {
        state.user_dismissed.store(false, Ordering::SeqCst);
    }
    enabled
}

#[tauri::command]
fn rearm_focus_hud(state: State<'_, FocusHudState>) {
    state.timer_active.store(true, Ordering::SeqCst);
    state.user_dismissed.store(false, Ordering::SeqCst);
}

#[tauri::command]
fn set_focus_hud_timer_active(
    app: AppHandle,
    state: State<'_, FocusHudState>,
    active: bool,
) {
    state.timer_active.store(active, Ordering::SeqCst);
    if !active {
        state.transition_seq.fetch_add(1, Ordering::SeqCst);
        state.auto_shown.store(false, Ordering::SeqCst);
        state.pending_reveal.store(false, Ordering::SeqCst);
        state.user_dismissed.store(true, Ordering::SeqCst);
        if let Some(hud) = app.get_webview_window(WINDOW_FOCUS_HUD) {
            hide_window_native(&hud);
        }
    }
}

#[tauri::command]
async fn show_bunny_overlay(app: AppHandle, reason: Option<String>) -> Result<(), String> {
    let tag = reason.unwrap_or_else(|| "reminder".to_string());
    tauri::async_runtime::spawn_blocking(move || show_bunny_overlay_window(&app, tag))
        .await
        .map_err(|err| format!("Bunny overlay task failed: {err}"))?
}

#[tauri::command]
fn hide_bunny_overlay(app: AppHandle, broadcast_to_main: Option<bool>) {
    if let Some(state) = app.try_state::<BunnyOverlayState>() {
        state.pending_reveal.store(false, Ordering::SeqCst);
    }
    if let Some(window) = app.get_webview_window(WINDOW_BUNNY_OVERLAY) {
        hide_window_native(&window);
    }
    if broadcast_to_main.unwrap_or(false) {
        emit_bunny_dismissed_to_main(&app);
    }
}

#[tauri::command]
fn resize_bunny_overlay(app: AppHandle, height: f64) -> Result<(), String> {
    let clamped = clamp_bunny_overlay_height(height);
    if let Some(state) = app.try_state::<BunnyOverlayState>() {
        if let Ok(mut guard) = state.height_logical.lock() {
            *guard = clamped;
        }
    }
    if let Some(window) = app.get_webview_window(WINDOW_BUNNY_OVERLAY) {
        let _ = window.set_size(LogicalSize::new(BUNNY_WIDTH_LOGICAL, clamped));
        position_bunny_right_edge(&app, &window, Some(clamped));
    }
    Ok(())
}

#[tauri::command]
fn get_pending_bunny_reason(state: State<'_, BunnyOverlayState>) -> String {
    state
        .pending_reason
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "reminder".to_string())
}

#[tauri::command]
fn send_desktop_notification(
    app: AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    let clean_title = title.trim();
    let clean_body = body.trim();
    if clean_title.is_empty() && clean_body.is_empty() {
        return Ok(());
    }
    app.notification()
        .builder()
        .title(if clean_title.is_empty() {
            "Marginalia"
        } else {
            clean_title
        })
        .body(clean_body)
        .show()
        .map_err(|err| format!("Failed to show Windows notification: {err}"))
}

#[tauri::command]
fn set_tray_tooltip(app: AppHandle, tooltip: String) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let clean = tooltip.trim();
        let _ = tray.set_tooltip(Some(if clean.is_empty() {
            "Marginalia"
        } else {
            clean
        }));
    }
}

#[tauri::command]
fn get_system_idle_seconds() -> u64 {
    os_status::get_system_idle_seconds()
}

#[tauri::command]
fn get_autostart_enabled(app: AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|err| format!("Failed to query autostart state: {err}"))
}

#[tauri::command]
fn set_autostart_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|err| format!("Failed to enable launch at startup: {err}"))?;
    } else {
        manager
            .disable()
            .map_err(|err| format!("Failed to disable launch at startup: {err}"))?;
    }
    Ok(enabled)
}

#[tauri::command]
fn is_main_window_focused(app: AppHandle) -> bool {
    app.get_window(WINDOW_MAIN)
        .map(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false))
        .unwrap_or(false)
}

#[tauri::command]
fn minimize_window(window: tauri::Window) -> Result<(), String> {
    window
        .minimize()
        .map_err(|err| format!("Failed to minimize window: {err}"))
}

#[tauri::command]
fn toggle_maximize_window(app: AppHandle, window: tauri::Window) -> Result<bool, String> {
    let currently_maximized = window.is_maximized().unwrap_or(false);
    if currently_maximized {
        window
            .unmaximize()
            .map_err(|err| format!("Failed to restore window: {err}"))?;
    } else {
        window
            .maximize()
            .map_err(|err| format!("Failed to maximize window: {err}"))?;
    }
    let next = !currently_maximized;
    if let Some(main_webview) = app.get_webview(WINDOW_MAIN) {
        let _ = main_webview.emit(EVENT_WINDOW_MAXIMIZED, next);
    } else {
        let _ = window.emit(EVENT_WINDOW_MAXIMIZED, next);
    }
    Ok(next)
}

#[tauri::command]
fn is_window_maximized(window: tauri::Window) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
fn close_window(app: AppHandle, window: tauri::Window) -> Result<(), String> {
    if window.label() == WINDOW_MAIN {
        hide_main_window(&app);
        schedule_auto_focus_hud(app, true);
        return Ok(());
    }
    window
        .close()
        .map_err(|err| format!("Failed to close window: {err}"))
}

#[tauri::command]
fn start_window_drag(window: tauri::Window) -> Result<(), String> {
    window
        .start_dragging()
        .map_err(|err| format!("Failed to start window drag: {err}"))
}

#[tauri::command]
fn get_chrome_profiles() -> ChromeProfilesResponse {
    get_chrome_profiles_info()
}

#[tauri::command]
fn open_chrome_browser(
    profile_directory: Option<String>,
    url: Option<String>,
) -> Result<ChromeLaunchResult, String> {
    launch_chrome_with_profile(profile_directory, url)
}

#[tauri::command]
async fn open_side_browser(
    app: AppHandle,
    tab_id: Option<String>,
    url: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<SideBrowserSnapshot, String> {
    let tid = sanitize_tab_id(tab_id.as_deref().unwrap_or("default"));
    tauri::async_runtime::spawn_blocking(move || {
        open_or_show_side_browser(&app, WINDOW_MAIN, &tid, url, x, y, width, height)
    })
    .await
    .map_err(|err| format!("Side browser task failed: {err}"))?
}

#[tauri::command]
fn update_side_browser_bounds(
    app: AppHandle,
    tab_id: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let tid = sanitize_tab_id(tab_id.as_deref().unwrap_or("default"));
    update_side_browser_bounds_inner(&app, &tid, x, y, width, height, visible)
}

#[tauri::command]
fn navigate_side_browser(
    app: AppHandle,
    tab_id: Option<String>,
    input: String,
) -> Result<SideBrowserSnapshot, String> {
    let tid = sanitize_tab_id(tab_id.as_deref().unwrap_or("default"));
    navigate_side_browser_inner(&app, &tid, &input)
}

#[tauri::command]
fn side_browser_action(
    app: AppHandle,
    tab_id: Option<String>,
    action: String,
) -> Result<(), String> {
    let tid = sanitize_tab_id(tab_id.as_deref().unwrap_or("default"));
    side_browser_action_inner(&app, &tid, &action)
}

#[tauri::command]
fn hide_side_browser(app: AppHandle, tab_id: Option<String>) -> Result<(), String> {
    hide_side_browser_inner(&app, tab_id.as_deref())
}

#[tauri::command]
fn close_side_browser(app: AppHandle, tab_id: Option<String>) -> Result<(), String> {
    close_side_browser_inner(&app, tab_id.as_deref())
}

#[tauri::command]
fn get_side_browser_state(
    state: State<'_, SideBrowserState>,
    tab_id: Option<String>,
) -> SideBrowserSnapshot {
    let safe_id = sanitize_tab_id(tab_id.as_deref().unwrap_or("default"));
    state
        .tabs
        .lock()
        .ok()
        .and_then(|map| map.get(&safe_id).cloned())
        .unwrap_or_else(|| SideBrowserSnapshot::default_for_tab(&safe_id))
}

#[tauri::command]
async fn check_desktop_update(app: AppHandle) -> Result<Option<DesktopUpdateInfo>, String> {
    let updater = app
        .updater()
        .map_err(|err| format!("Updater unavailable: {err}"))?;
    let update = updater
        .check()
        .await
        .map_err(|err| format!("Failed to check for updates: {err}"))?;

    Ok(update.map(|u| DesktopUpdateInfo {
        current_version: u.current_version.clone(),
        version: u.version.clone(),
        notes: u.body.clone(),
        published_at: u.date.map(|d| d.to_string()),
    }))
}

#[tauri::command]
async fn install_desktop_update(app: AppHandle) -> Result<(), String> {
    let updater = app
        .updater()
        .map_err(|err| format!("Updater unavailable: {err}"))?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|err| format!("Failed to check for updates: {err}"))?
    else {
        return Err("Already on the latest version".to_string());
    };

    let progress_app = app.clone();
    let mut downloaded: u64 = 0;
    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded += chunk_length as u64;
                let _ = progress_app.emit(
                    EVENT_UPDATE_PROGRESS,
                    DesktopUpdateProgress {
                        downloaded,
                        total: content_length,
                    },
                );
            },
            || {},
        )
        .await
        .map_err(|err| format!("Failed to install update: {err}"))?;

    app.restart();
}

fn register_shortcut_set(app: &AppHandle, config: &DesktopShortcuts) -> Result<DesktopShortcuts, String> {
    let parsed = parse_desktop_shortcuts(config)?;
    let gs = app.global_shortcut();

    let _ = gs.unregister_all();

    gs.on_shortcut(parsed.capture_selection, |app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            trigger_selection_capture_flow(app.clone());
        }
    })
    .map_err(|err| {
        format!(
            "Could not register {} (may already be used by another app): {err}",
            parsed.normalized.capture_selection
        )
    })?;

    gs.on_shortcut(parsed.screen_ocr, |app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            spawn_screen_snip_flow(app.clone());
        }
    })
    .map_err(|err| {
        format!(
            "Could not register {} (may already be used by another app): {err}",
            parsed.normalized.screen_ocr
        )
    })?;

    gs.on_shortcut(parsed.spotlight, |app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            spawn_spotlight_flow(app.clone());
        }
    })
    .map_err(|err| {
        format!(
            "Could not register {} (may already be used by another app): {err}",
            parsed.normalized.spotlight
        )
    })?;

    gs.on_shortcut(parsed.micro_review, |app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            spawn_micro_review_toggle(app.clone());
        }
    })
    .map_err(|err| {
        format!(
            "Could not register {} (may already be used by another app): {err}",
            parsed.normalized.micro_review
        )
    })?;

    Ok(parsed.normalized)
}

fn apply_global_shortcuts(
    app: &AppHandle,
    next: &DesktopShortcuts,
    rollback: Option<&DesktopShortcuts>,
) -> Result<DesktopShortcuts, String> {
    match register_shortcut_set(app, next) {
        Ok(normalized) => Ok(normalized),
        Err(err) => {
            if let Some(prev) = rollback {
                let _ = register_shortcut_set(app, prev);
            }
            Err(err)
        }
    }
}

fn build_tray_menu(app: &AppHandle, shortcuts: &DesktopShortcuts) -> tauri::Result<Menu<tauri::Wry>> {
    let show_item = MenuItem::with_id(app, MENU_SHOW_ID, "Show Marginalia", true, None::<&str>)?;
    let focus_hud_item = MenuItem::with_id(
        app,
        MENU_FOCUS_HUD_ID,
        "Floating Focus & To-Do HUD",
        true,
        None::<&str>,
    )?;
    let micro_review_item = MenuItem::with_id(
        app,
        MENU_MICRO_REVIEW_ID,
        format!("Micro-Review Flashcards ({})", shortcuts.micro_review),
        true,
        None::<&str>,
    )?;
    let bunny_item = MenuItem::with_id(
        app,
        MENU_BUNNY_ID,
        "Summon Margin Bunny",
        true,
        None::<&str>,
    )?;
    let spotlight_item = MenuItem::with_id(
        app,
        MENU_SPOTLIGHT_ID,
        format!("Quick Search & Capture ({})", shortcuts.spotlight),
        true,
        None::<&str>,
    )?;
    let snip_item = MenuItem::with_id(
        app,
        MENU_SNIP_OCR_ID,
        format!("Screen Snip OCR ({})", shortcuts.screen_ocr),
        true,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let hide_item = MenuItem::with_id(app, MENU_HIDE_ID, "Hide to Tray", true, None::<&str>)?;
    let check_updates_item = MenuItem::with_id(
        app,
        MENU_CHECK_UPDATES_ID,
        "Check for Updates",
        true,
        None::<&str>,
    )?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT_ID, "Quit Marginalia", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &show_item,
            &focus_hud_item,
            &micro_review_item,
            &bunny_item,
            &spotlight_item,
            &snip_item,
            &sep1,
            &hide_item,
            &check_updates_item,
            &sep2,
            &quit_item,
        ],
    )
}

fn refresh_tray_menu(app: &AppHandle, shortcuts: &DesktopShortcuts) -> tauri::Result<()> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let menu = build_tray_menu(app, shortcuts)?;
        tray.set_menu(Some(menu))?;
    }
    Ok(())
}

fn setup_tray(app: &tauri::App, shortcuts: &DesktopShortcuts) -> tauri::Result<()> {
    let menu = build_tray_menu(app.handle(), shortcuts)?;

    let mut tray_builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Marginalia")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_SHOW_ID => reveal_main_window(app),
            MENU_FOCUS_HUD_ID => spawn_focus_hud_toggle(app.clone()),
            MENU_MICRO_REVIEW_ID => spawn_micro_review_toggle(app.clone()),
            MENU_BUNNY_ID => spawn_bunny_overlay(app.clone(), "manual".to_string()),
            MENU_SPOTLIGHT_ID => spawn_spotlight_flow(app.clone()),
            MENU_SNIP_OCR_ID => spawn_screen_snip_flow(app.clone()),
            MENU_HIDE_ID => {
                hide_main_window(app);
                schedule_auto_focus_hud(app.clone(), true);
            }
            MENU_CHECK_UPDATES_ID => {
                reveal_main_window(app);
                let _ = app.emit(EVENT_CHECK_UPDATES, ());
            }
            MENU_QUIT_ID => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_window(WINDOW_MAIN) {
                    if window.is_visible().unwrap_or(false)
                        && !window.is_minimized().unwrap_or(false)
                    {
                        let _ = window.set_focus();
                    } else {
                        reveal_main_window(app);
                    }
                }
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }

    tray_builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(CaptureState::default())
        .manage(FocusHudState::default())
        .manage(BunnyOverlayState::default())
        .manage(MicroReviewState::default())
        .manage(ShortcutsState::default())
        .manage(BooksState::default())
        .manage(FlashcardsState::default())
        .manage(LocalTtsState::default())
        .manage(LocalMcpState::default())
        .manage(DeepLinkState::default())
        .manage(SideBrowserState::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let book_paths = extract_book_paths_from_args(&args, Some(&cwd));
            if !book_paths.is_empty() {
                queue_open_book_paths(app, book_paths);
            }
            let apkg_paths = extract_apkg_paths_from_args(&args, Some(&cwd));
            if !apkg_paths.is_empty() {
                queue_open_apkg_paths(app, apkg_paths);
            }
            if let Some(deep_link) = extract_deep_link_from_args(&args) {
                dispatch_deep_link_action(app, deep_link, false);
            } else {
                reveal_main_window(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let initial_shortcuts = load_persisted_shortcuts(app.handle());
            let active_shortcuts = apply_global_shortcuts(
                app.handle(),
                &initial_shortcuts,
                Some(&DesktopShortcuts::default()),
            )
            .unwrap_or(initial_shortcuts);

            if let Some(state) = app.try_state::<ShortcutsState>() {
                if let Ok(mut guard) = state.current.lock() {
                    *guard = active_shortcuts.clone();
                }
            }

            setup_tray(app, &active_shortcuts)?;

            // Load persisted Books watch-folder config and queue any cold-launch file args.
            let initial_watch_cfg = load_watch_config(app.handle());
            let launch_args: Vec<String> = std::env::args().collect();
            let launch_cwd = std::env::current_dir()
                .ok()
                .map(|p| p.to_string_lossy().to_string());
            let launch_books = extract_book_paths_from_args(&launch_args, launch_cwd.as_deref());
            let launch_apkgs = extract_apkg_paths_from_args(&launch_args, launch_cwd.as_deref());
            let launch_deep_link = extract_deep_link_from_args(&launch_args);
            if let Some(state) = app.try_state::<BooksState>() {
                if let Ok(mut guard) = state.watch_config.lock() {
                    *guard = initial_watch_cfg;
                }
                if !launch_books.is_empty() {
                    if let Ok(mut pending) = state.pending_open_paths.lock() {
                        pending.extend(launch_books);
                    }
                }
            }
            if !launch_apkgs.is_empty() {
                if let Some(state) = app.try_state::<FlashcardsState>() {
                    if let Ok(mut pending) = state.pending_apkg_paths.lock() {
                        pending.extend(launch_apkgs);
                    }
                }
            }
            start_watch_folder_thread(app.handle().clone());

            // Restore optional Local MCP Bridge server if enabled in settings.
            let initial_mcp_cfg = load_local_mcp_config(app.handle());
            if let Some(mcp_state) = app.try_state::<LocalMcpState>() {
                if let Ok(mut guard) = mcp_state.config.lock() {
                    *guard = initial_mcp_cfg.clone();
                }
                if initial_mcp_cfg.enabled {
                    if let Err(err) =
                        start_local_mcp_server(app.handle(), &mcp_state, initial_mcp_cfg.port)
                    {
                        eprintln!("[marginalia] local MCP autostart skipped: {err}");
                    }
                }
            }

            // Register `marginalia://` protocol + Windows Taskbar Jump List off the UI thread.
            std::thread::spawn(|| {
                if let Err(err) = register_marginalia_url_protocol() {
                    eprintln!("[marginalia] protocol registration skipped: {err}");
                }
                if let Err(err) = register_windows_jump_list() {
                    eprintln!("[marginalia] jump list registration skipped: {err}");
                }
            });

            let nav_app = app.handle().clone();
            let main_window = WebviewWindowBuilder::new(
                app,
                WINDOW_MAIN,
                WebviewUrl::App("index.html".into()),
            )
            .title("Marginalia")
            .inner_size(1280.0, 820.0)
            .min_inner_size(900.0, 600.0)
            .center()
            .resizable(true)
            .fullscreen(false)
            .decorations(false)
            .shadow(true)
            .on_navigation(move |url| {
                if let Some(local_target) =
                    extract_oauth_callback_redirect(url, cfg!(debug_assertions))
                {
                    if let Ok(parsed) = local_target.parse::<tauri::Url>() {
                        let app_handle = nav_app.clone();
                        std::thread::spawn(move || {
                            if let Some(wv) = app_handle.get_webview(WINDOW_MAIN) {
                                let _ = wv.navigate(parsed);
                            }
                        });
                        return false;
                    }
                }
                true
            })
            .build()?;

            let win = main_window.clone();
            let event_app = app.handle().clone();
            main_window.on_window_event(move |event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    // Keep Marginalia running in the Windows system tray when closed via X or Alt+F4.
                    api.prevent_close();
                    let _ = win.hide();
                    schedule_auto_focus_hud(event_app.clone(), true);
                }
                WindowEvent::Focused(true) => {
                    handle_main_window_focused(&event_app);
                }
                WindowEvent::Focused(false) => {
                    schedule_auto_focus_hud(event_app.clone(), false);
                }
                WindowEvent::Resized(_) => {
                    let maximized = win.is_maximized().unwrap_or(false);
                    let _ = win.emit(EVENT_WINDOW_MAXIMIZED, maximized);
                    if win.is_minimized().unwrap_or(false) {
                        schedule_auto_focus_hud(event_app.clone(), false);
                    }
                }
                _ => {}
            });

            if let Some(action) = launch_deep_link {
                dispatch_deep_link_action(app.handle(), action, true);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop_info,
            get_desktop_shortcuts,
            update_desktop_shortcuts,
            reset_desktop_shortcuts,
            set_always_on_top,
            open_external_url,
            show_main_window,
            hide_to_tray,
            hide_overlay_window,
            reveal_overlay_window,
            open_main_route,
            get_pending_capture,
            start_screen_snip,
            get_pending_snip,
            complete_screen_snip,
            cancel_screen_snip,
            open_spotlight,
            toggle_focus_hud,
            set_focus_hud_mode,
            set_focus_hud_compact,
            set_focus_hud_auto_show,
            rearm_focus_hud,
            set_focus_hud_timer_active,
            show_bunny_overlay,
            hide_bunny_overlay,
            resize_bunny_overlay,
            get_pending_bunny_reason,
            send_desktop_notification,
            set_tray_tooltip,
            get_system_idle_seconds,
            get_autostart_enabled,
            set_autostart_enabled,
            is_main_window_focused,
            minimize_window,
            toggle_maximize_window,
            is_window_maximized,
            close_window,
            start_window_drag,
            check_desktop_update,
            install_desktop_update,
            get_pending_book_files,
            read_local_book_file,
            get_books_watch_status,
            pick_books_watch_folder,
            set_books_watch_folder,
            clear_books_watch_folder,
            scan_books_watch_folder,
            mark_watched_book_imported,
            get_system_hardware,
            get_local_tts_catalog,
            install_local_tts_model,
            cancel_local_tts_install,
            uninstall_local_tts_model,
            synthesize_local_tts,
            stop_local_tts_servers,
            pick_tts_reference_audio,
            get_pending_apkg_files,
            read_local_apkg_file,
            get_cached_flashcard_media,
            cache_flashcard_media,
            get_flashcard_media_cache_stats,
            clear_flashcard_media_cache,
            open_micro_review,
            toggle_micro_review,
            get_pending_micro_review,
            get_offline_storage_status,
            sync_offline_mirror,
            search_offline_mirror,
            list_offline_items,
            enqueue_offline_outbox,
            get_offline_outbox,
            remove_offline_outbox_item,
            pick_vault_export_folder,
            set_storage_config,
            pick_backup_folder,
            export_markdown_vault,
            create_local_backup,
            open_local_folder,
            probe_local_ai,
            ask_local_ai,
            get_local_mcp_status,
            configure_local_mcp,
            get_pending_deep_link_route,
            refresh_windows_jump_list,
            get_chrome_profiles,
            open_chrome_browser,
            open_side_browser,
            update_side_browser_bounds,
            navigate_side_browser,
            side_browser_action,
            hide_side_browser,
            close_side_browser,
            get_side_browser_state,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Marginalia desktop application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<LocalTtsState>() {
                    stop_all_servers(&state);
                }
                if let Some(state) = app.try_state::<LocalMcpState>() {
                    stop_local_mcp_server(&state);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{
        clamp_bunny_overlay_height, extract_oauth_callback_redirect, is_allowed_external_url,
        is_safe_app_route, should_auto_show_focus_hud,
    };

    #[test]
    fn clamps_bunny_overlay_height_for_multiline_cards() {
        assert_eq!(clamp_bunny_overlay_height(120.0), 220.0);
        assert_eq!(clamp_bunny_overlay_height(310.0), 310.0);
        assert_eq!(clamp_bunny_overlay_height(900.0), 560.0);
        assert_eq!(clamp_bunny_overlay_height(f64::NAN), 260.0);
    }

    #[test]
    fn focus_hud_auto_show_requires_active_timer_and_no_dismissal() {
        // Active timer + auto-show on + not dismissed -> auto-show
        assert!(should_auto_show_focus_hud(true, true, false));
        // Reset / idle timer -> never auto-show
        assert!(!should_auto_show_focus_hud(true, false, false));
        // Explicitly dismissed with X -> never auto-show until re-armed
        assert!(!should_auto_show_focus_hud(true, true, true));
        // Setting turned off -> never auto-show
        assert!(!should_auto_show_focus_hud(false, true, false));
    }

    #[test]
    fn allows_http_and_https_urls() {
        assert!(is_allowed_external_url("https://example.com/article"));
        assert!(is_allowed_external_url("HTTP://localhost:5173/notes"));
        assert!(is_allowed_external_url("  https://marginalia.dev  "));
    }

    #[test]
    fn rejects_non_http_schemes() {
        assert!(!is_allowed_external_url(""));
        assert!(!is_allowed_external_url("   "));
        assert!(!is_allowed_external_url("javascript:alert(1)"));
        assert!(!is_allowed_external_url("file:///C:/Windows/System32/cmd.exe"));
        assert!(!is_allowed_external_url("data:text/html,<h1>hi</h1>"));
    }

    #[test]
    fn validates_internal_navigation_routes() {
        assert!(is_safe_app_route("/notes"));
        assert!(is_safe_app_route("/highlights/abc123"));
        assert!(!is_safe_app_route(""));
        assert!(!is_safe_app_route("//evil.example"));
        assert!(!is_safe_app_route("https://evil.example"));
    }

    #[test]
    fn intercepts_production_oauth_callback_and_redirects_to_local_origin() {
        let cb: tauri::Url = "https://highlighter-web-gdqs.vercel.app/?code=abc123xyz"
            .parse()
            .unwrap();
        assert_eq!(
            extract_oauth_callback_redirect(&cb, false).as_deref(),
            Some("http://tauri.localhost/signin?code=abc123xyz")
        );
        assert_eq!(
            extract_oauth_callback_redirect(&cb, true).as_deref(),
            Some("http://localhost:5173/signin?code=abc123xyz")
        );

        let no_code: tauri::Url = "https://highlighter-web-gdqs.vercel.app/notes"
            .parse()
            .unwrap();
        assert!(extract_oauth_callback_redirect(&no_code, false).is_none());

        let other_host: tauri::Url = "https://accounts.google.com/o/oauth2/auth?code=123"
            .parse()
            .unwrap();
        assert!(extract_oauth_callback_redirect(&other_host, false).is_none());
    }
}
