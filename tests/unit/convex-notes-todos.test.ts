import { describe, expect, it } from "vitest";
import { nextRecurringDueAt } from "../../convex/todoHelpers";
import { computeNotePreview } from "../../convex/noteBodyHelpers";
import {
  markdownToLexicalJson,
  noteContentToText,
} from "../../convex/noteFormat";

describe("convex/todoHelpers", () => {
  it("advances daily and weekly recurrences accurately", () => {
    const base = new Date(2027, 2, 10, 9, 30, 0).getTime();
    const daily = new Date(nextRecurringDueAt(base, "daily"));
    expect(daily.getFullYear()).toBe(2027);
    expect(daily.getMonth()).toBe(2);
    expect(daily.getDate()).toBe(11);
    expect(daily.getHours()).toBe(9);

    const weekly = new Date(nextRecurringDueAt(base, "weekly"));
    expect(weekly.getDate()).toBe(17);
  });

  it("clamps month-end monthly recurrences (Jan 31 -> Feb 28 / Feb 29)", () => {
    const jan31NonLeap = new Date(2027, 0, 31, 10, 0, 0).getTime();
    const feb2027 = new Date(nextRecurringDueAt(jan31NonLeap, "monthly"));
    expect(feb2027.getFullYear()).toBe(2027);
    expect(feb2027.getMonth()).toBe(1);
    expect(feb2027.getDate()).toBe(28);

    const jan31Leap = new Date(2028, 0, 31, 10, 0, 0).getTime();
    const feb2028 = new Date(nextRecurringDueAt(jan31Leap, "monthly"));
    expect(feb2028.getFullYear()).toBe(2028);
    expect(feb2028.getMonth()).toBe(1);
    expect(feb2028.getDate()).toBe(29);
  });
});

describe("convex/noteFormat & convex/noteBodyHelpers", () => {
  it("converts rich markdown to valid Lexical JSON and back to plain text", () => {
    const md = [
      "# Heading One",
      "",
      "A paragraph with **bold**, *italic*, `code`, and [a link](https://example.com).",
      "",
      "> Quoted insight",
      "",
      "- Bullet item",
      "- [x] Checked task",
      "",
      "```ts",
      "const x = 42;",
      "```",
    ].join("\n");

    const lexical = markdownToLexicalJson(md);
    const parsed = JSON.parse(lexical) as { root: { children: unknown[] } };
    expect(parsed.root.children.length).toBeGreaterThanOrEqual(5);

    const plain = noteContentToText(lexical, "note");
    expect(plain).toContain("Heading One");
    expect(plain).toContain("bold");
    expect(plain).toContain("Quoted insight");
    expect(plain).toContain("Bullet item");
    expect(plain).toContain("const x = 42;");
  });

  it("returns whiteboard placeholder text and empty preview for whiteboards", () => {
    const wbJson = JSON.stringify({ elements: [{ id: "rect-1" }] });
    expect(noteContentToText(wbJson, "whiteboard")).toBe("[Whiteboard canvas]");
    expect(noteContentToText(wbJson)).toBe("[Whiteboard canvas]");
    expect(computeNotePreview(wbJson, "whiteboard")).toBe("");
  });

  it("truncates long note previews to 240 chars", () => {
    const longText = "a".repeat(500);
    const lexical = markdownToLexicalJson(longText);
    const preview = computeNotePreview(lexical, "note");
    expect(preview.length).toBe(240);
  });
});
