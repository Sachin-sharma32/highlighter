import { findAnchoredRange, rangeOffsets } from "./anchor";
import { resolveHighlightFill } from "./colors";
import { listHighlightsForUrl, saveHighlightMessage } from "./api";
import { getLastUsedCollectionId } from "./settings";
import { ensureMarkStyles } from "./shadow";
import { stripMarginaliaTarget } from "../lib/urls";
import type { SaveHighlightPayload } from "../lib/messages";

export const MARK_CLASS = "marg-h";
const MARK_TAG = "marg-hl";
const GROUP_TAG = "marg-hl-group";
const FOCUSED_CLASS = "marginalia-focused";
const REPAINT_RETRY_MS = 500;
const SKIP_WRAP_SELECTOR =
  "#marginalia-host, #marginalia-youtube-clipper-host, #marginalia-youtube-player-button-host, #marginalia-todo-host, script, style, noscript, textarea, input, select, [contenteditable], [role='textbox'], svg, math, template, iframe, head";

export interface SavedHighlight {
  _id: string;
  text: string;
  textContext?: string;
  anchorPrefix?: string;
  anchorSuffix?: string;
  anchorStart?: number;
  anchorEnd?: number;
  color: string;
  note?: string;
  tags?: string[];
  collectionId?: string;
  collectionIds?: string[];
}

let savedHighlights: SavedHighlight[] = [];
let repaintPromise: Promise<void> | null = null;
let repaintRetryTimer: number | null = null;
let onMarkClick: ((mark: HTMLElement) => void) | null = null;

export function setMarkClickHandler(fn: (mark: HTMLElement) => void) {
  onMarkClick = fn;
}

export function readTags(value?: string): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((tag) => typeof tag === "string")
      : [];
  } catch {
    return [];
  }
}

export function writeTags(mark: HTMLElement, tags: string[]) {
  mark.dataset.tags = JSON.stringify(tags);
}

export function writeCollectionIds(mark: HTMLElement, ids: string[]) {
  if (ids.length) mark.dataset.collectionIds = JSON.stringify(ids);
  else delete mark.dataset.collectionIds;
}

/** Pick dark or light ink based on a hex/rgb fill color so custom dark colors stay readable. */
function contrastInkForFill(fill: string): string {
  const hexMatch = fill.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  let r: number;
  let g: number;
  let b: number;
  if (hexMatch) {
    const raw = hexMatch[1];
    const full =
      raw.length === 3
        ? raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
        : raw;
    r = parseInt(full.slice(0, 2), 16);
    g = parseInt(full.slice(2, 4), 16);
    b = parseInt(full.slice(4, 6), 16);
  } else {
    const rgbMatch = fill
      .trim()
      .match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!rgbMatch) return "#111827";
    r = Number(rgbMatch[1]);
    g = Number(rgbMatch[2]);
    b = Number(rgbMatch[3]);
  }
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum < 0.45 ? "#f9fafb" : "#111827";
}

function applyInlineLayoutShield(el: HTMLElement) {
  const s = el.style;
  s.setProperty("display", "inline", "important");
  s.setProperty("position", "static", "important");
  s.setProperty("float", "none", "important");
  s.setProperty("clear", "none", "important");
  s.setProperty("margin", "0", "important");
  s.setProperty("padding", "0", "important");
  s.setProperty("border", "0", "important");
  s.setProperty("width", "auto", "important");
  s.setProperty("height", "auto", "important");
  s.setProperty("min-width", "0", "important");
  s.setProperty("max-width", "none", "important");
  s.setProperty("min-height", "0", "important");
  s.setProperty("max-height", "none", "important");
  s.setProperty("vertical-align", "baseline", "important");
  s.setProperty("line-height", "inherit", "important");
  s.setProperty("white-space", "inherit", "important");
  s.setProperty("overflow", "visible", "important");
  s.setProperty("box-sizing", "content-box", "important");
  s.setProperty("border-radius", "2px", "important");
  s.setProperty("background-image", "none", "important");
  s.setProperty("background-clip", "border-box", "important");
  s.setProperty("-webkit-box-decoration-break", "clone", "important");
  s.setProperty("box-decoration-break", "clone", "important");
  s.setProperty("cursor", "pointer", "important");
}

