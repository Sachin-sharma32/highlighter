import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export const DEFAULT_DESKTOP_RELEASES_URL =
  "https://github.com/Sachin-sharma32/highlighter/releases/latest";

const EVENT_WINDOW_MAXIMIZED = "desktop://window-maximized";
const EVENT_UPDATE_PROGRESS = "desktop://update-progress";
const EVENT_CHECK_UPDATES = "desktop://check-updates";
const EVENT_CAPTURE_PAYLOAD = "desktop://capture-payload";
const EVENT_SNIP_READY = "desktop://snip-ready";
const EVENT_SPOTLIGHT_OPENED = "desktop://spotlight-opened";
const EVENT_NAVIGATE = "desktop://navigate";
const EVENT_SHORTCUTS_UPDATED = "desktop://shortcuts-updated";
const EVENT_BUNNY_SUMMON = "desktop://bunny-summon";
const EVENT_HUD_RESET_MODE = "desktop://hud-reset-mode";
const DOM_CHECK_UPDATES_EVENT = "marginalia:desktop-check-updates";

export type FocusHudMode = "pill" | "controls" | "tasks";

export interface DesktopInfo {
  platform: string;
  arch: string;
  version: string;
  isDev: boolean;
  alwaysOnTop: boolean;
}

export interface DesktopShortcuts {
  captureSelection: string;
  screenOcr: string;
  spotlight: string;
}

export interface ForegroundAppInfo {
  windowTitle: string;
  processName: string;
  appName: string;
  executablePath: string | null;
}

export interface DesktopCapturePayload {
  mode: "highlight" | "ocr";
  text: string;
  source: ForegroundAppInfo;
  capturedAt: number;
}

export interface DesktopSnipPreview {
  imageDataUrl: string;
  screenX: number;
  screenY: number;
  width: number;
  height: number;
  source: ForegroundAppInfo;
}

export interface DesktopUpdateInfo {
  currentVersion: string;
  version: string;
  notes: string | null;
  publishedAt: string | null;
}

export interface DesktopUpdateProgress {
  downloaded: number;
  total: number | null;
}

/**
 * Returns true when the web dashboard is running inside the native Tauri v2 shell.
 */
export function isDesktopApp(): boolean {
  if (typeof window === "undefined") return false;
  return isTauri();
}

/**
 * Returns the configured Windows installer/release URL, falling back to the
 * repository's latest GitHub Releases page.
 */
export function getDesktopDownloadUrl(overrideUrl?: string): string {
  const configured =
    overrideUrl ??
    (import.meta.env.VITE_DESKTOP_DOWNLOAD_URL as string | undefined);
  if (configured && isAllowedExternalUrl(configured)) {
    return configured.trim();
  }
  return DEFAULT_DESKTOP_RELEASES_URL;
}

/**
 * Best-effort check for whether the current browser is running on Windows.
 */
export function isWindowsClient(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  return /windows/i.test(ua);
}

/**
 * Validates that a URL is an explicit http:// or https:// external link.
 */
export function isAllowedExternalUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function getDesktopInfo(): Promise<DesktopInfo | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<DesktopInfo>("desktop_info");
  } catch {
    return null;
  }
}

export async function setDesktopAlwaysOnTop(
  enabled: boolean,
): Promise<boolean> {
  if (!isDesktopApp()) return false;
  return invoke<boolean>("set_always_on_top", { enabled });
}

export async function showDesktopWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("show_main_window");
}

export async function hideDesktopToTray(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("hide_to_tray");
}

export async function minimizeDesktopWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("minimize_window");
}

export async function toggleMaximizeDesktopWindow(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  return invoke<boolean>("toggle_maximize_window");
}

export async function isDesktopWindowMaximized(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  try {
    return await invoke<boolean>("is_window_maximized");
  } catch {
    return false;
  }
}

export async function closeDesktopWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("close_window");
}

export async function startDesktopWindowDrag(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("start_window_drag");
}

export async function subscribeDesktopMaximized(
  onChange: (maximized: boolean) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    const unlisten = await listen<boolean>(EVENT_WINDOW_MAXIMIZED, (event) => {
      onChange(Boolean(event.payload));
    });
    return unlisten;
  } catch {
    return () => {};
  }
}

