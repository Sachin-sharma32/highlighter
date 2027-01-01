import { createRoot, type Root } from "react-dom/client";
import { createElement } from "react";
import {
  clearToolbarPositionRule,
  getShadow,
  setToolbarPositionRule,
} from "./shadow";
import { getAllColors, resolveDefaultColor } from "./colors";
import {
  getCachedCollections,
  getLastUsedCollectionId,
  persistLastCollection,
  refreshCollections,
} from "./settings";
import {
  applyMarkColor,
  createHighlightFromRange,
  getMarkById,
  readTags,
  unwrapMarksById,
  updateMarksById,
  writeCollectionIds,
  writeTags,
} from "./marks";
import { deleteHighlightMessage, updateHighlightMessage } from "./api";
import {
  SelectionToolbar,
  type SelectionActionKey,
} from "./components/SelectionToolbar";
import { EditCard } from "./components/EditCard";

const TOOLBAR_ID = "marginalia-toolbar";
const VIEWPORT_EDGE_INSET = 16;
const TOOLBAR_GAP_ABOVE = 10;
const TOOLBAR_GAP_BELOW = 10;
const MIN_SPACE_ABOVE_NIB = 54;
const MIN_SPACE_ABOVE_EDIT = 340;
const COPIED_FEEDBACK_MS = 750;

type Anchor =
  | { kind: "range"; range: Range }
  | { kind: "mark"; mark: HTMLElement };

let host: HTMLElement | null = null;
let root: Root | null = null;
let anchor: Anchor | null = null;
let positionFrame: number | null = null;
let copiedState = false;
let copiedTimer: number | null = null;

/** Returns a tight anchor rect for the selection's FIRST visible line so the
 *  pencil nib hovers right above where reading starts instead of awkwardly
 *  floating across a tall multi-line paragraph. */
function getFirstLineRect(range: Range): DOMRect {
  const rects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 1 && r.height > 1,
  );
  if (rects.length > 0) {
    return rects[0];
  }
  return range.getBoundingClientRect();
}

function positionNibForRect(rect: DOMRect) {
  const centerX = Math.max(
    VIEWPORT_EDGE_INSET + 20,
    Math.min(
      rect.left + rect.width / 2,
      window.innerWidth - VIEWPORT_EDGE_INSET - 20,
    ),
  );
  const placeAbove = rect.top >= MIN_SPACE_ABOVE_NIB;
  const top = placeAbove
    ? rect.top - TOOLBAR_GAP_ABOVE
    : rect.bottom + TOOLBAR_GAP_BELOW;

  if (host) {
    host.dataset.placement = placeAbove ? "above" : "below";
  }
  setToolbarPositionRule(centerX, top, placeAbove ? "above" : "below");
}

function positionEditCardForRect(rect: DOMRect) {
  const halfCard = 140;
  const centerX = Math.max(
    VIEWPORT_EDGE_INSET + halfCard,
    Math.min(
      rect.left + rect.width / 2,
      window.innerWidth - VIEWPORT_EDGE_INSET - halfCard,
    ),
  );
  const placeAbove = rect.top >= MIN_SPACE_ABOVE_EDIT;
  const top = placeAbove
    ? rect.top - TOOLBAR_GAP_ABOVE
    : rect.bottom + TOOLBAR_GAP_BELOW;

  if (host) {
    host.dataset.placement = placeAbove ? "above" : "below";
  }
  setToolbarPositionRule(centerX, top, placeAbove ? "above" : "below");
}

function reposition() {
  if (!host || !anchor) return;
  if (anchor.kind === "range") {
    const rect = getFirstLineRect(anchor.range);
    if (!rect.width && !rect.height) {
      dismissToolbar();
      return;
    }
    positionNibForRect(rect);
  } else {
    const rect = anchor.mark.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      dismissToolbar();
      return;
    }
    positionEditCardForRect(rect);
  }
}

export function scheduleToolbarPosition() {
  if (!host || positionFrame != null) return;
  positionFrame = requestAnimationFrame(() => {
    positionFrame = null;
    reposition();
  });
}

function mountHost(extraClass: string) {
  dismissToolbar();
  const sr = getShadow();
  host = document.createElement("div");
  host.id = TOOLBAR_ID;
  host.className = extraClass;
  sr.appendChild(host);
  root = createRoot(host);
  return sr;
}

export function dismissToolbar() {
  if (copiedTimer != null) {
    window.clearTimeout(copiedTimer);
    copiedTimer = null;
  }
  copiedState = false;

  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  anchor = null;

  if (positionFrame != null) {
    cancelAnimationFrame(positionFrame);
    positionFrame = null;
  }
  clearToolbarPositionRule();
}

