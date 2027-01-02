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
const EVENT_BUNNY_DISMISSED = "desktop://bunny-dismissed";
const EVENT_HUD_RESET_MODE = "desktop://hud-reset-mode";
const EVENT_OPEN_BOOK_FILE = "desktop://open-book-file";
const EVENT_WATCHED_BOOKS_FOUND = "desktop://watched-books-found";
const EVENT_LOCAL_TTS_PROGRESS = "desktop://local-tts-progress";
const EVENT_OPEN_APKG_FILE = "desktop://open-apkg-file";
const EVENT_MICRO_REVIEW_OPENED = "desktop://micro-review-opened";
const EVENT_SIDE_BROWSER_STATE = "desktop://side-browser-state";
const EVENT_SIDE_BROWSER_NEW_TAB = "desktop://side-browser-new-tab";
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
  microReview: string;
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

export interface LocalBookFilePayload {
  path: string;
  fileName: string;
  extension: string;
  sizeBytes: number;
  base64: string;
}

export interface BookWatchStatus {
  folderPath: string | null;
  autoWatch: boolean;
  importedCount: number;
  lastScanAt: number | null;
  lastError: string | null;
}

export interface WatchedBookCandidate {
  path: string;
  fileName: string;
  extension: string;
  sizeBytes: number;
  fingerprint: string;
}

export interface SystemHardware {
  cpuName: string;
  cpuCores: number;
  totalRamGb: number;
  availableRamGb: number;
  gpuName: string | null;
  gpuVendor: string;
  gpuVramGb: number;
  freeDiskGb: number;
  hasDiscreteGpu: boolean;
}

export interface ModelCompatibility {
  tier: "recommended" | "good" | "slower" | "insufficient";
  badge: string;
  reason: string;
}

export interface LocalTtsVoiceOption {
  id: string;
  label: string;
  note: string;
}

export interface LocalTtsModelInfo {
  id: string;
  name: string;
  subtitle: string;
  sizeLabel: string;
  requiredDiskGb: number;
  license: string;
  runtime: "builtin" | "orpheus" | "f5-tts";
  supportsEmotionTags: boolean;
  supportsVoiceClone: boolean;
  installed: boolean;
  installing: boolean;
  running: boolean;
  diskBytes: number;
  compatibility: ModelCompatibility;
  voices: LocalTtsVoiceOption[];
}

export interface LocalTtsCatalogResponse {
  hardware: SystemHardware;
  storageDir: string;
  models: LocalTtsModelInfo[];
}

export interface LocalTtsProgressEvent {
  modelId: string;
  stage:
    | "starting"
    | "downloading"
    | "extracting"
    | "installing-runtime"
    | "warming-up"
    | "done"
    | "cancelled"
    | "error";
  percent: number;
  downloadedBytes: number;
  totalBytes: number | null;
  message: string;
}

export interface LocalTtsAudioResult {
  audioBase64: string;
  mimeType: string;
  modelId: string;
}

export interface LocalApkgFilePayload {
  path: string;
  fileName: string;
  extension: string;
  sizeBytes: number;
  base64: string;
}

export interface CachedMediaItem {
  filename: string;
  mimeType: string;
  base64: string;
}

export interface FlashcardMediaCacheStats {
  fileCount: number;
  totalBytes: number;
  cacheDir: string;
}

export interface MicroReviewOpenPayload {
  deckId: string | null;
  reason: string;
}

export interface StorageConfig {
  vaultFolderPath: string | null;
  autoVaultSync: boolean;
  backupFolderPath: string | null;
  autoDailyBackup: boolean;
  backupRetentionCount: number;
  lastVaultExportAt: number | null;
  lastBackupAt: number | null;
}

export interface MirrorHighlight {
  id: string;
  title: string;
  url: string;
  text: string;
  note?: string | null;
  color: string;
  tags: string[];
  sourceType?: string | null;
  createdAt: number;
  updatedAt?: number | null;
}

export interface MirrorNote {
  id: string;
  title: string;
  noteType: string;
  markdown: string;
  plainText: string;
  createdAt: number;
  updatedAt: number;
}

export interface MirrorBookHighlight {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterTitle: string;
  text: string;
  note?: string | null;
  color: string;
  createdAt: number;
}

export interface MirrorTodo {
  id: string;
  text: string;
  done: boolean;
  dueAt?: number | null;
  link?: string | null;
  linkTitle?: string | null;
  createdAt: number;
}

export interface MirrorCollection {
  id: string;
  name: string;
}