export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
  if (!isDesktopApp()) return null;
  return invoke<DesktopUpdateInfo | null>("check_desktop_update");
}

export async function installDesktopUpdate(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("install_desktop_update");
}

export async function subscribeDesktopUpdateProgress(
  onProgress: (progress: DesktopUpdateProgress) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<DesktopUpdateProgress>(
      EVENT_UPDATE_PROGRESS,
      (event) => {
        onProgress(event.payload);
      },
    );
  } catch {
    return () => {};
  }
}

export async function subscribeDesktopCheckUpdatesRequest(
  onRequest: () => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  const handleDomEvent = () => onRequest();
  window.addEventListener(DOM_CHECK_UPDATES_EVENT, handleDomEvent);

  let unlistenTauri: (() => void) | null = null;
  try {
    unlistenTauri = await listen(EVENT_CHECK_UPDATES, () => {
      onRequest();
    });
  } catch {
    unlistenTauri = null;
  }

  return () => {
    window.removeEventListener(DOM_CHECK_UPDATES_EVENT, handleDomEvent);
    unlistenTauri?.();
  };
}

export function requestManualDesktopUpdateCheck(): void {
  if (!isDesktopApp() || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DOM_CHECK_UPDATES_EVENT));
}

export async function getDesktopShortcuts(): Promise<DesktopShortcuts | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<DesktopShortcuts>("get_desktop_shortcuts");
  } catch {
    return null;
  }
}

export async function updateDesktopShortcuts(
  shortcuts: DesktopShortcuts,
): Promise<DesktopShortcuts> {
  if (!isDesktopApp()) return shortcuts;
  return invoke<DesktopShortcuts>("update_desktop_shortcuts", { shortcuts });
}

export async function resetDesktopShortcuts(): Promise<DesktopShortcuts | null> {
  if (!isDesktopApp()) return null;
  return invoke<DesktopShortcuts>("reset_desktop_shortcuts");
}

export async function subscribeDesktopShortcutsUpdated(
  onChange: (shortcuts: DesktopShortcuts) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<DesktopShortcuts>(EVENT_SHORTCUTS_UPDATED, (event) => {
      onChange(event.payload);
    });
  } catch {
    return () => {};
  }
}

export async function getPendingCapture(): Promise<DesktopCapturePayload | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<DesktopCapturePayload | null>("get_pending_capture");
  } catch {
    return null;
  }
}

export async function startScreenSnip(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("start_screen_snip");
}

export async function getPendingSnip(): Promise<DesktopSnipPreview | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<DesktopSnipPreview | null>("get_pending_snip");
  } catch {
    return null;
  }
}

export async function completeScreenSnip(rect: {
  x: number;
  y: number;
  width: number;
  height: number;
}): Promise<DesktopCapturePayload | null> {
  if (!isDesktopApp()) return null;
  return invoke<DesktopCapturePayload>("complete_screen_snip", rect);
}

export async function cancelScreenSnip(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("cancel_screen_snip");
}

export async function hideOverlayWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("hide_overlay_window");
}

export async function openMainRoute(path: string): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("open_main_route", { path });
}

export async function openDesktopSpotlight(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("open_spotlight");
}

export async function toggleDesktopFocusHud(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  return invoke<boolean>("toggle_focus_hud");
}

export async function setDesktopFocusHudMode(
  mode: FocusHudMode,
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("set_focus_hud_mode", { mode });
}

export async function setDesktopFocusHudCompact(
  compact: boolean,
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("set_focus_hud_compact", { compact });
}

export async function setDesktopFocusHudAutoShow(
  enabled: boolean,
): Promise<boolean> {
  if (!isDesktopApp()) return false;
  return invoke<boolean>("set_focus_hud_auto_show", { enabled });
}

export async function subscribeDesktopHudResetMode(
  onReset: (mode: FocusHudMode) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<string>(EVENT_HUD_RESET_MODE, (event) => {
      const next: FocusHudMode =
        event.payload === "controls" || event.payload === "tasks"
          ? event.payload
          : "pill";
      onReset(next);
    });
  } catch {
    return () => {};
  }
}

