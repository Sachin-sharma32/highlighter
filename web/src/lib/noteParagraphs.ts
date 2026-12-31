type LexicalNodeLike = {
  type?: string;
  text?: string;
  children?: LexicalNodeLike[];
};

export type SpeechBlock = {
  text: string;
  source: "title" | "body";
  skipHighlight?: boolean;
};

const MAX_FIRST_CHUNK_CHARS = 160;
const MAX_CHUNK_CHARS = 280;

function normalizeSpeechText(raw: string): string {
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function inlineText(node: LexicalNodeLike): string {
  if (node.type === "image") return "";
  if (node.type === "linebreak") return " ";
  if (node.type === "tab") return " ";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.children)) return "";
  return node.children.map(inlineText).join("");
}

function collectBlocks(node: LexicalNodeLike, out: SpeechBlock[]): void {
  const type = node.type ?? "";

  if (type === "image") return;
  if (type === "code") {
    // Reading raw code symbols aloud is noisy; announce concisely instead.
    out.push({ text: "Code block.", source: "body", skipHighlight: true });
    return;
  }

  if (type === "list") {
    for (const child of node.children ?? []) {
      collectBlocks(child, out);
    }
    return;
  }

  if (type === "listitem") {
    const nestedLists: LexicalNodeLike[] = [];
    const textParts: string[] = [];
    for (const child of node.children ?? []) {
      if (child.type === "list") {
        nestedLists.push(child);
      } else {
        textParts.push(inlineText(child));
      }
    }
    const text = normalizeSpeechText(textParts.join(" "));
    if (text) out.push({ text, source: "body" });
    for (const nested of nestedLists) {
      collectBlocks(nested, out);
    }
    return;
  }

  if (type === "collapsible-container" || type === "collapsible-content") {
    for (const child of node.children ?? []) {
      collectBlocks(child, out);
    }
    return;
  }

  if (type === "table") {
    for (const row of node.children ?? []) {
      const cells = (row.children ?? [])
        .map((cell) => normalizeSpeechText(inlineText(cell)))
        .filter(Boolean);
      if (cells.length > 0) {
        out.push({
          text: `${cells.join(", ")}.`,
          source: "body",
          skipHighlight: true,
        });
      }
    }
    return;
  }

  // paragraph, heading, quote, collapsible-title, or unknown text block
  const text = normalizeSpeechText(inlineText(node));
  if (text) out.push({ text, source: "body" });
}

/**
 * Extracts ordered speech blocks tagged with whether each block came from the
 * title input or the editor body (used for exact DOM word highlighting).
 */
export function extractNoteSpeechBlocks(
  title: string,
  content: string,
): SpeechBlock[] {
  const blocks: SpeechBlock[] = [];

  const cleanTitle = normalizeSpeechText(title);
  if (cleanTitle && cleanTitle.toLowerCase() !== "untitled note") {
    blocks.push({ text: cleanTitle, source: "title" });
  }

  if (content) {
    try {
      const parsed = JSON.parse(content) as { root?: LexicalNodeLike };
      const children = parsed.root?.children;
      if (Array.isArray(children)) {
        for (const block of children) {
          collectBlocks(block, blocks);
        }
        return blocks;
      }
    } catch {
      // Fall through to plain-text parsing below.
    }

    const plainBlocks = content
      .split(/\n\s*\n/)
      .map(normalizeSpeechText)
      .filter(Boolean);
    for (const text of plainBlocks) {
      blocks.push({ text, source: "body" });
    }
  }

  return blocks;
}

/**
 * Extracts ordered, human-readable paragraphs from a note's title and stored
 * Lexical JSON (falling back to plain text if content isn't JSON).
 */
export function extractNoteParagraphs(
  title: string,
  content: string,
): string[] {
  return extractNoteSpeechBlocks(title, content).map((b) => b.text);
}

function splitLongSegment(segment: string, maxChars: number): string[] {
  if (segment.length <= maxChars) return [segment];
  const parts: string[] = [];
  let remaining = segment;

  while (remaining.length > maxChars) {
    const slice = remaining.slice(0, maxChars);
    // Prefer breaking at a clause boundary, then whitespace.
    let breakAt = Math.max(
      slice.lastIndexOf("; "),
      slice.lastIndexOf(": "),
      slice.lastIndexOf(", "),
      slice.lastIndexOf(" — "),
    );
    if (breakAt > Math.floor(maxChars * 0.45)) {
      breakAt += 1; // keep punctuation with the left chunk
    } else {
      breakAt = slice.lastIndexOf(" ");
    }
    if (breakAt <= 0) breakAt = maxChars;
    const head = remaining.slice(0, breakAt).trim();
    if (head) parts.push(head);
    remaining = remaining.slice(breakAt).trim();
  }

  if (remaining) parts.push(remaining);
  return parts;
}

/**
 * Splits a single paragraph into low-latency sentence chunks for streaming-like
 * playback. The first chunk is intentionally capped shorter so Kokoro can emit
 * the very first audio buffer as fast as possible.
 */
export function splitParagraphIntoChunks(paragraph: string): string[] {
  const clean = normalizeSpeechText(paragraph);
  if (!clean) return [];

  // Split on sentence-ending punctuation followed by whitespace.
  const sentences = clean
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length === 0) return [clean];

  const rawChunks: string[] = [];
  for (let i = 0; i < sentences.length; i++) {
    const limit = i === 0 ? MAX_FIRST_CHUNK_CHARS : MAX_CHUNK_CHARS;
    rawChunks.push(...splitLongSegment(sentences[i], limit));
  }

  // Merge tiny trailing fragments into the previous chunk when safe so speech
  // cadence stays smooth without extra model invocations.
  const merged: string[] = [];
  for (let i = 0; i < rawChunks.length; i++) {
    const chunk = rawChunks[i];
    if (i === 0) {
      merged.push(chunk);
      continue;
    }
    const prev = merged[merged.length - 1];
    const limit = merged.length === 1 ? MAX_FIRST_CHUNK_CHARS : MAX_CHUNK_CHARS;
    if (chunk.length < 36 && prev.length + 1 + chunk.length <= limit) {
      merged[merged.length - 1] = `${prev} ${chunk}`;
    } else {
      merged.push(chunk);
    }
  }

  return merged;
}