export interface OfflineLibrarySnapshot {
  userEmail?: string | null;
  highlights: MirrorHighlight[];
  notes: MirrorNote[];
  bookHighlights: MirrorBookHighlight[];
  todos: MirrorTodo[];
  collections: MirrorCollection[];
}

export interface OfflineMirrorStats {
  dbPath: string;
  dbSizeBytes: number;
  lastSyncedAt: number | null;
  userEmail: string | null;
  highlightCount: number;
  noteCount: number;
  bookHighlightCount: number;
  todoCount: number;
  collectionCount: number;
  pendingOutboxCount: number;
}

export interface LocalBackupEntry {
  fileName: string;
  path: string;
  sizeBytes: number;
  createdAt: number;
}

export interface OfflineStorageStatus {
  mirror: OfflineMirrorStats;
  config: StorageConfig;
  effectiveBackupDir: string;
  backups: LocalBackupEntry[];
}

export interface OfflineSearchHit {
  kind: "highlight" | "note" | "book_highlight" | "todo";
  itemId: string;
  title: string;
  body: string;
  subtitle: string;
}

export interface OfflineOutboxItem {
  id: number;
  kind: "todo" | "note" | "highlight";
  payloadJson: string;
  createdAt: number;
}

export interface VaultExportResult {
  folderPath: string;
  filesWritten: number;
  filesUnchanged: number;
  exportedAt: number;
}

export interface LocalAiProviderProbe {
  provider: "ollama" | "lmstudio" | string;
  baseUrl: string;
  reachable: boolean;
  models: string[];
  error: string | null;
}

export interface LocalAiChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface LocalAiAnswer {
  answer: string;
  model: string;
  provider: string;
}

export interface LocalMcpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  endpointUrl: string;
  lastError: string | null;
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

export async function revealOverlayWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("reveal_overlay_window");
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

export async function rearmDesktopFocusHud(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("rearm_focus_hud");
}

export async function setDesktopFocusHudTimerActive(
  active: boolean,
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("set_focus_hud_timer_active", { active });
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

export async function hideDesktopBunnyOverlay(
  broadcastToMain = false,
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("hide_bunny_overlay", { broadcastToMain });
}

export async function resizeDesktopBunnyOverlay(height: number): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("resize_bunny_overlay", { height });
}

export async function getPendingDesktopBunnyReason(): Promise<string> {
  if (!isDesktopApp()) return "reminder";
  try {
    return await invoke<string>("get_pending_bunny_reason");
  } catch {
    return "reminder";
  }
}

export async function subscribeDesktopBunnyDismissed(
  onDismissed: () => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen(EVENT_BUNNY_DISMISSED, () => {
      onDismissed();
    });
  } catch {
    return () => {};
  }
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

export async function getPendingBookFiles(): Promise<string[]> {
  if (!isDesktopApp()) return [];
  try {
    return await invoke<string[]>("get_pending_book_files");
  } catch {
    return [];
  }
}

export async function readLocalBookFile(
  path: string,
): Promise<LocalBookFilePayload> {
  return invoke<LocalBookFilePayload>("read_local_book_file", { path });
}

export async function getBooksWatchStatus(): Promise<BookWatchStatus | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<BookWatchStatus>("get_books_watch_status");
  } catch {
    return null;
  }
}

export async function pickBooksWatchFolder(): Promise<BookWatchStatus | null> {
  if (!isDesktopApp()) return null;
  return invoke<BookWatchStatus | null>("pick_books_watch_folder");
}

export async function setBooksWatchFolder(options: {
  folderPath?: string | null;
  autoWatch?: boolean;
}): Promise<BookWatchStatus | null> {
  if (!isDesktopApp()) return null;
  return invoke<BookWatchStatus>("set_books_watch_folder", {
    folderPath: options.folderPath,
    autoWatch: options.autoWatch,
  });
}

export async function clearBooksWatchFolder(): Promise<BookWatchStatus | null> {
  if (!isDesktopApp()) return null;
  return invoke<BookWatchStatus>("clear_books_watch_folder");
}

export async function scanBooksWatchFolder(): Promise<WatchedBookCandidate[]> {
  if (!isDesktopApp()) return [];
  return invoke<WatchedBookCandidate[]>("scan_books_watch_folder");
}

export async function markWatchedBookImported(
  path: string,
  fingerprint: string,
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("mark_watched_book_imported", { path, fingerprint });
}

