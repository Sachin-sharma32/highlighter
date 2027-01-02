import { beforeEach, describe, expect, it, vi } from "vitest";

const mockInvoke = vi.fn();
const mockIsTauri = vi.fn(() => false);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
  isTauri: () => mockIsTauri(),
}));

import { lexicalJsonToMarkdown } from "../../web/src/lib/lexicalToMarkdown";
import {
  buildOfflineLibrarySnapshot,
  formatRelativeSyncTime,
  isDailyBackupDue,
} from "../../web/src/lib/desktopStorage";
import { markdownToLexicalJson } from "../../convex/noteFormat";
import {
  enqueueOfflineOutbox,
  getOfflineOutbox,
  getOfflineStorageStatus,
  listOfflineItems,
  searchOfflineMirror,
  syncOfflineMirror,
} from "../../web/src/lib/desktop";

describe("lexicalJsonToMarkdown", () => {
  it("round-trips rich Markdown notes including headings, lists, quotes, code, and links", () => {
    const sourceMd = [
      "# Reading Notes",
      "",
      "A paragraph with **bold**, *italic*, and `inline code` plus a [link](https://example.com).",
      "",
      "> A memorable quote",
      "",
      "- First item",
      "- Second item",
      "",
      "```ts",
      "const x = 42;",
      "```",
    ].join("\n");

    const lexical = markdownToLexicalJson(sourceMd);
    const md = lexicalJsonToMarkdown(lexical, "note");

    expect(md).toContain("# Reading Notes");
    expect(md).toContain("**bold**");
    expect(md).toContain("*italic*");
    expect(md).toContain("`inline code`");
    expect(md).toContain("[link](https://example.com)");
    expect(md).toContain("> A memorable quote");
    expect(md).toContain("- First item");
    expect(md).toContain("```ts\nconst x = 42;\n```");
  });

  it("formats whiteboards and plain text fallbacks cleanly", () => {
    expect(lexicalJsonToMarkdown("{}", "whiteboard")).toContain("Excalidraw");
    expect(lexicalJsonToMarkdown("plain text note", "note")).toBe(
      "plain text note",
    );
    expect(lexicalJsonToMarkdown("", "note")).toBe("");
  });
});

describe("desktopStorage helpers & IPC bridge", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockIsTauri.mockReset();
  });

  it("builds a complete OfflineLibrarySnapshot with Markdown + plain text", () => {
    const lexical = markdownToLexicalJson("## Ideas\n\n- Offline SQLite");
    const snap = buildOfflineLibrarySnapshot({
      userEmail: "reader@marginalia.dev",
      highlights: [
        {
          _id: "h1",
          title: "Essay",
          url: "https://example.com",
          text: "Local-first software",
          color: "amber",
          tags: ["local-first"],
          createdAt: 1000,
        },
      ],
      notes: [
        {
          _id: "n1",
          title: "Plan",
          type: "note",
          content: lexical,
          createdAt: 1000,
          updatedAt: 2000,
        },
      ],
      bookHighlights: [],
      todos: [
        {
          _id: "t1",
          text: "Test offline mode",
          done: false,
          createdAt: 1000,
        },
      ],
      collections: [{ _id: "c1", name: "Engineering" }],
    });

    expect(snap.userEmail).toBe("reader@marginalia.dev");
    expect(snap.notes[0]?.markdown).toContain("## Ideas");
    expect(snap.notes[0]?.markdown).toContain("- Offline SQLite");
    expect(snap.notes[0]?.plainText).toContain("Ideas");
    expect(snap.highlights).toHaveLength(1);
    expect(snap.todos).toHaveLength(1);
    expect(snap.collections).toHaveLength(1);
  });

  it("evaluates daily backup schedule and formats relative sync times", () => {
    const now = 1_800_000_000_000;
    expect(isDailyBackupDue(null, now)).toBe(true);
    expect(isDailyBackupDue(now - 23 * 3600_000, now)).toBe(false);
    expect(isDailyBackupDue(now - 25 * 3600_000, now)).toBe(true);

    expect(formatRelativeSyncTime(null, now)).toBe("Not synced yet");
    expect(formatRelativeSyncTime(now - 10_000, now)).toBe("Just now");
    expect(formatRelativeSyncTime(now - 12 * 60_000, now)).toBe("12m ago");
    expect(formatRelativeSyncTime(now - 3 * 3600_000, now)).toBe("3h ago");
    expect(formatRelativeSyncTime(now - 2 * 86400_000, now)).toBe("2d ago");
  });

  it("no-ops in browser and invokes storage commands on desktop", async () => {
    mockIsTauri.mockReturnValue(false);
    expect(await getOfflineStorageStatus()).toBeNull();
    expect(await searchOfflineMirror("test")).toEqual([]);
    expect(await listOfflineItems("note")).toEqual([]);
    expect(await getOfflineOutbox()).toEqual([]);
    expect(await enqueueOfflineOutbox("todo", { text: "hi" })).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();

    mockIsTauri.mockReturnValue(true);
    mockInvoke.mockResolvedValueOnce({ id: 1, kind: "todo" });
    await enqueueOfflineOutbox("todo", { text: "offline task" });
    expect(mockInvoke).toHaveBeenCalledWith("enqueue_offline_outbox", {
      kind: "todo",
      payloadJson: JSON.stringify({ text: "offline task" }),
    });

    mockInvoke.mockResolvedValueOnce({ highlightCount: 1 });
    await syncOfflineMirror({
      highlights: [],
      notes: [],
      bookHighlights: [],
      todos: [],
      collections: [],
    });
    expect(mockInvoke).toHaveBeenCalledWith("sync_offline_mirror", {
      snapshot: {
        highlights: [],
        notes: [],
        bookHighlights: [],
        todos: [],
        collections: [],
      },
    });
  });
});
