import { describe, expect, it } from "vitest";
import { cleanChapterHtml } from "../../web/src/lib/bookParser";
import {
  extractNoteSpeechBlocks,
  splitParagraphIntoChunks,
} from "../../web/src/lib/noteParagraphs";
import {
  buildChunkDomMaps,
  extractSpeechBlocksFromElement,
  findChunkAndWordForRange,
} from "../../web/src/lib/tts/wordHighlight";
import { computeWordTimings } from "../../web/src/lib/tts/wordTiming";
import {
  applyBookHighlightMarks,
  createRangeFromOffsets,
  getOffsetsFromRange,
} from "../../web/src/lib/bookHighlights";

function buildChunksFromRoot(root: HTMLElement) {
  const speechText = extractSpeechBlocksFromElement(root).join("\n\n");
  const blocks = extractNoteSpeechBlocks("", speechText);
  const chunks: Array<{
    paragraphIndex: number;
    text: string;
    source: "title" | "body";
    skipHighlight?: boolean;
  }> = [];
  blocks.forEach((block, paragraphIndex) => {
    for (const text of splitParagraphIntoChunks(block.text)) {
      chunks.push({
        paragraphIndex,
        text,
        source: block.source,
        skipHighlight: block.skipHighlight,
      });
    }
  });
  return chunks;
}

describe("Book HTML cleanup (cleanChapterHtml)", () => {
  it("converts triple-nested Calibre TOC blockquotes into clean indented paragraphs with zero orange quote bars", () => {
    const rawHtml = `
      <div></div><div><span><span><p><span><span>2</span> THE GOD HYPOTHESIS</span></p></span></span></div>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>Polytheism</span></p></span></span></div></blockquote></blockquote></blockquote>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>Monotheism</span></p></span></span></div></blockquote></blockquote></blockquote>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>Secularism, the Founding Fathers and the religion of America</span></p></span></span></div></blockquote></blockquote></blockquote>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>The poverty of agnosticism</span></p></span></span></div></blockquote></blockquote></blockquote>
      <blockquote><blockquote><blockquote><div></div><div><span><span><p><span>NOMA</span></p></span></span></div></blockquote></blockquote></blockquote>
    `;

    const cleaned = cleanChapterHtml(rawHtml, "Contents");
    const container = document.createElement("div");
    container.innerHTML = cleaned;

    // No blockquotes at all for TOC indentation entries
    expect(container.querySelectorAll("blockquote").length).toBe(0);
    // Clean indented paragraphs preserved in exact order
    const indented = Array.from(
      container.querySelectorAll("p.book-indented"),
    ).map((el) => el.textContent?.trim());
    expect(indented).toEqual([
      "Polytheism",
      "Monotheism",
      "Secularism, the Founding Fathers and the religion of America",
      "The poverty of agnosticism",
      "NOMA",
    ]);
    // Empty divs and bare spans stripped
    expect(container.querySelectorAll("span").length).toBe(0);
    expect(container.querySelectorAll("div").length).toBe(0);
  });

  it("flattens nested prose blockquotes into a single blockquote while converting bibliography runs to indented paragraphs", () => {
    const proseHtml = `
      <blockquote><blockquote>
        <p><span><span>Strange is our situation here on Earth. Each of us comes for a short visit, not knowing why.</span></span></p>
      </blockquote></blockquote>
      <p>–<span><span>ALBERT EINSTEIN</span></span></p>
      <div></div><div><p>Many religious people find it hard to imagine how morality arises.</p></div>
    `;
    const cleanedProse = cleanChapterHtml(proseHtml, "6 THE ROOTS OF MORALITY");
    const proseEl = document.createElement("div");
    proseEl.innerHTML = cleanedProse;

    expect(proseEl.querySelectorAll("blockquote").length).toBe(1);
    expect(proseEl.querySelectorAll("blockquote blockquote").length).toBe(0);
    expect(proseEl.querySelector("blockquote")?.textContent).toContain(
      "Strange is our situation here on Earth.",
    );

    const bibHtml = `
      <blockquote><blockquote><p>Adams, D. (2003). The Salmon of Doubt. London: Pan.</p></blockquote></blockquote>
      <blockquote><blockquote><p>Atkins, P. W. (1992). Creation Revisited. Oxford: W. H. Freeman.</p></blockquote></blockquote>
      <blockquote><blockquote><p>Atran, S. (2002). In Gods We Trust. Oxford: Oxford University Press.</p></blockquote></blockquote>
    `;
    const cleanedBib = cleanChapterHtml(bibHtml, "Books cited or recommended");
    const bibEl = document.createElement("div");
    bibEl.innerHTML = cleanedBib;

    expect(bibEl.querySelectorAll("blockquote").length).toBe(0);
    expect(bibEl.querySelectorAll("p.book-indented").length).toBe(3);
  });
});