export async function subscribeDesktopOpenBookFile(
  onPath: (path: string) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<string>(EVENT_OPEN_BOOK_FILE, (event) => {
      if (typeof event.payload === "string" && event.payload.trim()) {
        onPath(event.payload);
      }
    });
  } catch {
    return () => {};
  }
}

export async function subscribeDesktopWatchedBooksFound(
  onCandidates: (candidates: WatchedBookCandidate[]) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<WatchedBookCandidate[]>(
      EVENT_WATCHED_BOOKS_FOUND,
      (event) => {
        if (Array.isArray(event.payload) && event.payload.length > 0) {
          onCandidates(event.payload);
        }
      },
    );
  } catch {
    return () => {};
  }
}

export async function getSystemHardware(): Promise<SystemHardware | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<SystemHardware>("get_system_hardware");
  } catch {
    return null;
  }
}

export async function getLocalTtsCatalog(): Promise<LocalTtsCatalogResponse | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<LocalTtsCatalogResponse>("get_local_tts_catalog");
  } catch {
    return null;
  }
}

export async function installLocalTtsModel(modelId: string): Promise<void> {
  await invoke("install_local_tts_model", { modelId });
}

export async function cancelLocalTtsInstall(modelId: string): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("cancel_local_tts_install", { modelId });
}

export async function uninstallLocalTtsModel(modelId: string): Promise<void> {
  await invoke("uninstall_local_tts_model", { modelId });
}

export async function synthesizeLocalTts(params: {
  modelId: string;
  text: string;
  voice?: string;
  refAudioPath?: string;
  refText?: string;
}): Promise<LocalTtsAudioResult> {
  return invoke<LocalTtsAudioResult>("synthesize_local_tts", {
    modelId: params.modelId,
    text: params.text,
    voice: params.voice ?? null,
    refAudioPath: params.refAudioPath || null,
    refText: params.refText || null,
  });
}

export async function stopLocalTtsServers(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("stop_local_tts_servers");
}

export async function pickTtsReferenceAudio(): Promise<string | null> {
  if (!isDesktopApp()) return null;
  return invoke<string | null>("pick_tts_reference_audio");
}

export async function subscribeLocalTtsProgress(
  onProgress: (event: LocalTtsProgressEvent) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<LocalTtsProgressEvent>(
      EVENT_LOCAL_TTS_PROGRESS,
      (event) => {
        onProgress(event.payload);
      },
    );
  } catch {
    return () => {};
  }
}

export async function getPendingApkgFiles(): Promise<string[]> {
  if (!isDesktopApp()) return [];
  try {
    return await invoke<string[]>("get_pending_apkg_files");
  } catch {
    return [];
  }
}

export async function readLocalApkgFile(
  path: string,
): Promise<LocalApkgFilePayload> {
  return invoke<LocalApkgFilePayload>("read_local_apkg_file", { path });
}

export async function subscribeDesktopOpenApkgFile(
  onPath: (path: string) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<string>(EVENT_OPEN_APKG_FILE, (event) => {
      if (typeof event.payload === "string" && event.payload.trim()) {
        onPath(event.payload);
      }
    });
  } catch {
    return () => {};
  }
}

export async function getCachedFlashcardMedia(
  filenames: string[],
): Promise<Record<string, CachedMediaItem>> {
  if (!isDesktopApp() || filenames.length === 0) return {};
  try {
    return await invoke<Record<string, CachedMediaItem>>(
      "get_cached_flashcard_media",
      { filenames },
    );
  } catch {
    return {};
  }
}

export async function cacheFlashcardMedia(
  entries: Array<{ filename: string; remoteUrl: string }>,
): Promise<number> {
  if (!isDesktopApp() || entries.length === 0) return 0;
  try {
    return await invoke<number>("cache_flashcard_media", { entries });
  } catch {
    return 0;
  }
}

export async function getFlashcardMediaCacheStats(): Promise<FlashcardMediaCacheStats | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<FlashcardMediaCacheStats>(
      "get_flashcard_media_cache_stats",
    );
  } catch {
    return null;
  }
}

export async function clearFlashcardMediaCache(): Promise<number> {
  if (!isDesktopApp()) return 0;
  return invoke<number>("clear_flashcard_media_cache");
}

export async function openDesktopMicroReview(options?: {
  deckId?: string | null;
  reason?: string;
  activate?: boolean;
}): Promise<boolean> {
  if (!isDesktopApp()) return false;
  return invoke<boolean>("open_micro_review", {
    deckId: options?.deckId ?? null,
    reason: options?.reason ?? "manual",
    activate: options?.activate ?? true,
  });
}

