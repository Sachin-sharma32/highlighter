import { getAllColors } from "./colors";
import { createHighlightFromRange } from "./marks";
import { isHighlightingEnabled } from "./settings";
import { isInsideShadowHost } from "./shadow";
import {
  activeSelectionRange,
  dismissToolbar,
  handleSelectionAction,
  isSelectionToolbarOpen,
  isToolbarOpen,
  showSelectionToolbar,
} from "./toolbar";

const MIN_SELECTION_CHARS = 2;

const ACTION_KEY_MAP: Record<string, "copy" | "note" | "tag" | "copySource"> = {
  y: "copy",
  n: "note",
  t: "tag",
  c: "copySource",
};

function isEditableOrExtensionEvent(e: Event): boolean {
  for (const node of e.composedPath()) {
    if (node instanceof HTMLElement) {
      if (
        node.id === "marginalia-host" ||
        node.id === "marginalia-youtube-clipper-host" ||
        node.id === "marginalia-youtube-player-button-host" ||
        node.id === "marginalia-todo-host"
      ) {
        return true;
      }
      const tag = node.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select")
        return true;
      if (node.isContentEditable) return true;
      if (node.getAttribute("role") === "textbox") return true;
    }
  }
  return false;
}

function onMouseUp(e: MouseEvent) {
  if (isInsideShadowHost(e.target) || isEditableOrExtensionEvent(e)) return;

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
    dismissToolbar();
    return;
  }
  const text = sel.toString().trim();
  if (text.length < MIN_SELECTION_CHARS) {
    dismissToolbar();
    return;
  }

  if (!isHighlightingEnabled()) return;

  const range = sel.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  showSelectionToolbar(rect, range.cloneRange());
}

function onMouseDown(e: MouseEvent) {
  if (!isInsideShadowHost(e.target)) {
    dismissToolbar();
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (isEditableOrExtensionEvent(e)) return;
  if (!isToolbarOpen()) return;
  if (!isSelectionToolbarOpen()) return;
  if (e.ctrlKey || e.altKey || e.metaKey) return;

  const range = activeSelectionRange();
  if (!range) return;

  const colors = getAllColors();
  const numKey = Number(e.key);
  if (Number.isInteger(numKey) && numKey >= 1 && numKey <= colors.length) {
    e.preventDefault();
    void createHighlightFromRange(range, colors[numKey - 1].id);
    dismissToolbar();
    return;
  }

  const action = ACTION_KEY_MAP[e.key.toLowerCase()];
  if (action) {
    e.preventDefault();
    void handleSelectionAction(action);
  }
}

export function attachSelectionListeners() {
  document.addEventListener("mouseup", onMouseUp);
  document.addEventListener("mousedown", onMouseDown);
  document.addEventListener("keydown", onKeyDown);
}
