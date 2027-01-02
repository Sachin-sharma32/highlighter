export type LineInsertDirection = "below" | "above" | null;

/**
 * Pure key-event matcher:
 * - Ctrl+Enter / Cmd+Enter -> insert a new line BELOW the current block without splitting it
 * - Ctrl+Shift+Enter / Cmd+Shift+Enter -> insert a new line ABOVE the current block
 */
export function matchInsertLineShortcut(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): LineInsertDirection {
  if (event.key !== "Enter") return null;
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  return event.shiftKey ? "above" : "below";
}