export async function toggleDesktopMicroReview(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  return invoke<boolean>("toggle_micro_review");
}

export async function getPendingMicroReview(): Promise<MicroReviewOpenPayload | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<MicroReviewOpenPayload>("get_pending_micro_review");
  } catch {
    return null;
  }
}

export async function subscribeDesktopMicroReviewOpened(
  onOpen: (payload: MicroReviewOpenPayload) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<MicroReviewOpenPayload>(
      EVENT_MICRO_REVIEW_OPENED,
      (event) => {
        onOpen(event.payload);
      },
    );
  } catch {
    return () => {};
  }
}

export async function getOfflineStorageStatus(): Promise<OfflineStorageStatus | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<OfflineStorageStatus>("get_offline_storage_status");
  } catch {
    return null;
  }
}

export async function syncOfflineMirror(
  snapshot: OfflineLibrarySnapshot,
): Promise<OfflineMirrorStats | null> {
  if (!isDesktopApp()) return null;
  return invoke<OfflineMirrorStats>("sync_offline_mirror", { snapshot });
}

export async function searchOfflineMirror(
  query: string,
  limit = 30,
): Promise<OfflineSearchHit[]> {
  if (!isDesktopApp()) return [];
  try {
    return await invoke<OfflineSearchHit[]>("search_offline_mirror", {
      query,
      limit,
    });
  } catch {
    return [];
  }
}

export async function listOfflineItems(
  kind: "highlight" | "note" | "book_highlight" | "todo",
  limit = 80,
): Promise<OfflineSearchHit[]> {
  if (!isDesktopApp()) return [];
  try {
    return await invoke<OfflineSearchHit[]>("list_offline_items", {
      kind,
      limit,
    });
  } catch {
    return [];
  }
}

export async function enqueueOfflineOutbox(
  kind: "todo" | "note" | "highlight",
  payload: Record<string, unknown>,
): Promise<OfflineOutboxItem | null> {
  if (!isDesktopApp()) return null;
  return invoke<OfflineOutboxItem>("enqueue_offline_outbox", {
    kind,
    payloadJson: JSON.stringify(payload),
  });
}

export async function getOfflineOutbox(): Promise<OfflineOutboxItem[]> {
  if (!isDesktopApp()) return [];
  try {
    return await invoke<OfflineOutboxItem[]>("get_offline_outbox");
  } catch {
    return [];
  }
}

export async function removeOfflineOutboxItem(id: number): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("remove_offline_outbox_item", { id });
}

export async function pickVaultExportFolder(): Promise<StorageConfig | null> {
  if (!isDesktopApp()) return null;
  return invoke<StorageConfig | null>("pick_vault_export_folder");
}

export async function setDesktopStorageConfig(patch: {
  vaultFolderPath?: string;
  autoVaultSync?: boolean;
  backupFolderPath?: string;
  autoDailyBackup?: boolean;
  backupRetentionCount?: number;
}): Promise<StorageConfig | null> {
  if (!isDesktopApp()) return null;
  return invoke<StorageConfig>("set_storage_config", patch);
}

export async function pickBackupFolder(): Promise<StorageConfig | null> {
  if (!isDesktopApp()) return null;
  return invoke<StorageConfig | null>("pick_backup_folder");
}

export async function exportMarkdownVault(
  snapshot: OfflineLibrarySnapshot,
): Promise<VaultExportResult> {
  return invoke<VaultExportResult>("export_markdown_vault", { snapshot });
}

export async function createLocalBackup(
  snapshot: OfflineLibrarySnapshot,
): Promise<LocalBackupEntry> {
  return invoke<LocalBackupEntry>("create_local_backup", { snapshot });
}

export async function openLocalFolder(path: string): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("open_local_folder", { path });
}

export async function probeLocalAi(options?: {
  ollamaUrl?: string;
  lmstudioUrl?: string;
}): Promise<LocalAiProviderProbe[]> {
  if (!isDesktopApp()) return [];
  try {
    return await invoke<LocalAiProviderProbe[]>("probe_local_ai", {
      ollamaUrl: options?.ollamaUrl ?? null,
      lmstudioUrl: options?.lmstudioUrl ?? null,
    });
  } catch {
    return [];
  }
}

export async function askLocalAi(params: {
  provider: string;
  baseUrl: string;
  model: string;
  systemPrompt: string;
  messages: LocalAiChatMessage[];
}): Promise<LocalAiAnswer> {
  return invoke<LocalAiAnswer>("ask_local_ai", params);
}