describe("Book TTS speech extraction & double-click word alignment", () => {
  it("aligns every chunk 1-to-1 with DOM words across nested blockquotes, tables, em-dashes, and highlights", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    try {
      // Deliberately include raw nested blockquotes AND a table AND highlights
      // to verify TTS extraction never duplicates or drifts even on messy DOM.
      root.innerHTML = `
        <h1 class="book-chapter-title">Chapter 7: Moral Zeitgeist</h1>
        <blockquote><blockquote>
          <p>Politics has slain its thousands, but religion has slain its tens of thousands.</p>
        </blockquote></blockquote>
        <p>– SEAN O’CASEY</p>
        <p>First body paragraph discussing historical ethics and human progress.</p>
        <table><tbody>
          <tr><td><p>New Zealand</p></td><td><p>1893</p></td></tr>
          <tr><td><p>Norway</p></td><td><p>1913</p></td></tr>
        </tbody></table>
        <p>This spread of dates through the twentieth century is a gauge of the shifting Zeitgeist.</p>
        <p>Final paragraph with distinctive target word serendipity at the very end.</p>
      `;

      // Paint a user highlight on "shifting Zeitgeist" to verify <mark> splits don't break alignment.
      const fullText = root.textContent ?? "";
      const hlStart = fullText.indexOf("shifting Zeitgeist");
      applyBookHighlightMarks(root, [
        {
          _id: "hl-1",
          text: "shifting Zeitgeist",
          startOffset: hlStart,
          endOffset: hlStart + "shifting Zeitgeist".length,
          color: "amber",
        },
      ]);

      const chunks = buildChunksFromRoot(root);
      // Nested blockquote must appear ONCE, never twice, and table cells must not desync speech.
      const joined = chunks.map((c) => c.text).join(" ");
      expect(joined.match(/Politics has slain/g)).toHaveLength(1);
      expect(joined).not.toContain("New Zealand");

      const maps = buildChunkDomMaps(root, chunks);
      expect(maps).toHaveLength(chunks.length);

      // Every single chunk must align token-for-token to its exact DOM words!
      for (let i = 0; i < chunks.length; i++) {
        const expectedTokens = chunks[i]!.text.match(/\S+/g) ?? [];
        const mappedTokens = maps[i]!.words.map((w) => w.text);
        expect(mappedTokens).toEqual(expectedTokens);
      }

      // Simulate double-clicking "serendipity" AFTER the nested blockquote, em-dash, table, and highlight.
      const currentText = root.textContent ?? "";
      const targetIdx = currentText.indexOf("serendipity");
      expect(targetIdx).toBeGreaterThan(0);
      const clickedRange = createRangeFromOffsets(
        root,
        targetIdx,
        targetIdx + "serendipity".length,
      );
      expect(clickedRange).not.toBeNull();

      const hit = findChunkAndWordForRange(root, chunks, clickedRange!);
      expect(hit).not.toBeNull();
      const matchedChunk = chunks[hit!.chunkIndex]!;
      const chunkWords = matchedChunk.text.match(/\S+/g) ?? [];
      expect(chunkWords[hit!.wordIndex]).toBe("serendipity");

      // Also simulate double-clicking "Zeitgeist." right inside the <mark> highlight.
      const zIdx = currentText.indexOf("Zeitgeist");
      const zRange = createRangeFromOffsets(
        root,
        zIdx,
        zIdx + "Zeitgeist".length,
      );
      const zHit = findChunkAndWordForRange(root, chunks, zRange!);
      expect(zHit).not.toBeNull();
      const zWords = chunks[zHit!.chunkIndex]!.text.match(/\S+/g) ?? [];
      expect(zWords[zHit!.wordIndex]).toContain("Zeitgeist");
    } finally {
      root.remove();
    }
  });

  it("does not corrupt subsequent chunk alignment when an unmapped synthetic chunk is present", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    try {
      root.innerHTML = `<p>Alpha beta gamma.</p><p>Delta epsilon zeta.</p>`;
      const chunks = [
        { text: "Alpha beta gamma.", source: "body" as const },
        {
          text: "Completely unrelated phantom sentence.",
          source: "body" as const,
        },
        { text: "Delta epsilon zeta.", source: "body" as const },
      ];
      const maps = buildChunkDomMaps(root, chunks);
      expect(maps[0]!.words.map((w) => w.text)).toEqual([
        "Alpha",
        "beta",
        "gamma.",
      ]);
      // Phantom chunk must NOT consume "Delta epsilon zeta."
      expect(maps[1]!.words).toEqual([]);
      expect(maps[2]!.words.map((w) => w.text)).toEqual([
        "Delta",
        "epsilon",
        "zeta.",
      ]);
    } finally {
      root.remove();
    }
  });

  it("maps past-the-end element offsets to the end of the last text node instead of the start", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>Hello world</p>";
    document.body.appendChild(root);
    try {
      const p = root.querySelector("p")!;
      const range = document.createRange();
      range.setStart(p.firstChild!, 6);
      range.setEnd(p, p.childNodes.length);
      const info = getOffsetsFromRange(root, range);
      expect(info?.wordText).toBe("world");
      expect(info?.startOffset).toBe(6);
      expect(info?.endOffset).toBe(11);
    } finally {
      root.remove();
    }
  });

  it("uses fallbackDuration in computeWordTimings for compressed cloud TTS blobs", async () => {
    const fakeMp3 = new Blob([new Uint8Array([0x49, 0x44, 0x33, 0x03])], {
      type: "audio/mpeg",
    });
    const timings = await computeWordTimings(
      "One two three four five six.",
      fakeMp3,
      4.5,
    );
    expect(timings).toHaveLength(6);
    expect(timings[0]!.start).toBe(0);
    expect(timings[5]!.end).toBeCloseTo(4.5, 2);
  });
});
