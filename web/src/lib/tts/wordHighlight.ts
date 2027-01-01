export type DomWordSpan = {
  startNode: Text;
  startOffset: number;
  endNode: Text;
  endOffset: number;
  text: string;
  blockKey: Element;
};

export type ChunkDomMap = {
  chunkRange: Range | null;
  words: DomWordSpan[];
};

const WORD_HIGHLIGHT_NAME = "tts-word";
const CHUNK_HIGHLIGHT_NAME = "tts-chunk";

function supportsCustomHighlights(): boolean {
  return (
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof Highlight !== "undefined"
  );
}

function shouldSkipElement(el: Element | null): boolean {
  if (!el) return false;
  return Boolean(
    el.closest(
      ".EditorTheme__code, pre, table, script, style, .editor-image, [data-lexical-decorator]",
    ),
  );
}

function normalizeToken(token: string): string {
  return token.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function tokensMatch(speechToken: string, domToken: string): boolean {
  const sNorm = normalizeToken(speechToken);
  const dNorm = normalizeToken(domToken);
  if (sNorm && dNorm) return sNorm === dNorm;
  // Punctuation-only tokens (e.g. standalone "–" or "—") must match literally
  // so they never drift across real words.
  if (!sNorm && !dNorm) return speechToken.trim() === domToken.trim();
  return false;
}

const LEAF_BLOCK_SELECTOR =
  "p, h1, h2, h3, h4, h5, h6, li, blockquote, summary, td, th, div";

/**
 * Walks visible editable text nodes in DOM order and extracts word spans that
 * can span inline formatting boundaries (e.g. half-bold words or links).
 */
function collectDomWords(root: HTMLElement): DomWordSpan[] {
  const words: DomWordSpan[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.textContent) return NodeFilter.FILTER_REJECT;
      if (shouldSkipElement(node.parentElement)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  // Track which block element we're inside so adjacent blocks don't fuse words.
  let prevBlock: Element | null = null;
  let current: DomWordSpan | null = null;
  let prevNode: Text | null = null;

  const flush = () => {
    if (current) {
      words.push(current);
      current = null;
    }
  };

  let node: Node | null;
  while ((node = walker.nextNode())) {
    const textNode = node as Text;
    const text = textNode.data;
    const block = textNode.parentElement?.closest(LEAF_BLOCK_SELECTOR) ?? root;
    if (prevBlock !== null && block !== prevBlock) {
      flush();
    } else if (prevNode && prevNode.nextSibling !== textNode) {
      // Check for <br> linebreaks separating nodes inside the same block.
      let cursor: Node | null = prevNode.nextSibling;
      while (cursor && cursor !== textNode) {
        if (cursor.nodeName === "BR") {
          flush();
          break;
        }
        cursor = cursor.nextSibling;
      }
    }
    prevBlock = block;
    prevNode = textNode;

    let i = 0;
    while (i < text.length) {
      // Skip whitespace (including NBSP).
      while (i < text.length && /\s/.test(text[i])) {
        flush();
        i++;
      }
      if (i >= text.length) break;

      const start = i;
      while (i < text.length && !/\s/.test(text[i])) {
        i++;
      }
      const slice = text.slice(start, i);

      if (current) {
        // Continuation of the same word across inline tags like <b>hi</b>s.
        current.endNode = textNode;
        current.endOffset = i;
        current.text += slice;
      } else {
        current = {
          startNode: textNode,
          startOffset: start,
          endNode: textNode,
          endOffset: i,
          text: slice,
          blockKey: block,
        };
      }
    }
  }

  flush();
  return words;
}

/**
 * Extracts readable speech blocks directly from the rendered DOM using the
 * exact same text traversal and skip rules as `collectDomWords`. Guarantees
 * 1-to-1 token alignment between spoken audio chunks, word highlights, and
 * double-click jump targets (never duplicating nested blockquotes/lists or
 * reading skipped tables/code blocks).
 */
export function extractSpeechBlocksFromElement(
  root: HTMLElement | null,
): string[] {
  if (!root) return [];
  const words = collectDomWords(root);
  if (words.length === 0) return [];

  const blocks: string[] = [];
  let currentBlockKey: Element | null = null;
  let currentWords: string[] = [];

  for (const w of words) {
    if (currentBlockKey !== null && w.blockKey !== currentBlockKey) {
      if (currentWords.length > 0) {
        blocks.push(currentWords.join(" "));
        currentWords = [];
      }
    }
    currentBlockKey = w.blockKey;
    currentWords.push(w.text);
  }
  if (currentWords.length > 0) {
    blocks.push(currentWords.join(" "));
  }
  return blocks;
}

function makeRange(span: DomWordSpan): Range | null {
  if (!span.startNode.isConnected || !span.endNode.isConnected) return null;
  try {
    const range = document.createRange();
    range.setStart(span.startNode, span.startOffset);
    range.setEnd(span.endNode, span.endOffset);
    return range;
  } catch {
    return null;
  }
}

function makeChunkRange(words: DomWordSpan[]): Range | null {
  if (words.length === 0) return null;
  const first = words[0];
  const last = words[words.length - 1];
  if (!first.startNode.isConnected || !last.endNode.isConnected) return null;
  try {
    const range = document.createRange();
    range.setStart(first.startNode, first.startOffset);
    range.setEnd(last.endNode, last.endOffset);
    return range;
  } catch {
    return null;
  }
}

export type SpeechChunkLike = {
  text: string;
  source: "title" | "body";
  skipHighlight?: boolean;
};

/**
 * Aligns every synthesized speech chunk to exact DOM word ranges inside
 * the reader/editor root without mutating the DOM or editor state.
 */
export function buildChunkDomMaps(
  root: HTMLElement | null,
  chunks: SpeechChunkLike[],
): ChunkDomMap[] {
  const empty: ChunkDomMap[] = chunks.map(() => ({
    chunkRange: null,
    words: [],
  }));
  if (!root) return empty;

  const domWords = collectDomWords(root);
  if (domWords.length === 0) return empty;

  let cursor = 0;

  return chunks.map((chunk) => {
    if (chunk.source !== "body" || chunk.skipHighlight) {
      return { chunkRange: null, words: [] };
    }

    const tokens: string[] = chunk.text.match(/\S+/g) ?? [];
    if (tokens.length === 0) return { chunkRange: null, words: [] };

    const savedCursor = cursor;

    // If the immediate word doesn't match, search a bounded lookahead window.
    // When the chunk has >= 2 words, require a 2-word anchor match so common
    // single words like "the" or "of" never cause false jumps across sentences.
    if (
      cursor < domWords.length &&
      !tokensMatch(tokens[0] ?? "", domWords[cursor].text)
    ) {
      const maxSearch = Math.min(domWords.length, cursor + 40);
      const needPair = tokens.length >= 2;
      let anchored = -1;
      for (let probe = cursor + 1; probe < maxSearch; probe++) {
        if (!tokensMatch(tokens[0] ?? "", domWords[probe].text)) continue;
        if (
          !needPair ||
          (probe + 1 < domWords.length &&
            tokensMatch(tokens[1] ?? "", domWords[probe + 1].text))
        ) {
          anchored = probe;
          break;
        }
      }
      if (anchored !== -1) {
        cursor = anchored;
      }
    }

    const mapped: DomWordSpan[] = [];
    let matchedCount = 0;
    let probeCursor = cursor;

    for (let i = 0; i < tokens.length; i++) {
      if (probeCursor >= domWords.length) break;
      const tok = tokens[i] ?? "";

      if (tokensMatch(tok, domWords[probeCursor].text)) {
        mapped.push(domWords[probeCursor]);
        matchedCount++;
        probeCursor++;
      } else {
        // Small resync lookahead for inline punctuation/split discrepancies.
        let found = -1;
        const limit = Math.min(domWords.length, probeCursor + 5);
        for (let j = probeCursor + 1; j < limit; j++) {
          if (tokensMatch(tok, domWords[j].text)) {
            found = j;
            break;
          }
        }
        if (found !== -1) {
          mapped.push(domWords[found]);
          matchedCount++;
          probeCursor = found + 1;
        } else {
          // Tentatively keep positional slot; verified below before committing.
          mapped.push(domWords[probeCursor]);
          probeCursor++;
        }
      }
    }

    // Safety guard: never map a chunk onto unrelated DOM words or advance the
    // global cursor when the chunk failed to genuinely match the DOM text.
    const minRequired =
      tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.6);
    if (matchedCount < minRequired) {
      cursor = savedCursor;
      return { chunkRange: null, words: [] };
    }

    cursor = probeCursor;
    return {
      chunkRange: makeChunkRange(mapped),
      words: mapped,
    };
  });
}

function getScrollContainer(node: Node): HTMLElement | null {
  let el = node instanceof HTMLElement ? node : node.parentElement;
  while (el) {
    const style = window.getComputedStyle(el);
    if (
      (style.overflowY === "auto" || style.overflowY === "scroll") &&
      el.scrollHeight > el.clientHeight
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

function scrollRangeIntoViewIfNeeded(range: Range): void {
  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;

  const scroller = getScrollContainer(range.startContainer);
  if (!scroller) return;

  const scrollerRect = scroller.getBoundingClientRect();
  // Leave extra room at the bottom so the active word never sits behind the
  // floating audio dock.
  const topMargin = 48;
  const bottomMargin = 104;

  if (rect.top < scrollerRect.top + topMargin) {
    scroller.scrollBy({
      top: rect.top - (scrollerRect.top + topMargin + 24),
      behavior: "smooth",
    });
  } else if (rect.bottom > scrollerRect.bottom - bottomMargin) {
    scroller.scrollBy({
      top: rect.bottom - (scrollerRect.bottom - bottomMargin - 24),
      behavior: "smooth",
    });
  }
}

export function applyTtsHighlight(
  map: ChunkDomMap | undefined,
  wordIndex: number,
  options?: { scroll?: boolean; onWordRange?: (range: Range) => void },
): void {
  if (!supportsCustomHighlights()) return;

  if (!map || map.words.length === 0) {
    clearTtsHighlight();
    return;
  }

  if (map.chunkRange && map.chunkRange.startContainer.isConnected) {
    CSS.highlights.set(CHUNK_HIGHLIGHT_NAME, new Highlight(map.chunkRange));
  } else {
    CSS.highlights.delete(CHUNK_HIGHLIGHT_NAME);
  }

  const span = map.words[wordIndex];
  const wordRange = span ? makeRange(span) : null;
  if (wordRange) {
    CSS.highlights.set(WORD_HIGHLIGHT_NAME, new Highlight(wordRange));
    if (options?.onWordRange) {
      options.onWordRange(wordRange);
    } else if (options?.scroll) {
      scrollRangeIntoViewIfNeeded(wordRange);
    }
  } else {
    CSS.highlights.delete(WORD_HIGHLIGHT_NAME);
  }
}

export function clearTtsHighlight(): void {
  if (!supportsCustomHighlights()) return;
  CSS.highlights.delete(WORD_HIGHLIGHT_NAME);
  CSS.highlights.delete(CHUNK_HIGHLIGHT_NAME);
}

function collapsedPoint(node: Node, offset: number): Range {
  const r = document.createRange();
  r.setStart(node, offset);
  r.collapse(true);
  return r;
}

/**
 * Finds the exact speech chunk AND word index containing (or immediately
 * following) the given DOM Range inside `root`. Used for "Listen from here"
 * and double-click-to-jump narration.
 */
export function findChunkAndWordForRange(
  root: HTMLElement | null,
  chunks: SpeechChunkLike[],
  targetRange: Range,
): { chunkIndex: number; wordIndex: number } | null {
  if (!root || chunks.length === 0) return null;
  const maps = buildChunkDomMaps(root, chunks);

  // Compare ONLY collapsed start/end points with Range.START_TO_START so
  // DOM boundary direction is unambiguous (START_TO_END is reversed in DOM spec!).
  const targetStart = collapsedPoint(
    targetRange.startContainer,
    targetRange.startOffset,
  );

  // 1. Exact containment inside a chunk's DOM span.
  for (let i = 0; i < maps.length; i++) {
    const cr = maps[i].chunkRange;
    if (!cr || !cr.startContainer.isConnected || !cr.endContainer.isConnected) {
      continue;
    }
    try {
      const crStart = collapsedPoint(cr.startContainer, cr.startOffset);
      const crEnd = collapsedPoint(cr.endContainer, cr.endOffset);
      const afterStart =
        targetStart.compareBoundaryPoints(Range.START_TO_START, crStart) >= 0;
      const beforeEnd =
        targetStart.compareBoundaryPoints(Range.START_TO_START, crEnd) <= 0;
      if (afterStart && beforeEnd) {
        // Locate the exact word inside this chunk.
        const words = maps[i].words;
        let wordIndex = 0;
        for (let w = 0; w < words.length; w++) {
          const wr = makeRange(words[w]);
          if (!wr) continue;
          const wEnd = collapsedPoint(wr.endContainer, wr.endOffset);
          if (
            targetStart.compareBoundaryPoints(Range.START_TO_START, wEnd) <= 0
          ) {
            wordIndex = w;
            break;
          }
          wordIndex = w;
        }
        return { chunkIndex: i, wordIndex };
      }
    } catch {
      // Ignore comparison errors on detached nodes.
    }
  }

  // 2. Fallback: first chunk starting at or after target.start.
  for (let i = 0; i < maps.length; i++) {
    const cr = maps[i].chunkRange;
    if (!cr || !cr.startContainer.isConnected) continue;
    try {
      const crStart = collapsedPoint(cr.startContainer, cr.startOffset);
      if (
        crStart.compareBoundaryPoints(Range.START_TO_START, targetStart) >= 0
      ) {
        return { chunkIndex: i, wordIndex: 0 };
      }
    } catch {
      // Ignore comparison errors.
    }
  }

  return null;
}

/**
 * Finds the speech chunk index containing (or immediately following) the given
 * DOM Range inside `root`.
 */
export function findChunkIndexForRange(
  root: HTMLElement | null,
  chunks: SpeechChunkLike[],
  targetRange: Range,
): number {
  return findChunkAndWordForRange(root, chunks, targetRange)?.chunkIndex ?? -1;
}