export async function getLocalMcpStatus(): Promise<LocalMcpStatus | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<LocalMcpStatus>("get_local_mcp_status");
  } catch {
    return null;
  }
}

export async function configureLocalMcp(params: {
  enabled: boolean;
  port?: number;
}): Promise<LocalMcpStatus | null> {
  if (!isDesktopApp()) return null;
  return invoke<LocalMcpStatus>("configure_local_mcp", {
    enabled: params.enabled,
    port: params.port ?? null,
  });
}

export async function getPendingDeepLinkRoute(): Promise<string | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<string | null>("get_pending_deep_link_route");
  } catch {
    return null;
  }
}

export async function refreshWindowsJumpList(): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("refresh_windows_jump_list");
}

export interface ChromeProfileInfo {
  directory: string;
  name: string;
  email: string | null;
  isLastUsed: boolean;
}

export interface ChromeProfilesResponse {
  installed: boolean;
  executablePath: string | null;
  activeProfile: string | null;
  profiles: ChromeProfileInfo[];
}

export interface ChromeLaunchResult {
  profileDirectory: string;
  profileName: string;
}

export interface SideBrowserSnapshot {
  tabId: string;
  url: string;
  title: string;
  loading: boolean;
  visible: boolean;
}

export interface SideBrowserNewTabEvent {
  url: string;
  sourceTabId: string;
}

export interface SideBrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function openSideBrowser(
  tabId: string,
  bounds: SideBrowserBounds,
  url?: string,
): Promise<SideBrowserSnapshot> {
  if (!isDesktopApp()) {
    throw new Error(
      "Embedded side-panel browser is only available in the Windows desktop app.",
    );
  }
  return await invoke<SideBrowserSnapshot>("open_side_browser", {
    tabId,
    url: url ?? null,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  });
}

export async function updateSideBrowserBounds(
  tabId: string,
  bounds: SideBrowserBounds & { visible: boolean },
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("update_side_browser_bounds", {
    tabId,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    visible: bounds.visible,
  });
}

export async function navigateSideBrowser(
  tabId: string,
  input: string,
): Promise<SideBrowserSnapshot> {
  if (!isDesktopApp()) {
    throw new Error(
      "Embedded side-panel browser is only available in the Windows desktop app.",
    );
  }
  return await invoke<SideBrowserSnapshot>("navigate_side_browser", {
    tabId,
    input,
  });
}

export async function runSideBrowserAction(
  tabId: string,
  action: "back" | "forward" | "reload" | "stop",
): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("side_browser_action", { tabId, action });
}

export async function hideSideBrowser(tabId?: string): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("hide_side_browser", { tabId: tabId ?? null }).catch(() => {});
}

export async function closeSideBrowser(tabId?: string): Promise<void> {
  if (!isDesktopApp()) return;
  await invoke("close_side_browser", { tabId: tabId ?? null }).catch(() => {});
}

export async function getSideBrowserState(
  tabId: string,
): Promise<SideBrowserSnapshot | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<SideBrowserSnapshot>("get_side_browser_state", {
      tabId,
    });
  } catch {
    return null;
  }
}

export async function subscribeSideBrowserState(
  onChange: (snapshot: SideBrowserSnapshot) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<SideBrowserSnapshot>(
      EVENT_SIDE_BROWSER_STATE,
      (event) => {
        onChange(event.payload);
      },
    );
  } catch {
    return () => {};
  }
}

export async function subscribeSideBrowserNewTab(
  onNewTab: (payload: SideBrowserNewTabEvent) => void,
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  try {
    return await listen<SideBrowserNewTabEvent>(
      EVENT_SIDE_BROWSER_NEW_TAB,
      (event) => {
        onNewTab(event.payload);
      },
    );
  } catch {
    return () => {};
  }
}

export async function getChromeProfiles(): Promise<ChromeProfilesResponse | null> {
  if (!isDesktopApp()) return null;
  try {
    return await invoke<ChromeProfilesResponse>("get_chrome_profiles");
  } catch {
    return null;
  }
}

export async function openChromeBrowser(opts?: {
  profileDirectory?: string;
  url?: string;
}): Promise<ChromeLaunchResult> {
  if (!isDesktopApp()) {
    throw new Error(
      "Chrome browser launcher is only available in the Windows desktop app.",
    );
  }
  return await invoke<ChromeLaunchResult>("open_chrome_browser", {
    profileDirectory: opts?.profileDirectory ?? null,
    url: opts?.url ?? null,
  });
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
