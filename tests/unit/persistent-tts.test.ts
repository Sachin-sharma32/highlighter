import { beforeEach, describe, expect, it } from "vitest";
import {
  buildCleanBookChapterHtml,
  buildSpeechQueue,
  extractBookSpeechData,
} from "../../web/src/lib/tts/bookSpeech";
import {
  clearNoteResumePosition,
  readNoteResumeMap,
  saveNoteResumePosition,
} from "../../web/src/lib/tts/resumeStore";
import {
  createRangeFromOffsets,
  getOffsetsFromRange,
} from "../../web/src/lib/bookHighlights";
import { getTtsSourceKey } from "../../web/src/contexts/TtsAudioContext";
import type { Id } from "../../convex/_generated/dataModel";

describe("Persistent TTS book speech & background bookmark extraction", () => {
  it("extracts exact word bookmark offsets matching mounted BookReader DOM", () => {
    const rawHtml = `
      <h1>Chapter 1: Wonder</h1>
      <blockquote><blockquote><p>Strange is our situation here on Earth.</p></blockquote></blockquote>
      <table><tbody><tr><td><p>Ignored Cell</p></td></tr></tbody></table>
      <p>Careful observation reveals remarkable serendipity across chapters.</p>
    `;
    const fullHtml = buildCleanBookChapterHtml(rawHtml, "Chapter 1: Wonder");
    const data = extractBookSpeechData(fullHtml);

    expect(data.blocks.length).toBeGreaterThanOrEqual(3);
    expect(data.chunks.length).toBeGreaterThanOrEqual(3);
    expect(data.wordBookmarks.length).toBe(data.chunks.length);

    // Table text is skipped consistently across speech and bookmarks.
    const joined = data.chunks.map((c) => c.text).join(" ");
    expect(joined).not.toContain("Ignored Cell");
    expect(joined).toContain("serendipity");

    // Verify offscreen wordBookmark offsets match mounted DOM getOffsetsFromRange byte-for-byte.
    const mounted = document.createElement("div");
    mounted.innerHTML = fullHtml;
    document.body.appendChild(mounted);
    try {
      let foundSerendipity = false;
      let prevScrollPct = -1;
      for (const chunkWords of data.wordBookmarks) {
        for (const meta of chunkWords) {
          if (!meta) continue;
          expect(meta.scrollPct).toBeGreaterThanOrEqual(prevScrollPct);
          prevScrollPct = meta.scrollPct;
          if (meta.wordText === "serendipity") {
            foundSerendipity = true;
            const range = createRangeFromOffsets(
              mounted,
              meta.startOffset,
              meta.endOffset,
            );
            expect(range).not.toBeNull();
            const liveInfo = getOffsetsFromRange(mounted, range!);
            expect(liveInfo).not.toBeNull();
            expect(liveInfo!.wordText).toBe(meta.wordText);
            expect(liveInfo!.startOffset).toBe(meta.startOffset);
            expect(liveInfo!.endOffset).toBe(meta.endOffset);
            expect(liveInfo!.snippet).toBe(meta.snippet);
          }
        }
      }
      expect(foundSerendipity).toBe(true);
    } finally {
      mounted.remove();
    }
  });

  it("handles empty or whitespace-only chapter HTML gracefully", () => {
    expect(extractBookSpeechData("")).toEqual({
      blocks: [],
      chunks: [],
      paragraphStartIndex: [],
      wordBookmarks: [],
    });
    const emptyBlocks = buildSpeechQueue([]);
    expect(emptyBlocks).toEqual({ chunks: [], paragraphStartIndex: [] });
  });
});

describe("Note TTS resume checkpoint store", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("saves, reads, updates, and clears note resume positions", () => {
    expect(readNoteResumeMap()).toEqual({});

    let map = saveNoteResumePosition({}, "note-1", 4, 9);
    expect(map["note-1"]?.paragraphIndex).toBe(4);
    expect(map["note-1"]?.chunkIndex).toBe(9);
    expect(readNoteResumeMap()["note-1"]?.chunkIndex).toBe(9);

    map = saveNoteResumePosition(map, "note-2", 1, 2);
    expect(Object.keys(readNoteResumeMap())).toHaveLength(2);

    const cleared = clearNoteResumePosition(map, "note-1");
    expect(cleared["note-1"]).toBeUndefined();
    expect(readNoteResumeMap()["note-1"]).toBeUndefined();
    expect(readNoteResumeMap()["note-2"]?.paragraphIndex).toBe(1);
  });

  it("caps stored entries to 30 most recent notes and ignores malformed storage", () => {
    let map = readNoteResumeMap();
    for (let i = 0; i < 40; i++) {
      map = {
        ...map,
        [`note-${i}`]: {
          paragraphIndex: i,
          chunkIndex: i * 2,
          updatedAt: 1000 + i,
        },
      };
    }
    const saved = saveNoteResumePosition(map, "note-latest", 3, 7);
    expect(Object.keys(saved).length).toBeLessThanOrEqual(30);
    expect(saved["note-latest"]).toBeDefined();
    expect(saved["note-0"]).toBeUndefined();

    window.localStorage.setItem("marginalia.tts.noteResume", "not-json{");
    expect(readNoteResumeMap()).toEqual({});

    window.localStorage.setItem(
      "marginalia.tts.noteResume",
      JSON.stringify({
        bad: { paragraphIndex: -5, chunkIndex: "x" },
        good: { paragraphIndex: 2.9, chunkIndex: 5.1, updatedAt: 42 },
      }),
    );
    expect(readNoteResumeMap()).toEqual({
      good: { paragraphIndex: 2, chunkIndex: 5, updatedAt: 42 },
    });
  });
});

describe("Global TTS source key derivation", () => {
  it("produces distinct deterministic keys for notes, book chapters, and null", () => {
    expect(getTtsSourceKey(null)).toBeNull();
    expect(
      getTtsSourceKey({
        kind: "note",
        noteId: "n1" as Id<"notes">,
        title: "A",
        route: "/notes/n1",
      }),
    ).toBe("note:n1");
    expect(
      getTtsSourceKey({
        kind: "book",
        bookId: "b1" as Id<"books">,
        bookTitle: "Book",
        chapterIndex: 2,
        chapterTitle: "Ch 3",
        chapterCount: 5,
        route: "/books/b1",
      }),
    ).toBe("book:b1:2");
  });
});
