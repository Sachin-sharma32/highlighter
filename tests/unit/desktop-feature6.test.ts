import { beforeEach, describe, expect, it } from "vitest";
import {
  activeLocalAiBaseUrl,
  buildLocalAiSystemPrompt,
  buildLocalMcpClientSnippet,
  DEFAULT_LOCAL_AI_PREFS,
  isLocalAiReady,
  LOCAL_AI_PREFS_KEY,
  readLocalAiPrefs,
  saveLocalAiPrefs,
} from "../../web/src/lib/localAiStore";
import {
  decideStylusToolOnPointerDown,
  DEFAULT_STYLUS_PREFS,
  isStylusEraserEvent,
  readStylusPrefs,
  saveStylusPrefs,
  shouldBlockTouchForPalmRejection,
  STYLUS_PREFS_KEY,
} from "../../web/src/lib/stylusInk";
import {
  configureLocalMcp,
  getLocalMcpStatus,
  getPendingDeepLinkRoute,
  probeLocalAi,
  refreshWindowsJumpList,
  setDesktopFocusHudTimerActive,
} from "../../web/src/lib/desktop";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("Feature 6 — Local AI Store & MCP Snippets", () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    const events: string[] = [];
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: storage,
        dispatchEvent: (e: { type: string }) => {
          events.push(e.type);
          return true;
        },
      },
      configurable: true,
    });
    if (typeof globalThis.CustomEvent === "undefined") {
      (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      };
    }
  });

  it("persists local AI preferences and computes active URL / readiness", () => {
    expect(readLocalAiPrefs()).toEqual(DEFAULT_LOCAL_AI_PREFS);
    expect(isLocalAiReady(readLocalAiPrefs())).toBe(false);

    const saved = saveLocalAiPrefs({
      enabled: true,
      provider: "lmstudio",
      lmStudioUrl: "http://127.0.0.1:1234",
      model: "qwen2.5-7b-instruct",
    });

    expect(saved.enabled).toBe(true);
    expect(activeLocalAiBaseUrl(saved)).toBe("http://127.0.0.1:1234");
    expect(isLocalAiReady(saved)).toBe(true);
    expect(window.localStorage.getItem(LOCAL_AI_PREFS_KEY)).toContain(
      "qwen2.5-7b-instruct",
    );
  });

  it("builds local AI system prompts for attached note, highlight, and SQLite RAG hits", () => {
    const noteCtx = buildLocalAiSystemPrompt({
      attachedNote: {
        title: "Distributed Consensus",
        markdown: "# Raft\nLeader election ensures safety.",
      },
    });
    expect(noteCtx.contextNote).toBe("Local · Attached note");
    expect(noteCtx.systemPrompt).toContain("Distributed Consensus");
    expect(noteCtx.systemPrompt).toContain("Leader election");

    const highlightCtx = buildLocalAiSystemPrompt({
      attachedHighlight: {
        title: "Paper Clip",
        text: "Attention is all you need.",
        url: "https://arxiv.org/abs/1706.03762",
        note: "Key transformer quote",
      },
    });
    expect(highlightCtx.contextNote).toBe("Local · Attached highlight");
    expect(highlightCtx.systemPrompt).toContain("Attention is all you need.");
    expect(highlightCtx.systemPrompt).toContain("Key transformer quote");

    const ragCtx = buildLocalAiSystemPrompt({
      mirrorHits: [
        {
          kind: "note",
          itemId: "n1",
          title: "SQLite FTS5",
          body: "Full-text search runs locally in milliseconds.",
          subtitle: "Note",
        },
        {
          kind: "book_highlight",
          itemId: "bh1",
          title: "DDIA",
          body: "Replication lag causes stale reads.",
          subtitle: "Chapter 5",
        },
      ],
    });
    expect(ragCtx.contextNote).toBe("Local SQLite RAG · 2 items");
    expect(ragCtx.systemPrompt).toContain("[1] (Note) SQLite FTS5");
    expect(ragCtx.systemPrompt).toContain("[2] (Book Quote) DDIA");

    const generalCtx = buildLocalAiSystemPrompt({});
    expect(generalCtx.contextNote).toBe("Local AI · General");
  });

  it("builds valid JSON config snippets for Antigravity, Cursor, and Claude Desktop", () => {
    const url = "http://127.0.0.1:17845/mcp";
    const agy = JSON.parse(buildLocalMcpClientSnippet(url, "antigravity"));
    expect(agy.mcpServers["marginalia-local"].serverUrl).toBe(url);

    const cursor = JSON.parse(buildLocalMcpClientSnippet(url, "cursor"));
    expect(cursor.mcpServers["marginalia-local"].url).toBe(url);

    const claude = JSON.parse(buildLocalMcpClientSnippet(url, "claude"));
    expect(claude.mcpServers["marginalia-local"].command).toBe("npx");
    expect(claude.mcpServers["marginalia-local"].args).toContain(url);
  });
});

