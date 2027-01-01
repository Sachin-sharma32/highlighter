import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import {
  collectionPath,
  domainPath,
  highlightPath,
  notePath,
  parseDashboardPath,
  tagPath,
} from "../../web/src/lib/routes";
import {
  firstLineFromContent,
  lexicalJsonFromMarkdown,
  previewFromContent,
} from "../../web/src/lib/noteContent";
import { parseBookFile } from "../../web/src/lib/bookParser";
import {
  extractReferencedMedia,
  renderAnkiCard,
  stripHtml,
} from "../../web/src/lib/anki/templateRenderer";

describe("web/src/lib/routes", () => {
  const colId = "col_abc" as Id<"collections">;
  const noteId = "note_123" as Id<"notes">;
  const hlId = "hl_456" as Id<"highlights">;

  it("generates and parses all dashboard routes cleanly", () => {
    expect(collectionPath("inbox")).toBe("/inbox");
    expect(collectionPath("all")).toBe("/highlights");
    expect(collectionPath("notes")).toBe("/with-notes");
    expect(collectionPath("custom-notes")).toBe("/notes");
    expect(collectionPath(colId)).toBe("/collections/col_abc");

    expect(notePath(noteId)).toBe("/notes/note_123");
    expect(notePath(noteId, colId)).toBe("/collections/col_abc/notes/note_123");

    expect(highlightPath(hlId, { collectionId: "inbox" })).toBe(
      "/inbox/hl_456",
    );
    expect(highlightPath(hlId, { collectionId: "notes" })).toBe(
      "/with-notes/hl_456",
    );
    expect(highlightPath(hlId, { collectionId: colId })).toBe(
      "/collections/col_abc/highlights/hl_456",
    );
    expect(highlightPath(hlId, { tag: "design systems" })).toBe(
      "/tags/design%20systems/hl_456",
    );
    expect(highlightPath(hlId, { domain: "example.com" })).toBe(
      "/domains/example.com/hl_456",
    );

    expect(tagPath("ai/ml")).toBe("/tags/ai%2Fml");
    expect(domainPath("news.ycombinator.com")).toBe(
      "/domains/news.ycombinator.com",
    );

    expect(parseDashboardPath("/")).toMatchObject({
      activeCollectionId: "custom-notes",
      lastSelectedKind: "note",
    });
    expect(parseDashboardPath("/inbox/hl_456")).toMatchObject({
      activeCollectionId: "inbox",
      selectedHighlightId: hlId,
      lastSelectedKind: "highlight",
    });
    expect(
      parseDashboardPath("/collections/col_abc/notes/note_123"),
    ).toMatchObject({
      activeCollectionId: colId,
      selectedNoteId: noteId,
      lastSelectedKind: "note",
    });
    expect(parseDashboardPath("/tags/design%20systems/hl_456")).toMatchObject({
      activeCollectionId: "all",
      activeTag: "design systems",
      selectedHighlightId: hlId,
    });
    expect(parseDashboardPath("/domains/example.com/hl_456")).toMatchObject({
      activeCollectionId: "all",
      activeDomain: "example.com",
      selectedHighlightId: hlId,
    });
  });
});

describe("web/src/lib/noteContent", () => {
  it("extracts first line and multi-block previews from Lexical JSON and plain text", () => {
    const json = lexicalJsonFromMarkdown(
      "First line\n\nSecond paragraph\n\nThird",
    );
    expect(firstLineFromContent(json)).toBe("First line");
    expect(previewFromContent(json, 2)).toBe("First line · Second paragraph");
    expect(firstLineFromContent("Raw plain text\nsecond line")).toBe(
      "Raw plain text",
    );
    expect(firstLineFromContent("")).toBe("");
    expect(previewFromContent(null)).toBe("");
  });
});

