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

export type BookHighlightLike = {
  _id: string;
  text: string;
  startOffset: number;
  endOffset: number;
  color: string;
};

type TextSegment = {
  node: Text;
  start: number;
  end: number;
};

function collectTextSegments(container: HTMLElement): {
  segments: TextSegment[];
  fullText: string;
} {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const segments: TextSegment[] = [];
  let fullText = "";
  let pos = 0;

  let node: Node | null;
  while ((node = walker.nextNode())) {
    const textNode = node as Text;
    const data = textNode.data;
    if (!data) continue;
    segments.push({ node: textNode, start: pos, end: pos + data.length });
    fullText += data;
    pos += data.length;
  }
  return { segments, fullText };
}

function offsetToPoint(
  segments: TextSegment[],
  offset: number,
  isEnd: boolean,
): { node: Text; offset: number } | null {
  if (segments.length === 0) return null;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (isEnd ? offset <= seg.end : offset < seg.end) {
      return {
        node: seg.node,
        offset: Math.max(0, Math.min(seg.node.data.length, offset - seg.start)),
      };
    }
  }
  const last = segments[segments.length - 1];
  return { node: last.node, offset: last.node.data.length };
}

function pointToOffset(
  segments: TextSegment[],
  targetNode: Node,
  targetOffset: number,
): number | null {
  if (targetNode.nodeType === Node.TEXT_NODE) {
    for (const seg of segments) {
      if (seg.node === targetNode) {
        return (
          seg.start + Math.max(0, Math.min(seg.node.data.length, targetOffset))
        );
      }
    }
    return null;
  }

  // Element boundary: map to the start of the first text node at/after child.
  const child = targetNode.childNodes[targetOffset] ?? targetNode.lastChild;
  if (!child) return null;
  const walker = document.createTreeWalker(targetNode, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (
      targetNode.childNodes[targetOffset] &&
      child.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING
    ) {
      continue;
    }
    const seg = segments.find((s) => s.node === node);
    if (seg) return seg.start;
  }
  return null;
}

/**
 * Computes exact character offsets for the current browser Selection inside
 * `container` using the exact same Text-node traversal used to restore marks.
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

  const { segments } = collectTextSegments(container);
  let startOffset = pointToOffset(
    segments,
    range.startContainer,
    range.startOffset,
  );
  let endOffset = pointToOffset(segments, range.endContainer, range.endOffset);

  if (startOffset === null || endOffset === null) {
    const preStart = document.createRange();
    preStart.selectNodeContents(container);
    preStart.setEnd(range.startContainer, range.startOffset);
    startOffset = preStart.toString().length;

    const preEnd = document.createRange();
    preEnd.selectNodeContents(container);
    preEnd.setEnd(range.endContainer, range.endOffset);
    endOffset = preEnd.toString().length;
  }

  if (endOffset <= startOffset) return null;
  return { text, startOffset, endOffset };
}

function normalizeForMatch(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Builds a DOM Range matching `[startOffset, endOffset]` inside `container`. */
export function createRangeFromOffsets(
  container: HTMLElement,
  startOffset: number,
  endOffset: number,
): Range | null {
  const { segments } = collectTextSegments(container);
  const start = offsetToPoint(segments, startOffset, false);
  const end = offsetToPoint(segments, endOffset, true);
  if (!start || !end) return null;
  try {
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  } catch {
    return null;
  }
}

/**
 * Resolves the exact `[start, end)` offsets for a saved highlight inside
 * `container`. Prefers the saved offsets when text matches, and gracefully
 * falls back to searching by quote text (so highlights survive HTML cleanup,
 * duplicate-heading stripping, and whitespace differences across refreshes).
 */
