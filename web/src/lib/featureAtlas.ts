import type { DesktopShortcuts } from "./desktop";

export type FeatureCategory =
  | "capture"
  | "write"
  | "read"
  | "memory"
  | "ai-offline";

export type FeaturePlatform = "web" | "desktop" | "extension";

export type FeatureActionKind =
  | "route-notes"
  | "route-books"
  | "route-tasks"
  | "route-review"
  | "route-inbox"
  | "open-ask-ai"
  | "open-command-palette"
  | "open-connect-extension"
  | "open-settings-voice"
  | "open-settings-ai"
  | "open-settings-account"
  | "open-settings-notifications"
  | "open-settings-appearance"
  | "desktop-snip"
  | "desktop-spotlight"
  | "desktop-micro-review"
  | "desktop-focus-hud";

export interface FeatureAtlasItem {
  id: string;
  title: string;
  tagline: string;
  category: FeatureCategory;
  platforms: FeaturePlatform[];
  shortcutKey?: keyof DesktopShortcuts;
  staticShortcuts?: string[];
  actionLabel: string;
  desktopActionLabel?: string;
  action: FeatureActionKind;
  desktopAction?: FeatureActionKind;
}

export const ONBOARDING_DONE_KEY = "marginalia.onboarding.v1";
export const EXPLORED_FEATURES_KEY = "marginalia.exploredFeatures.v1";
export const FEATURE_ATLAS_CHANGE_EVENT = "marginalia-feature-atlas-change";

export const FEATURE_CATEGORIES: ReadonlyArray<{
  id: FeatureCategory | "all";
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "capture", label: "Capture" },
  { id: "write", label: "Write & Draw" },
  { id: "read", label: "Read & Listen" },
  { id: "memory", label: "Memory & Focus" },
  { id: "ai-offline", label: "AI & Offline" },
];