describe("web/src/lib/bookParser", () => {
  it("parses multi-chapter Markdown books and escapes HTML safely", async () => {
    const ch1Body = "First chapter content. ".repeat(25);
    const ch2Body =
      "Second chapter content with <script>alert(1)</script> text.";
    const md = `# Opening Chapter\n\n${ch1Body}\n\n# Second Chapter\n\n${ch2Body}`;
    const file = new File([md], "my_great_book.md", { type: "text/markdown" });

    const parsed = await parseBookFile(file);
    expect(parsed.format).toBe("md");
    expect(parsed.title).toBe("my great book");
    expect(parsed.chapters.length).toBe(2);
    expect(parsed.chapters[0]?.title).toBe("Opening Chapter");
    expect(parsed.chapters[1]?.title).toBe("Second Chapter");
    expect(parsed.chapters[1]?.html).not.toContain("<script>");
    expect(parsed.totalChars).toBeGreaterThan(100);
  });

  it("rejects empty files and unsupported extensions", async () => {
    await expect(
      parseBookFile(new File(["   "], "empty.txt", { type: "text/plain" })),
    ).rejects.toThrow(/empty/i);
    await expect(
      parseBookFile(
        new File(["hello"], "book.pdf", { type: "application/pdf" }),
      ),
    ).rejects.toThrow(/Unsupported/i);
  });
});

describe("web/src/lib/anki/templateRenderer", () => {
  it("strips HTML and sound tags cleanly", () => {
    expect(
      stripHtml("<div>Hello<br/><b>world</b> [sound:clip.mp3]</div>"),
    ).toBe("Hello world");
  });

  it("extracts image, audio, and CSS url media references with NFC normalization", () => {
    const media = extractReferencedMedia([
      `[sound:u\u0308bung.mp3] <img src="diagram.png" /> <img src="https://cdn.example.com/remote.png" />`,
      `.card { background: url("paper.jpg"); }`,
    ]);
    expect(media).toContain("übung.mp3");
    expect(media).toContain("diagram.png");
    expect(media).toContain("paper.jpg");
    expect(media).not.toContain("https://cdn.example.com/remote.png");
  });

  it("renders Basic cards, rewrites media URLs, and sanitizes XSS scripts", () => {
    const rendered = renderAnkiCard(
      `{{Front}}`,
      `{{FrontSide}}<hr id=answer>{{Back}}`,
      {
        fields: {
          Front: `der Hund [sound:hund.mp3] <img src="dog.png" onerror="alert(1)">`,
          Back: `the dog <script>alert("xss")</script>`,
        },
        fieldValues: ["der Hund", "the dog"],
        fieldNames: ["Front", "Back"],
        deckName: "German::A1",
        cardName: "Card 1",
        tags: ["noun"],
        isCloze: false,
        templateOrd: 0,
        mediaUrls: {
          "dog.png": "https://storage.example.com/dog.png",
          "hund.mp3": "https://storage.example.com/hund.mp3",
        },
      },
    );

    expect(rendered.front.html).toContain("der Hund");
    expect(rendered.front.html).toContain(
      "https://storage.example.com/dog.png",
    );
    expect(rendered.front.html).not.toContain("onerror");
    expect(rendered.front.sounds).toContain("hund.mp3");
    expect(rendered.back.html).toContain("the dog");
    expect(rendered.back.html).not.toContain("<script>");
  });

  it("renders Cloze deletions with hint on front and revealed answer on back", () => {
    const rendered = renderAnkiCard(`{{cloze:Text}}`, `{{cloze:Text}}`, {
      fields: {
        Text: `Berlin is the capital of {{c1::Germany::country}}.`,
      },
      fieldValues: [`Berlin is the capital of {{c1::Germany::country}}.`],
      fieldNames: ["Text"],
      deckName: "Geography",
      cardName: "Cloze 1",
      tags: [],
      isCloze: true,
      templateOrd: 0,
    });

    expect(rendered.front.html).toContain("[country]");
    expect(rendered.front.html).not.toContain("Germany");
    expect(rendered.back.html).toContain("Germany");
  });
});