function applyGroupShield(el: HTMLElement) {
  const s = el.style;
  s.setProperty("display", "inline", "important");
  s.setProperty("position", "static", "important");
  s.setProperty("float", "none", "important");
  s.setProperty("clear", "none", "important");
  s.setProperty("margin", "0", "important");
  s.setProperty("padding", "0", "important");
  s.setProperty("border", "0", "important");
  s.setProperty("outline", "0", "important");
  s.setProperty("background", "transparent", "important");
  s.setProperty("width", "auto", "important");
  s.setProperty("height", "auto", "important");
  s.setProperty("vertical-align", "baseline", "important");
  s.setProperty("line-height", "inherit", "important");
  s.setProperty("white-space", "inherit", "important");
  s.setProperty("overflow", "visible", "important");
  s.setProperty("box-sizing", "content-box", "important");
}

export function applyMarkColor(mark: HTMLElement, color: string) {
  const fill = resolveHighlightFill(color);
  const ink = contrastInkForFill(fill);
  mark.dataset.color = color;
  mark.style.setProperty("background-color", fill, "important");
  mark.style.setProperty("background-image", "none", "important");
  mark.style.setProperty("background-clip", "border-box", "important");
  mark.style.setProperty("color", ink, "important");
  mark.style.setProperty("-webkit-text-fill-color", ink, "important");
}

function attachMarkClick(mark: HTMLElement) {
  mark.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = mark.dataset.id ?? "";
    if (!id || id === "pending") return;
    onMarkClick?.(mark);
  });
}

interface TextSlice {
  node: Text;
  start: number;
  end: number;
}

function shouldSkipNode(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return true;
  if (parent.closest(SKIP_WRAP_SELECTOR)) return true;
  if (parent.closest(`.${MARK_CLASS}`)) return true;
  return false;
}

function isRenderedWhitespaceSlice(
  node: Text,
  start: number,
  end: number,
): boolean {
  try {
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    const rects = r.getClientRects();
    for (let i = 0; i < rects.length; i++) {
      if (rects[i].width > 0.5 && rects[i].height > 0.5) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function collectTextSlicesInRange(range: Range): TextSlice[] {
  if (range.collapsed) return [];

  const root = range.commonAncestorContainer;
  const candidates: Text[] = [];

  if (root.nodeType === Node.TEXT_NODE) {
    candidates.push(root as Text);
  } else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (shouldSkipNode(node as Text)) return NodeFilter.FILTER_REJECT;
        return node.textContent && node.textContent.length > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });
    let current: Text | null;
    while ((current = walker.nextNode() as Text | null)) {
      candidates.push(current);
    }
  }

  const slices: TextSlice[] = [];
  for (const node of candidates) {
    if (shouldSkipNode(node)) continue;
    const len = node.length;
    if (len === 0) continue;

    // Exact boundary comparison handles both Text and Element range endpoints.
    try {
      const nodeRange = document.createRange();
      nodeRange.selectNodeContents(node);
      // Skip if node starts at or after range end, or ends at or before range start.
      if (nodeRange.compareBoundaryPoints(Range.END_TO_START, range) >= 0) {
        continue;
      }
      if (nodeRange.compareBoundaryPoints(Range.START_TO_END, range) <= 0) {
        continue;
      }
    } catch {
      continue;
    }

    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : len;
    if (start >= end) continue;

    const text = node.data.slice(start, end);
    if (!/\S/.test(text) && !isRenderedWhitespaceSlice(node, start, end)) {
      continue;
    }

    slices.push({ node, start, end });
  }

  return slices;
}

function isLayoutContainerDisplay(display: string): boolean {
  return (
    display === "flex" ||
    display === "inline-flex" ||
    display === "grid" ||
    display === "inline-grid"
  );
}

/**
 * Wraps only leaf Text node slices inside `<marg-hl>` elements so we never
 * split/reparent host DOM elements (`<p>`, `<a>`, `<b>`, `<code>`, `<li>`, …),
 * never trigger `range.extractContents()` line breaks, and never match host
 * `mark { … }` CSS rules.
 */
