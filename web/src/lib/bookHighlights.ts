export type BookHighlightColor = "amber" | "rose" | "sage" | "sky" | "violet";

export const BOOK_HIGHLIGHT_COLORS: ReadonlyArray<{
  id: BookHighlightColor;
  label: string;
  swatch: string;
}> = [
  { id: "amber", label: "Amber", swatch: "var(--hl-amber)" },
  { id: "rose", label: "Rose", swatch: "var(--hl-rose)" },
  { id: "sage", label: "Sage", swatch: "var(--hl-sage)" },
  { id: "sky", label: "Sky", swatch: "var(--hl-sky)" },
  { id: "violet", label: "Violet", swatch: "var(--hl-violet)" },
];

const HIGHLIGHT_PREFIX = "book-hl-";

function supportsCustomHighlights(): boolean {
  return (
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof Highlight !== "undefined"
  );
}

/**
 * Computes exact character offsets for the current browser Selection inside
 * `container` without mutating any DOM nodes.
 */
export function getSelectionOffsetsInContainer(
  container: HTMLElement,
): { text: string; startOffset: number; endOffset: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;

  const range = sel.getRangeAt(0);
  if (
    !container.contains(range.startContainer) ||
    !container.contains(range.endContainer)
  ) {
    return null;
  }

  const text = sel.toString().trim();
  if (!text) return null;

  const preStart = document.createRange();
  preStart.selectNodeContents(container);
  preStart.setEnd(range.startContainer, range.startOffset);
  const startOffset = preStart.toString().length;

  const preEnd = document.createRange();
  preEnd.selectNodeContents(container);
  preEnd.setEnd(range.endContainer, range.endOffset);
  const endOffset = preEnd.toString().length;

  if (endOffset <= startOffset) return null;
  return { text, startOffset, endOffset };
}

/** Builds a DOM Range matching `[startOffset, endOffset]` inside `container`. */
export function createRangeFromOffsets(
  container: HTMLElement,
  startOffset: number,
  endOffset: number,
): Range | null {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let startNode: Text | null = null;
  let startLocal = 0;
  let endNode: Text | null = null;
  let endLocal = 0;

  let node: Node | null;
  while ((node = walker.nextNode())) {
    const textNode = node as Text;
    const len = textNode.data.length;
    const nextPos = pos + len;

    if (!startNode && startOffset >= pos && startOffset <= nextPos) {
      startNode = textNode;
      startLocal = startOffset - pos;
    }
    if (endOffset >= pos && endOffset <= nextPos) {
      endNode = textNode;
      endLocal = endOffset - pos;
      break;
    }
    pos = nextPos;
  }

  if (!startNode || !endNode) return null;
  try {
    const range = document.createRange();
    range.setStart(startNode, startLocal);
    range.setEnd(endNode, endLocal);
    return range;
  } catch {
    return null;
  }
}

export function clearBookHighlights(): void {
  if (!supportsCustomHighlights()) return;
  for (const c of BOOK_HIGHLIGHT_COLORS) {
    CSS.highlights.delete(`${HIGHLIGHT_PREFIX}${c.id}`);
  }
}

/**
 * Paints all saved highlights for the active chapter using the non-destructive
 * CSS Custom Highlight API so they coexist cleanly with Kokoro TTS highlighting.
 */
export function paintBookHighlights(
  container: HTMLElement | null,
  highlights: Array<{
    startOffset: number;
    endOffset: number;
    color: string;
  }>,
): void {
  if (!supportsCustomHighlights()) return;
  clearBookHighlights();
  if (!container || highlights.length === 0) return;

  const grouped = new Map<string, Range[]>();
  for (const hl of highlights) {
    const range = createRangeFromOffsets(
      container,
      hl.startOffset,
      hl.endOffset,
    );
    if (!range) continue;
    const key = BOOK_HIGHLIGHT_COLORS.some((c) => c.id === hl.color)
      ? hl.color
      : "amber";
    const list = grouped.get(key) ?? [];
    list.push(range);
    grouped.set(key, list);
  }

  for (const [color, ranges] of grouped) {
    CSS.highlights.set(`${HIGHLIGHT_PREFIX}${color}`, new Highlight(...ranges));
  }
}