export const FEATURE_CATALOG: readonly FeatureAtlasItem[] = [
  {
    id: "web-highlights",
    title: "Web Highlights & YouTube Clips",
    tagline:
      "Highlight any article or save timestamped YouTube clips with transcripts straight into your Inbox.",
    category: "capture",
    platforms: ["web", "extension"],
    actionLabel: "Connect extension",
    action: "open-connect-extension",
  },
  {
    id: "global-capture",
    title: "Capture Text From Any App",
    tagline:
      "Select text inside PDFs, VS Code, Kindle, or Word and pull it straight into Marginalia with source attribution.",
    category: "capture",
    platforms: ["desktop"],
    shortcutKey: "captureSelection",
    actionLabel: "Customize shortcut",
    action: "open-settings-notifications",
  },
  {
    id: "screen-ocr",
    title: "Screen Snip + Windows OCR",
    tagline:
      "Drag over slides, videos, or unselectable images to extract text locally with Windows OCR.",
    category: "capture",
    platforms: ["desktop"],
    shortcutKey: "screenOcr",
    actionLabel: "Desktop shortcuts",
    desktopActionLabel: "Try Screen Snip",
    action: "open-settings-notifications",
    desktopAction: "desktop-snip",
  },
  {
    id: "spotlight",
    title: "Global Spotlight & Command Palette",
    tagline:
      "Search highlights, notes, books, and tasks instantly — or capture a quick task without switching windows.",
    category: "capture",
    platforms: ["web", "desktop"],
    shortcutKey: "spotlight",
    staticShortcuts: ["Ctrl+K"],
    actionLabel: "Open Command Palette",
    desktopActionLabel: "Launch Spotlight",
    action: "open-command-palette",
    desktopAction: "desktop-spotlight",
  },
  {
    id: "rich-editor",
    title: "Slash Commands & Fast Line Editing",
    tagline:
      "Type / for headings, checklists, callouts, images, or code — use Ctrl+Enter & Ctrl+Shift+Enter to insert lines below or above from mid-paragraph.",
    category: "write",
    platforms: ["web", "desktop"],
    staticShortcuts: ["/", "Ctrl+Enter", "Ctrl+Shift+Enter"],
    actionLabel: "Open Notes",
    action: "route-notes",
  },
  {
    id: "version-history",
    title: "Note Version History & Restore",
    tagline:
      "Every meaningful edit is automatically snapshotted. Preview past drafts or pin manual checkpoints and restore safely anytime.",
    category: "write",
    platforms: ["web", "desktop"],
    actionLabel: "Open a Note",
    action: "route-notes",
  },
  {
    id: "whiteboards-ink",
    title: "Whiteboards + Windows Ink Stylus",
    tagline:
      "Sketch diagrams on Excalidraw canvases with auto-freedraw on pen touch, tail-eraser support, and palm rejection.",
    category: "write",
    platforms: ["web", "desktop"],
    actionLabel: "Open Notes & Whiteboards",
    action: "route-notes",
  },
  {
    id: "ebooks",
    title: "E-Book Reader & Watched Folder",
    tagline:
      "Open .epub, .txt, and .md books directly from Windows Explorer or auto-import new files from a watched local folder.",
    category: "read",
    platforms: ["web", "desktop"],
    actionLabel: "Open Books",
    action: "route-books",
  },
  {
    id: "local-tts",
    title: "Expressive Local AI Voices (TTS)",
    tagline:
      "Listen to books and notes with hardware-matched local models (Kokoro-82M, Orpheus 3B, F5-TTS voice cloning) and live word highlighting.",
    category: "read",
    platforms: ["desktop", "web"],
    actionLabel: "Configure Voices",
    action: "open-settings-voice",
  },
  {
    id: "flashcards-anki",
    title: "Anki .apkg Import & FSRS Review",
    tagline:
      "Double-click .apkg decks to import cards with local media caching and review with Anki-grade FSRS-6 scheduling.",
    category: "memory",
    platforms: ["web", "desktop"],
    actionLabel: "Open Daily Review",
    action: "route-review",
  },
  {
    id: "micro-review",
    title: "Always-on-Top Micro-Review",
    tagline:
      "Knock out 2–3 due flashcards in a tiny floating card popup over any app — or automatically during Pomodoro breaks.",
    category: "memory",
    platforms: ["desktop"],
    shortcutKey: "microReview",
    actionLabel: "Open Review",
    desktopActionLabel: "Launch Micro-Review",
    action: "route-review",
    desktopAction: "desktop-micro-review",
  },
  {
    id: "focus-hud",
    title: "Floating Pomodoro HUD & Margin Bunny",
    tagline:
      "Start a Pomodoro and switch apps to get a compact top-center timer + expandable to-do tray, plus gentle Margin Bunny nudges.",
    category: "memory",
    platforms: ["desktop", "web"],
    actionLabel: "Open Tasks",
    desktopActionLabel: "Toggle Focus HUD",
    action: "route-tasks",
    desktopAction: "desktop-focus-hud",
  },
  {
    id: "ask-marginalia",
    title: "Ask Marginalia (Cloud + Local Ollama/LM Studio)",
    tagline:
      "Chat with your open note, highlight, or entire library using free cloud APIs or 100% offline local models via Ollama & LM Studio.",
    category: "ai-offline",
    platforms: ["web", "desktop"],
    actionLabel: "Open Ask Marginalia",
    action: "open-ask-ai",
  },
  {
    id: "offline-sqlite",
    title: "Offline SQLite Mirror, Vault Sync & Backups",
    tagline:
      "Browse and capture even with no internet, mirror notes as clean Markdown into Obsidian, and schedule automatic local JSON backups.",
    category: "ai-offline",
    platforms: ["desktop"],
    actionLabel: "Open Local Storage",
    action: "open-settings-account",
  },
  {
    id: "mcp-deeplinks",
    title: "MCP Bridge, Deep Links & Startup Tab",
    tagline:
      "Connect Antigravity, Cursor, or Claude via Cloud/Local MCP, trigger marginalia:// URIs or taskbar Jump Lists, and pick your default startup tab.",
    category: "ai-offline",
    platforms: ["web", "desktop"],
    actionLabel: "Open AI & MCP",
    action: "open-settings-ai",
  },
];

export function hasCompletedOnboarding(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(ONBOARDING_DONE_KEY) === "done";
  } catch {
    return true;
  }
}

export function markOnboardingCompleted(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ONBOARDING_DONE_KEY, "done");
  } catch {
    // Ignore storage errors
  }
}

export function readExploredFeatureIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(EXPLORED_FEATURES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

export function markFeatureExplored(featureId: string): string[] {
  const existing = readExploredFeatureIds();
  if (existing.includes(featureId)) return existing;
  const next = [...existing, featureId];
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(EXPLORED_FEATURES_KEY, JSON.stringify(next));
      window.dispatchEvent(
        new CustomEvent(FEATURE_ATLAS_CHANGE_EVENT, { detail: next }),
      );
    } catch {
      // Ignore storage errors
    }
  }
  return next;
}
