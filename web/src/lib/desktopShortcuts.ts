import type { DesktopShortcuts } from "@/lib/desktop";

export const DEFAULT_DESKTOP_SHORTCUTS: DesktopShortcuts = {
  captureSelection: "Ctrl+Shift+H",
  screenOcr: "Ctrl+Shift+O",
  spotlight: "Ctrl+Shift+M",
  microReview: "Ctrl+Shift+R",
};

const MODIFIER_KEYS = new Set([
  "Control",
  "Shift",
  "Alt",
  "Meta",
  "OS",
  "AltGraph",
]);

const CODE_TO_KEY: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Enter",
  Backspace: "Backspace",
  Insert: "Insert",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Backquote: "`",
};

export function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.has(key);
}

/**
 * Extracts a canonical Windows shortcut string (e.g. "Ctrl+Alt+H") from a
 * KeyboardEvent. Returns:
 * - `{ status: "ignore" }` for bare modifier presses
 * - `{ status: "invalid", message }` when missing Ctrl/Alt/Win or unsupported key
 * - `{ status: "valid", shortcut }` for valid global shortcuts
 */
export function parseShortcutFromKeyEvent(
  e: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  >,
):
  | { status: "ignore" }
  | { status: "invalid"; message: string }
  | { status: "valid"; shortcut: string } {
  if (isModifierKey(e.key)) {
    return { status: "ignore" };
  }

  let mainKey: string | null = null;
  if (e.code.startsWith("Key") && e.code.length === 4) {
    mainKey = e.code.slice(3).toUpperCase();
  } else if (e.code.startsWith("Digit") && e.code.length === 6) {
    mainKey = e.code.slice(5);
  } else if (/^F([1-9]|1[0-2])$/.test(e.code)) {
    mainKey = e.code;
  } else if (CODE_TO_KEY[e.code]) {
    mainKey = CODE_TO_KEY[e.code];
  } else if (/^[a-zA-Z0-9]$/.test(e.key)) {
    mainKey = e.key.toUpperCase();
  } else if (e.key === " ") {
    mainKey = "Space";
  }

  if (!mainKey) {
    return {
      status: "invalid",
      message: `Key “${e.key}” is not supported for global shortcuts.`,
    };
  }

  if (!e.ctrlKey && !e.altKey && !e.metaKey) {
    return {
      status: "invalid",
      message: "Include Ctrl, Alt, or Win so the shortcut works system-wide.",
    };
  }

  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Win");
  parts.push(mainKey);

  return { status: "valid", shortcut: parts.join("+") };
}

export function splitShortcutTokens(shortcut: string): string[] {
  return shortcut
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
}