describe("Feature 6 — Windows Ink & Stylus Whiteboard Helpers", () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "window", {
      value: { localStorage: storage },
      configurable: true,
    });
  });

  it("persists stylus preferences cleanly", () => {
    expect(readStylusPrefs()).toEqual(DEFAULT_STYLUS_PREFS);
    const next = saveStylusPrefs({ penOnlyDrawing: true });
    expect(next.penOnlyDrawing).toBe(true);
    expect(next.autoFreedrawOnPen).toBe(true);
    expect(window.localStorage.getItem(STYLUS_PREFS_KEY)).toContain(
      '"penOnlyDrawing":true',
    );
  });

  it("detects tail/barrel eraser only for pen pointer events", () => {
    expect(
      isStylusEraserEvent({ pointerType: "pen", buttons: 32, button: 0 }),
    ).toBe(true);
    expect(
      isStylusEraserEvent({ pointerType: "pen", buttons: 1, button: 5 }),
    ).toBe(true);
    expect(
      isStylusEraserEvent({ pointerType: "pen", buttons: 1, button: 0 }),
    ).toBe(false);
    expect(
      isStylusEraserEvent({ pointerType: "mouse", buttons: 32, button: 5 }),
    ).toBe(false);
  });

  it("enforces palm rejection for touch events only when pen-only mode is on", () => {
    const offPrefs = { ...DEFAULT_STYLUS_PREFS, penOnlyDrawing: false };
    const onPrefs = { ...DEFAULT_STYLUS_PREFS, penOnlyDrawing: true };

    expect(
      shouldBlockTouchForPalmRejection({ pointerType: "touch" }, offPrefs),
    ).toBe(false);
    expect(
      shouldBlockTouchForPalmRejection({ pointerType: "touch" }, onPrefs),
    ).toBe(true);
    expect(
      shouldBlockTouchForPalmRejection({ pointerType: "pen" }, onPrefs),
    ).toBe(false);
    expect(
      shouldBlockTouchForPalmRejection({ pointerType: "mouse" }, onPrefs),
    ).toBe(false);
  });

  it("decides freedraw and temporary eraser switches accurately on pen pointerdown", () => {
    // Pen tip on selection → switches to freedraw
    expect(
      decideStylusToolOnPointerDown(
        { pointerType: "pen", buttons: 1, button: 0 },
        "selection",
        DEFAULT_STYLUS_PREFS,
      ),
    ).toEqual({ nextTool: "freedraw", restoreToolOnUp: null });

    // Pen tip while user deliberately chose rectangle → leaves rectangle active
    expect(
      decideStylusToolOnPointerDown(
        { pointerType: "pen", buttons: 1, button: 0 },
        "rectangle",
        DEFAULT_STYLUS_PREFS,
      ),
    ).toEqual({ nextTool: null, restoreToolOnUp: null });

    // Tail eraser while drawing → switches to eraser and remembers freedraw to restore
    expect(
      decideStylusToolOnPointerDown(
        { pointerType: "pen", buttons: 32, button: 0 },
        "freedraw",
        DEFAULT_STYLUS_PREFS,
      ),
    ).toEqual({ nextTool: "eraser", restoreToolOnUp: "freedraw" });

    // Mouse event never auto-switches tools
    expect(
      decideStylusToolOnPointerDown(
        { pointerType: "mouse", buttons: 1, button: 0 },
        "selection",
        DEFAULT_STYLUS_PREFS,
      ),
    ).toEqual({ nextTool: null, restoreToolOnUp: null });
  });
});

describe("Feature 6 — Desktop IPC non-Tauri browser fallbacks", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: {},
      configurable: true,
    });
  });

  it("returns safe defaults outside the Tauri desktop shell", async () => {
    expect(await probeLocalAi()).toEqual([]);
    expect(await getLocalMcpStatus()).toBeNull();
    expect(await configureLocalMcp({ enabled: true, port: 17845 })).toBeNull();
    expect(await getPendingDeepLinkRoute()).toBeNull();
    await expect(refreshWindowsJumpList()).resolves.toBeUndefined();
    await expect(setDesktopFocusHudTimerActive(false)).resolves.toBeUndefined();
  });
});
