import { cleanChapterHtml } from "@/lib/bookParser";
import {
  extractNoteSpeechBlocks,
  splitParagraphIntoChunks,
  type SpeechBlock,
} from "@/lib/noteParagraphs";
import {
  buildChunkDomMaps,
  extractSpeechBlocksFromElement,
} from "@/lib/tts/wordHighlight";

export type FlatSpeechChunk = {
  paragraphIndex: number;
  text: string;
  source: "title" | "body";
  skipHighlight?: boolean;
};

export type BookWordBookmarkMeta = {
  wordText: string;
  snippet: string;
  startOffset: number;
  endOffset: number;
  scrollPct: number;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Single source of truth for cleaned book chapter HTML (shared between
 * BookReader rendering and background chapter audio playback).
 */
export function buildCleanBookChapterHtml(
  chapterHtml: string,
  chapterTitle: string,
): string {
  const cleanedBody = cleanChapterHtml(chapterHtml, chapterTitle);
  return `<h1 class="book-chapter-title">${escapeHtml(chapterTitle)}</h1>${cleanedBody}`;
}

export function buildSpeechQueue(blocks: SpeechBlock[]): {
  chunks: FlatSpeechChunk[];
  paragraphStartIndex: number[];
} {
  const chunks: FlatSpeechChunk[] = [];
  const paragraphStartIndex: number[] = [];

  for (let p = 0; p < blocks.length; p++) {
    const block = blocks[p];
    paragraphStartIndex.push(chunks.length);
    const pieces = splitParagraphIntoChunks(block.text);
    for (const text of pieces) {
      chunks.push({
        paragraphIndex: p,
        text,
        source: block.source,
        skipHighlight: block.skipHighlight,
      });
    }
  }

  return { chunks, paragraphStartIndex };
}

function makeSnippetAround(
  fullText: string,
  startOffset: number,
  endOffset: number,
): string {
  const snipStart = Math.max(0, startOffset - 36);
  const snipEnd = Math.min(fullText.length, endOffset + 44);
  const raw = fullText.slice(snipStart, snipEnd).replace(/\s+/g, " ").trim();
  return `${snipStart > 0 ? "…" : ""}${raw}${snipEnd < fullText.length ? "…" : ""}`;
}

/**
 * Extracts speech chunks + exact O(N) character-offset word bookmark metadata
 * from a cleaned book chapter HTML string using a detached container.
 *
 * Guarantees identical chunking and bookmark offsets whether BookReader is
 * mounted on screen or closed while audio plays in the background.
 */
export function extractBookSpeechData(fullChapterHtml: string): {
  blocks: SpeechBlock[];
  chunks: FlatSpeechChunk[];
  paragraphStartIndex: number[];
  wordBookmarks: Array<Array<BookWordBookmarkMeta | null>>;
} {
  if (!fullChapterHtml) {
    return {
      blocks: [],
      chunks: [],
      paragraphStartIndex: [],
      wordBookmarks: [],
    };
  }

  const container = document.createElement("div");
  container.innerHTML = fullChapterHtml;

  const speechText = extractSpeechBlocksFromElement(container).join("\n\n");
  const blocks = extractNoteSpeechBlocks("", speechText);
  const { chunks, paragraphStartIndex } = buildSpeechQueue(blocks);
  if (chunks.length === 0) {
    return { blocks, chunks, paragraphStartIndex, wordBookmarks: [] };
  }

  // Build O(1) lookup from Text node -> start character offset in container.
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodeStart = new Map<Text, number>();
  let fullText = "";
  let pos = 0;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const textNode = node as Text;
    if (!textNode.data) continue;
    nodeStart.set(textNode, pos);
    fullText += textNode.data;
    pos += textNode.data.length;
  }

  const totalLen = fullText.length;
  const domMaps = buildChunkDomMaps(container, chunks);
  const wordBookmarks = domMaps.map((map) =>
    map.words.map((span): BookWordBookmarkMeta | null => {
      const startBase = nodeStart.get(span.startNode);
      const endBase = nodeStart.get(span.endNode);
      if (startBase === undefined || endBase === undefined) return null;
      const startOffset = startBase + span.startOffset;
      const endOffset = endBase + span.endOffset;
      if (endOffset <= startOffset) return null;
      const wordText = fullText.slice(startOffset, endOffset).trim();
      if (!wordText) return null;
      return {
        wordText,
        snippet: makeSnippetAround(fullText, startOffset, endOffset),
        startOffset,
        endOffset,
        scrollPct:
          totalLen > 0 ? Math.max(0, Math.min(1, startOffset / totalLen)) : 0,
      };
    }),
  );

  return {
    blocks,
    chunks,
    paragraphStartIndex,
    wordBookmarks,
  };
}