export function wrapRange(
  range: Range,
  color: string,
  id: string,
  note?: string,
  tags: string[] = [],
  collectionIds: string[] = [],
): HTMLElement[] {
  ensureMarkStyles();
  const slices = collectTextSlicesInRange(range);
  if (!slices.length) return [];

  const createMark = () => {
    const mark = document.createElement(MARK_TAG);
    mark.className = `${MARK_CLASS} marginalia-mark`;
    mark.dataset.id = id;
    applyInlineLayoutShield(mark);
    applyMarkColor(mark, color);
    if (note) mark.dataset.note = note;
    writeTags(mark, tags);
    writeCollectionIds(mark, collectionIds);
    return mark;
  };

  const created: HTMLElement[] = [];

  for (const { node, start, end } of slices) {
    if (!node.isConnected) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest(`.${MARK_CLASS}`)) continue;

    // If a text node sits directly inside a flex/grid container, splitting it
    // would turn 1 anonymous flex/grid item into 3 items (breaking `gap` /
    // `justify-content`). Keeping the whole text run inside one inline group
    // element preserves a single flex/grid item with zero layout disruption.
    let targetNode: Text = node;
    const parentDisplay = window.getComputedStyle(parent).display;
    const needsGroup =
      isLayoutContainerDisplay(parentDisplay) &&
      parent.tagName.toLowerCase() !== GROUP_TAG &&
      (start > 0 || end < node.length);

    if (needsGroup) {
      const group = document.createElement(GROUP_TAG);
      applyGroupShield(group);
      parent.insertBefore(group, node);
      group.appendChild(node);
    }

    if (end < targetNode.length) {
      targetNode.splitText(end);
    }
    if (start > 0) {
      targetNode = targetNode.splitText(start);
    }

    const mark = createMark();
    targetNode.parentNode?.insertBefore(mark, targetNode);
    mark.appendChild(targetNode);
    attachMarkClick(mark);
    created.push(mark);
  }

  return created;
}

function findMarkById(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `.${MARK_CLASS}[data-id="${CSS.escape(id)}"]`,
  );
}

function findAllMarksById(id: string): NodeListOf<HTMLElement> {
  return document.querySelectorAll<HTMLElement>(
    `.${MARK_CLASS}[data-id="${CSS.escape(id)}"]`,
  );
}

export function updateMarksById(id: string, fn: (mark: HTMLElement) => void) {
  findAllMarksById(id).forEach(fn);
}

let pendingSeq = 0;

function showInlineErrorToast(message: string) {
  const existing = document.getElementById("marginalia-inline-toast");
  existing?.remove();
  const el = document.createElement("div");
  el.id = "marginalia-inline-toast";
  el.textContent = message;
  Object.assign(el.style, {
    position: "fixed",
    bottom: "20px",
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: "2147483647",
    padding: "8px 14px",
    borderRadius: "8px",
    background: "#1c1917",
    color: "#fafaf9",
    fontFamily: "Inter, system-ui, sans-serif",
    fontSize: "12px",
    fontWeight: "500",
    boxShadow: "0 8px 24px rgba(0,0,0,0.22)",
    pointerEvents: "none",
  });
  document.documentElement.appendChild(el);
  window.setTimeout(() => el.remove(), 3500);
}

export function promotePendingMarks(tempId: string, newId: string) {
  document
    .querySelectorAll<HTMLElement>(
      `.${MARK_CLASS}[data-id="${CSS.escape(tempId)}"]`,
    )
    .forEach((m) => {
      m.dataset.id = newId;
    });
}

export function getMarkById(id: string) {
  return findMarkById(id);
}

export function unwrapMarksById(id: string) {
  const parents = new Set<Node>();
  findAllMarksById(id).forEach((m) => {
    const parent = m.parentNode;
    if (parent) parents.add(parent);
    m.replaceWith(...Array.from(m.childNodes));
  });

  // Unwrap any `<marg-hl-group>` wrappers that no longer hold highlights.
  const normalizeTargets = new Set<Node>();
  for (const parent of parents) {
    if (
      parent instanceof HTMLElement &&
      parent.tagName.toLowerCase() === GROUP_TAG &&
      !parent.querySelector(`.${MARK_CLASS}`)
    ) {
      const grandParent = parent.parentNode;
      if (grandParent) {
        parent.replaceWith(...Array.from(parent.childNodes));
        normalizeTargets.add(grandParent);
      }
    } else {
      normalizeTargets.add(parent);
    }
  }

  for (const target of normalizeTargets) {
    if (target.isConnected) target.normalize();
  }
}

function paintHighlight(h: SavedHighlight) {
  if (findMarkById(h._id)) return;
  const range = findAnchoredRange(h);
  if (!range) return;
  const colIds =
    h.collectionIds && h.collectionIds.length > 0
      ? h.collectionIds
      : h.collectionId
        ? [h.collectionId]
        : [];
  wrapRange(range, h.color, h._id, h.note, h.tags ?? [], colIds);
}

