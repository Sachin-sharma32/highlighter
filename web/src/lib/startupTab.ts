export type StartupTabId =
  | "notes"
  | "highlights"
  | "inbox"
  | "books"
  | "tasks"
  | "review";

export interface StartupTabOption {
  id: StartupTabId;
  label: string;
  path: string;
  description: string;
}

export const STARTUP_TAB_KEY = "marginalia.startupTab.v1";
export const STARTUP_TAB_CHANGE_EVENT = "marginalia-startup-tab-change";

export const STARTUP_TAB_OPTIONS: readonly StartupTabOption[] = [
  {
    id: "notes",
    label: "Notes",
    path: "/notes",
    description: "Jump straight into your rich-text notes & whiteboards.",
  },
  {
    id: "highlights",
    label: "All Highlights",
    path: "/highlights",
    description: "Browse every web highlight and YouTube clip in your library.",
  },
  {
    id: "inbox",
    label: "Inbox",
    path: "/inbox",
    description: "Triage newly captured, uncollected highlights first.",
  },
  {
    id: "books",
    label: "Books",
    path: "/books",
    description: "Continue reading and listening to your local e-books.",
  },
  {
    id: "tasks",
    label: "Tasks",
    path: "/tasks",
    description: "Start your day with your to-do list and scheduled items.",
  },
  {
    id: "review",
    label: "Daily Review",
    path: "/review",
    description: "Begin with spaced-repetition flashcards & highlight review.",
  },
] as const;

const VALID_STARTUP_TABS = new Set<string>(
  STARTUP_TAB_OPTIONS.map((opt) => opt.id),
);

export function isValidStartupTab(value: unknown): value is StartupTabId {
  return typeof value === "string" && VALID_STARTUP_TABS.has(value);
}

export function readStartupTab(): StartupTabId {
  if (typeof window === "undefined") return "notes";
  try {
    const raw = window.localStorage.getItem(STARTUP_TAB_KEY);
    return isValidStartupTab(raw) ? raw : "notes";
  } catch {
    return "notes";
  }
}

export function saveStartupTab(tab: StartupTabId): StartupTabId {
  const safe: StartupTabId = isValidStartupTab(tab) ? tab : "notes";
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STARTUP_TAB_KEY, safe);
      window.dispatchEvent(
        new CustomEvent(STARTUP_TAB_CHANGE_EVENT, { detail: safe }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  return safe;
}

export function startupTabPath(tab: StartupTabId): string {
  const found = STARTUP_TAB_OPTIONS.find((opt) => opt.id === tab);
  return found ? found.path : "/notes";
}
