import type { ResolvedTheme } from "./appearance";

export const INK_FLOURISH_EVENT = "marginalia:ink-flourish";
const DOG_EARS_STORAGE_KEY = "marginalia.dogEars";
const MAX_STORED_DOG_EARS = 200;

export interface ExLibrisMark {
  id: "manicule" | "pilcrow" | "fleuron" | "aldus" | "hare";
  glyph: string;
  name: string;
}

export const EX_LIBRIS_MARKS: readonly ExLibrisMark[] = [
  { id: "manicule", glyph: "☞", name: "Manicule" },
  { id: "pilcrow", glyph: "¶", name: "Pilcrow" },
  { id: "fleuron", glyph: "❦", name: "Fleuron" },
  { id: "aldus", glyph: "❧", name: "Aldus Leaf" },
  { id: "hare", glyph: "hare", name: "Margin Hare" },
];

export const EX_LIBRIS_TAP_THRESHOLD = 5;
export const EX_LIBRIS_TAP_WINDOW_MS = 2_500;

export const BOOKMARK_WHISPERS: readonly string[] = [
  "Page kept",
  "In the margins",
  "Read slowly",
  "Worth returning to",
  "Ink & paper",
];

const COLOPHON_TRIGGERS = [
  "colophon",
  "ex libris",
  "exlibris",
  "imprint",
  "marginalia",
];

/**
 * Returns true when a ⌘K query intentionally summons the hidden Printer's Colophon.
 */
export function matchesColophonQuery(rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 3) return false;
  return COLOPHON_TRIGGERS.some(
    (trigger) => trigger.startsWith(q) || q.includes(trigger),
  );
}

/**
 * Midnight Oil Mode activates quietly between 12:00 AM and 3:59 AM in dark mode
 * (or when `?midnight=1` is present in dark mode for a live preview).
 */
export function isMidnightOilActive(
  date: Date,
  resolvedTheme: ResolvedTheme,
  search: string = typeof window !== "undefined" ? window.location.search : "",
): boolean {
  if (resolvedTheme !== "dark") return false;
  if (search && new URLSearchParams(search).get("midnight") === "1") {
    return true;
  }
  const hour = date.getHours();
  return hour >= 0 && hour < 4;
}

export function readDogEars(): string[] {
  try {
    const raw = localStorage.getItem(DOG_EARS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export function isDogEared(itemId: string): boolean {
  return readDogEars().includes(itemId);
}

/**
 * Toggles a tactile dog-ear fold for `itemId` and returns the new folded state.
 */
export function toggleDogEar(itemId: string): boolean {
  const current = readDogEars();
  const idx = current.indexOf(itemId);
  let next: string[];
  let folded: boolean;
  if (idx >= 0) {
    next = current.filter((id) => id !== itemId);
    folded = false;
  } else {
    next = [itemId, ...current].slice(0, MAX_STORED_DOG_EARS);
    folded = true;
  }
  try {
    localStorage.setItem(DOG_EARS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors in private browsing.
  }
  return folded;
}

export function triggerInkFlourish(
  reason: "pomodoro" | "tasks" = "tasks",
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(INK_FLOURISH_EVENT, { detail: { reason } }),
  );
}