function resolveHighlightSpan(
  fullText: string,
  hl: BookHighlightLike,
): { start: number; end: number } | null {
  const target = normalizeForMatch(hl.text);
  if (!target) return null;

  // 1. Fast path: stored offsets still match the exact quote text.
  if (
    hl.startOffset >= 0 &&
    hl.endOffset > hl.startOffset &&
    hl.endOffset <= fullText.length
  ) {
    const slice = normalizeForMatch(
      fullText.slice(hl.startOffset, hl.endOffset),
    );
    if (slice === target) {
      return { start: hl.startOffset, end: hl.endOffset };
    }
  }

  // 2. Exact substring search, choosing the occurrence nearest to startOffset.
  let bestIdx = -1;
  let bestDist = Infinity;
  let searchFrom = 0;
  while (searchFrom <= fullText.length) {
    const idx = fullText.indexOf(hl.text.trim(), searchFrom);
    if (idx === -1) break;
    const dist = Math.abs(idx - hl.startOffset);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
    searchFrom = idx + 1;
  }
  if (bestIdx !== -1) {
    return { start: bestIdx, end: bestIdx + hl.text.trim().length };
  }

  // 3. Whitespace-flexible regex match (handles line breaks / NBSP across blocks).
  const tokens = target.split(" ").filter(Boolean);
  if (tokens.length > 0 && tokens.length <= 200) {
    const pattern = tokens
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+");
    try {
      const re = new RegExp(pattern, "g");
      let m: RegExpExecArray | null;
      let flexBest: { start: number; end: number } | null = null;
      let flexDist = Infinity;
      while ((m = re.exec(fullText)) !== null) {
        const dist = Math.abs(m.index - hl.startOffset);
        if (dist < flexDist) {
          flexDist = dist;
          flexBest = { start: m.index, end: m.index + m[0].length };
        }
        if (m[0].length === 0) break;
      }
      if (flexBest) return flexBest;
    } catch {
      // Ignore regex edge cases.
    }
  }

  return null;
}

export function findRangeForHighlight(
  container: HTMLElement,
  hl: BookHighlightLike,
): Range | null {
  const { segments, fullText } = collectTextSegments(container);
  const span = resolveHighlightSpan(fullText, hl);
  if (!span) return null;
  const start = offsetToPoint(segments, span.start, false);
  const end = offsetToPoint(segments, span.end, true);
  if (!start || !end) return null;
  try {
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  } catch {
    return null;
  }
}

/** Removes any previously painted `<mark data-book-hl>` wrappers cleanly. */
export function clearBookHighlightMarks(container: HTMLElement | null): void {
  if (!container) return;
  const marks = container.querySelectorAll("mark[data-book-hl]");
  if (marks.length === 0) return;
  for (const mark of Array.from(marks)) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  }
  container.normalize();
}

/**
 * Wraps each saved highlight's text slices in real `<mark class="book-hl ...">`
 * elements so highlight colors always survive refreshes across every browser
 * and coexist seamlessly with Kokoro's CSS Custom Highlight word tracking.
 */
export function applyBookHighlightMarks(
  container: HTMLElement | null,
  highlights: BookHighlightLike[],
): void {
  if (!container) return;
  clearBookHighlightMarks(container);
  if (highlights.length === 0) return;

  const { fullText } = collectTextSegments(container);
  const resolved: Array<{
    hl: BookHighlightLike;
    start: number;
    end: number;
    color: BookHighlightColor;
  }> = [];

  for (const hl of highlights) {
    const span = resolveHighlightSpan(fullText, hl);
    if (!span) continue;
    const color = BOOK_HIGHLIGHT_COLORS.some((c) => c.id === hl.color)
      ? (hl.color as BookHighlightColor)
      : "amber";
    resolved.push({ hl, start: span.start, end: span.end, color });
  }

  // Paint in reverse start order so earlier offsets stay untouched.
  // Re-collect segments per slice so overlapping/multi-node highlights split safely.
  resolved.sort((a, b) => b.start - a.start);

  for (const { hl, start, end, color } of resolved) {
    const { segments } = collectTextSegments(container);
    // Find all text segments that overlap [start, end) and wrap each piece in reverse order.
    const overlapping = segments
      .filter((seg) => seg.end > start && seg.start < end)
      .reverse();

    for (const seg of overlapping) {
      const localStart = Math.max(0, start - seg.start);
      const localEnd = Math.min(seg.node.data.length, end - seg.start);
      if (localEnd <= localStart) continue;

      let target = seg.node;
      if (localEnd < target.data.length) {
        target.splitText(localEnd);
      }
      if (localStart > 0) {
        target = target.splitText(localStart);
      }
      const mark = document.createElement("mark");
      mark.className = `book-hl book-hl-${color}`;
      mark.dataset.bookHl = hl._id;
      target.parentNode?.insertBefore(mark, target);
      mark.appendChild(target);
    }
  }
}