export async function showDesktopBunnyOverlay(
  reason = "reminder",
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("show_bunny_overlay", { reason });
}

export async function hideDesktopBunnyOverlay(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("hide_bunny_overlay");
}

export async function sendDesktopNotification(
  title: string,
  body: string,
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("send_desktop_notification", { title, body });
}

export async function setDesktopTrayTooltip(tooltip: string): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("set_tray_tooltip", { tooltip });
}

export async function getSystemIdleSeconds(): Promise<number> {
  if (!isDesktopApp()) return 0;
  try {
    return await invoke<number>("get_system_idle_seconds");
  } catch {
    return 0;
  }
}

export async function getDesktopAutostartEnabled(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  try {
    return await invoke<boolean>("get_autostart_enabled");
  } catch {
    return false;
  }
}

export async function setDesktopAutostartEnabled(
  enabled: boolean,
): Promise<boolean> {
  if (!isDesktopApp()) return false;
  return invoke<boolean>("set_autostart_enabled", { enabled });
}

export async function isDesktopMainWindowFocused(): Promise<boolean> {
  if (!isDesktopApp()) return true;
  try {
    return await invoke<boolean>("is_main_window_focused");
  } catch {
    return true;
  }
}

export async function subscribeDesktopBunnySummon(
  onSummon: (reason: string) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<string>(EVENT_BUNNY_SUMMON, (event) => {
      onSummon(typeof event.payload === "string" ? event.payload : "reminder");
    });
  } catch {
    return () => {};
  }
}

export async function subscribeDesktopCapturePayload(
  onPayload: (payload: DesktopCapturePayload) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<DesktopCapturePayload>(
      EVENT_CAPTURE_PAYLOAD,
      (event) => {
        onPayload(event.payload);
      },
    );
  } catch {
    return () => {};
  }
}

export async function subscribeDesktopSnipReady(
  onPreview: (preview: DesktopSnipPreview) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<DesktopSnipPreview>(EVENT_SNIP_READY, (event) => {
      onPreview(event.payload);
    });
  } catch {
    return () => {};
  }
}

export async function subscribeDesktopSpotlightOpened(
  onOpen: () => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen(EVENT_SPOTLIGHT_OPENED, () => {
      onOpen();
    });
  } catch {
    return () => {};
  }
}

export async function subscribeDesktopNavigate(
  onNavigate: (path: string) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<string>(EVENT_NAVIGATE, (event) => {
      if (typeof event.payload === "string") {
        onNavigate(event.payload);
      }
    });
  } catch {
    return () => {};
  }
}

/**
 * Opens an external http(s) URL in the OS default browser when running inside
 * the Tauri desktop shell, or in a new browser tab when running on the web.
 */
export async function openExternalUrl(url: string): Promise<boolean> {
  const trimmed = url.trim();
  if (!isAllowedExternalUrl(trimmed)) return false;

  if (isDesktopApp()) {
    await invoke("open_external_url", { url: trimmed });
    return true;
  }

  if (typeof window !== "undefined") {
    window.open(trimmed, "_blank", "noopener,noreferrer");
    return true;
  }
  return false;
}

/**
 * Activates desktop-only runtime hooks (data attribute + external link routing).
 * No-op when running in a standard web browser. Returns a cleanup callback.
 */
export function initDesktopRuntime(): () => void {
  if (!isDesktopApp() || typeof document === "undefined") {
    return () => {};
  }

  document.documentElement.dataset.desktop = "true";

  const handleClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;

    const anchor = target.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) return;

    const href = anchor.getAttribute("href")?.trim() ?? "";
    if (!isAllowedExternalUrl(href)) return;

    const isSameOrigin = (() => {
      try {
        return new URL(href).origin === window.location.origin;
      } catch {
        return false;
      }
    })();

    if (anchor.target === "_blank" || !isSameOrigin) {
      event.preventDefault();
      void openExternalUrl(href).catch(() => {
        window.open(href, "_blank", "noopener,noreferrer");
      });
    }
  };

  document.addEventListener("click", handleClick);
  return () => {
    document.removeEventListener("click", handleClick);
    delete document.documentElement.dataset.desktop;
  };
}
