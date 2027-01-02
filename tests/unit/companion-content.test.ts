import { describe, expect, it } from "vitest";
import {
  appendHighlightToLexicalJson,
  appendPageLinkToLexicalJson,
  appendTextBlockToLexicalJson,
  buildCompanionQuickPrompt,
  extractClozeTemplate,
  hasStructuredLexicalBlocks,
  lexicalToPlainText,
  lexicalToReadableMarkdown,
  parseMarkdownBlocks,
} from "../../extension/src/lib/companionContent";

describe("Reading Companion content helpers", () => {
  it("appends highlight quotes with clickable source links without losing existing rich blocks", () => {
    const existingRich = JSON.stringify({
      root: {
        type: "root",
        version: 1,
        direction: "ltr",
        format: "",
        indent: 0,
        children: [
          {
            type: "heading",
            tag: "h2",
            version: 1,
            children: [{ type: "text", text: "Existing Heading", version: 1 }],
          },
          { type: "paragraph", version: 1, children: [] },
        ],
      },
    });

    const next = JSON.parse(
      appendHighlightToLexicalJson(existingRich, {
        quote: "Deep work is rare and valuable.",
        note: "Remember this for sprint planning",
        title: "Cal Newport",
        url: "https://example.com/deep-work",
      }),
    );

    const types = next.root.children.map((n: { type: string }) => n.type);
    expect(types).toEqual([
      "heading",
      "quote",
      "paragraph",
      "paragraph",
      "paragraph",
    ]);
    expect(next.root.children[0].children[0].text).toBe("Existing Heading");
    expect(next.root.children[1].children[0].text).toBe(
      "Deep work is rare and valuable.",
    );
    expect(next.root.children[3].children[1].type).toBe("link");
    expect(next.root.children[3].children[1].url).toBe(
      "https://example.com/deep-work",
    );
  });

  it("formats YouTube clip links with timestamps when appending to the pinned note", () => {
    const next = JSON.parse(
      appendHighlightToLexicalJson("", {
        quote: "Explains attention mechanisms",
        title: "Transformers Lecture",
        sourceType: "youtube",
        youtubeVideoId: "abc123def45",
        clipStart: 125,
        clipEnd: 185,
      }),
    );
    const linkNode = next.root.children[1].children[1];
    expect(linkNode.url).toContain("abc123def45");
    expect(linkNode.url).toContain("t=125");
    expect(linkNode.children[0].text).toContain("2:05");
  });

  it("appends active page link with optional YouTube timestamp", () => {
    const next = JSON.parse(
      appendPageLinkToLexicalJson("", {
        title: "Lecture 4",
        url: "https://www.youtube.com/watch?v=xyz98765432",
        currentTimeSeconds: 92,
      }),
    );
    const linkNode = next.root.children[0].children[1];
    expect(linkNode.url).toContain("t=92");
    expect(linkNode.children[0].text).toContain("1:32");
  });

  it("appends AI summary text blocks cleanly with an optional bold heading", () => {
    const next = JSON.parse(
      appendTextBlockToLexicalJson(
        "",
        "First point\nSecond point",
        "AI Summary",
      ),
    );
    expect(next.root.children[0].children[0].text).toBe("AI Summary");
    expect(next.root.children[0].children[0].format).toBe(1);
    expect(next.root.children[1].children[0].text).toBe("First point");
    expect(next.root.children[2].children[0].text).toBe("Second point");
  });

  it("generates contextual quick prompts and cloze templates", () => {
    expect(
      buildCompanionQuickPrompt("summarize", {
        isYouTube: true,
        hasHighlights: true,
      }),
    ).toContain("video / clips");
    expect(extractClozeTemplate("Short quote")).toBe("{{c1::Short quote}}");
    expect(
      extractClozeTemplate("Spaced repetition improves long-term memory"),
    ).toBe("Spaced repetition improves {{c1::long-term memory}}");
    expect(extractClozeTemplate("Already {{c1::cloze}} text")).toBe(
      "Already {{c1::cloze}} text",
    );
  });

  it("parses markdown blocks safely without raw HTML", () => {
    const blocks = parseMarkdownBlocks(
      "# Title\n\n> A quote\n\n- One\n- Two\n\n1. First\n\n```js\nconst x = 1;\n```\n\nPlain line",
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "quote",
      "ul",
      "ol",
      "code",
      "p",
    ]);
  });

  it("detects structured Lexical notes and renders lossless readable preview", () => {
    const plain = JSON.stringify({
      root: {
        type: "root",
        version: 1,
        children: [
          {
            type: "paragraph",
            version: 1,
            children: [{ type: "text", text: "Hello", format: 0, version: 1 }],
          },
        ],
      },
    });
    expect(hasStructuredLexicalBlocks(plain)).toBe(false);
    expect(lexicalToPlainText(plain)).toBe("Hello");

    const withQuote = appendHighlightToLexicalJson(plain, {
      quote: "Quoted insight",
      title: "Article",
      url: "https://example.com",
    });
    expect(hasStructuredLexicalBlocks(withQuote)).toBe(true);
    const md = lexicalToReadableMarkdown(withQuote);
    expect(md).toContain("> Quoted insight");
    expect(md).toContain("Article");
  });
});