let repaintAttempts = 0;
const MAX_REPAINT_ATTEMPTS = 5;
let lastRepaintUrl = "";

export function resetRepaintState() {
  repaintAttempts = 0;
  savedHighlights = [];
  if (repaintRetryTimer != null) {
    window.clearTimeout(repaintRetryTimer);
    repaintRetryTimer = null;
  }
}

export async function repaintHighlights() {
  if (repaintPromise) return repaintPromise;

  const currentUrl = stripMarginaliaTarget(location.href);
  if (currentUrl !== lastRepaintUrl) {
    lastRepaintUrl = currentUrl;
    repaintAttempts = 0;
  }

  repaintPromise = (async () => {
    const data = await listHighlightsForUrl(currentUrl);
    if (!data) return;
    savedHighlights = data as SavedHighlight[];
    for (const h of savedHighlights) paintHighlight(h);
    if (!hasUnpaintedHighlights()) repaintAttempts = 0;
  })().finally(() => {
    repaintPromise = null;
  });

  return repaintPromise;
}

function hasUnpaintedHighlights() {
  return savedHighlights.some((h) => !findMarkById(h._id));
}

export function scheduleRepaintRetry() {
  if (
    !savedHighlights.length ||
    !hasUnpaintedHighlights() ||
    repaintRetryTimer != null ||
    repaintAttempts >= MAX_REPAINT_ATTEMPTS
  )
    return;
  const delay = REPAINT_RETRY_MS * Math.pow(2, repaintAttempts);
  repaintAttempts += 1;
  repaintRetryTimer = window.setTimeout(() => {
    repaintRetryTimer = null;
    void repaintHighlights();
  }, delay);
}

interface CreateHighlightOptions {
  note?: string;
  collectionId?: string | null;
  tags?: string[];
}

const ANCHOR_AFFIX_LEN = 100;
const TEXT_CONTEXT_LEN = 200;

export async function createHighlightFromRange(
  range: Range,
  color: string,
  options: CreateHighlightOptions = {},
): Promise<string | null> {
  const text = range.toString().trim();
  if (!text) return null;

  const offsets = rangeOffsets(range);
  const container = range.commonAncestorContainer;
  const parent =
    container.nodeType === Node.TEXT_NODE
      ? container.parentElement
      : (container as Element);
  const textContext =
    parent?.textContent?.slice(0, TEXT_CONTEXT_LEN) ?? undefined;

  const lastUsed = getLastUsedCollectionId();
  const collectionIds =
    options.collectionId === null
      ? undefined
      : options.collectionId
        ? [options.collectionId]
        : lastUsed
          ? [lastUsed]
          : undefined;

  const tempId = `pending-${++pendingSeq}-${Date.now()}`;
  wrapRange(
    range,
    color,
    tempId,
    options.note,
    options.tags ?? [],
    collectionIds ?? [],
  );

  const payload: SaveHighlightPayload = {
    url: stripMarginaliaTarget(location.href),
    title: document.title,
    text,
    textContext,
    anchorPrefix: offsets?.documentText.slice(
      Math.max(0, offsets.start - ANCHOR_AFFIX_LEN),
      offsets.start,
    ),
    anchorSuffix: offsets?.documentText.slice(
      offsets.end,
      offsets.end + ANCHOR_AFFIX_LEN,
    ),
    anchorStart: offsets?.start,
    anchorEnd: offsets?.end,
    color,
    note: options.note,
    collectionIds,
    tags: options.tags,
  };

  try {
    const id = await saveHighlightMessage(payload);
    if (id) {
      promotePendingMarks(tempId, id);
      return id;
    }
  } catch {
    // fall through to rollback
  }
  unwrapMarksById(tempId);
  showInlineErrorToast(
    "Couldn’t save highlight — check your connection or plan limit.",
  );
  return null;
}

export async function focusHighlight(id: string): Promise<boolean> {
  let marks = findAllMarksById(id);
  if (!marks.length) {
    await repaintHighlights();
    marks = findAllMarksById(id);
  }
  if (!marks.length) return false;

  marks[0].scrollIntoView({ behavior: "smooth", block: "center" });
  marks.forEach((mark) => {
    mark.classList.remove(FOCUSED_CLASS);
    // restart animation
    void mark.offsetWidth;
    mark.classList.add(FOCUSED_CLASS);
  });
  return true;
}