function renderSelectionToolbar() {
  if (!root || anchor?.kind !== "range") return;
  const range = anchor.range;
  root.render(
    createElement(SelectionToolbar, {
      text: range.toString(),
      colors: getAllColors(),
      defaultColor: resolveDefaultColor(),
      copied: copiedState,
      onSaveColor: (color) => {
        void createHighlightFromRange(range, color);
        dismissToolbar();
      },
      onAction: (key) => {
        void handleSelectionAction(key);
      },
    }),
  );
}

export function showSelectionToolbar(_rect: DOMRect, range: Range) {
  mountHost("marginalia-nib-host");
  if (!root) return;
  anchor = { kind: "range", range };
  positionNibForRect(getFirstLineRect(range));
  renderSelectionToolbar();
}

function showCopiedFeedback() {
  copiedState = true;
  renderSelectionToolbar();
  if (copiedTimer != null) window.clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    copiedTimer = null;
    dismissToolbar();
  }, COPIED_FEEDBACK_MS);
}

export async function handleSelectionAction(key: SelectionActionKey) {
  if (!anchor || anchor.kind !== "range") return;
  const range = anchor.range;
  const text = range.toString();

  switch (key) {
    case "copy":
      navigator.clipboard
        .writeText(text)
        .then(() => showCopiedFeedback())
        .catch(() => dismissToolbar());
      break;
    case "copySource": {
      const md = `> ${text}\n\n— ${document.title} (${location.href})`;
      navigator.clipboard
        .writeText(md)
        .then(() => showCopiedFeedback())
        .catch(() => dismissToolbar());
      break;
    }
    case "note":
    case "tag":
      await saveAndShowEdit(range, key);
      break;
  }
}

async function saveAndShowEdit(range: Range, focus: "note" | "tag") {
  await refreshCollections();
  const id = await createHighlightFromRange(range, resolveDefaultColor());
  if (!id) return;
  const mark = getMarkById(id);
  if (!mark) return;
  const lastUsed = getLastUsedCollectionId();
  showEditCardForMark(mark, focus, lastUsed ? [lastUsed] : []);
}

export async function openEditCardFromMark(mark: HTMLElement) {
  const id = mark.dataset.id ?? "";
  if (!id || id.startsWith("pending")) return;
  await refreshCollections();
  showEditCardForMark(mark, "note", readTags(mark.dataset.collectionIds));
}

function showEditCardForMark(
  mark: HTMLElement,
  focus: "note" | "tag",
  initialCollectionIds: string[],
) {
  const id = mark.dataset.id ?? "";
  if (!id || id.startsWith("pending")) return;

  const sr = mountHost("marginalia-card marginalia-edit-card");
  if (!root) return;
  anchor = { kind: "mark", mark };
  positionEditCardForRect(mark.getBoundingClientRect());

  const initialColor = mark.dataset.color ?? "amber";
  const initialNote = mark.dataset.note ?? "";
  const initialTags = readTags(mark.dataset.tags);

  root.render(
    createElement(EditCard, {
      initialColor,
      initialNote,
      initialTags,
      initialCollectionIds,
      colors: getAllColors(),
      collections: getCachedCollections(),
      shadowContainer: sr as unknown as HTMLElement,
      focus,
      onColorChange: (color) => {
        updateMarksById(id, (m) => applyMarkColor(m, color));
        updateHighlightMessage({ id, color });
      },
      onNoteCommit: (note) => {
        updateMarksById(id, (m) => {
          m.dataset.note = note;
        });
        updateHighlightMessage({ id, note });
      },
      onTagsChange: (tags) => {
        updateMarksById(id, (m) => writeTags(m, tags));
        updateHighlightMessage({ id, tags });
      },
      onCollectionsChange: (ids) => {
        updateMarksById(id, (m) => writeCollectionIds(m, ids));
        if (ids.length) void persistLastCollection(ids[ids.length - 1]);
        updateHighlightMessage({ id, collectionIds: ids });
      },
      onDelete: () => {
        deleteHighlightMessage(id);
        unwrapMarksById(id);
        dismissToolbar();
      },
      onClose: dismissToolbar,
    }),
  );
}

export function isToolbarOpen() {
  return host != null;
}

export function isSelectionToolbarOpen() {
  return host != null && anchor?.kind === "range";
}

export function activeSelectionRange(): Range | null {
  return anchor?.kind === "range" ? anchor.range : null;
}
