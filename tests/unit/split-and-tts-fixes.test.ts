import { describe, expect, it } from "vitest";
import {
  isIosWebKit,
  pickBestDeviceVoice,
  tokenizeWordsWithOffsets,
  wordIndexForCharOffset,
} from "../../web/src/lib/tts/deviceSpeech";
import { providerBadgeLabel } from "../../web/src/lib/tts/cloudTts";
import { matchInsertLineShortcut } from "../../web/src/lib/editorLineShortcuts";
import {
  clampSidePanelRatio,
  defaultSidePanelTabTitle,
  useAppStore,
} from "../../web/src/store";
import { shouldCollapseListColumn } from "../../web/src/contexts/PaneLayoutContext";

describe("deviceSpeech iOS crash-safe TTS helpers", () => {
  it("detects iPhone, iPad, and iPadOS MacIntel touch devices accurately", () => {
    expect(
      isIosWebKit({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
      }),
    ).toBe(true);

    expect(
      isIosWebKit({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe(true);

    expect(
      isIosWebKit({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
        platform: "Win32",
        maxTouchPoints: 0,
      }),
    ).toBe(false);
  });

  it("prefers local Enhanced/Siri English voices over generic defaults", () => {
    const mockVoices = [
      { name: "Albert", lang: "en-US", localService: true, default: true },
      {
        name: "Samantha (Enhanced)",
        lang: "en-US",
        localService: true,
        default: false,
      },
      {
        name: "Google US English",
        lang: "en-US",
        localService: false,
        default: false,
      },
    ] as unknown as SpeechSynthesisVoice[];

    expect(pickBestDeviceVoice(mockVoices)?.name).toBe("Samantha (Enhanced)");
    expect(pickBestDeviceVoice([])).toBeNull();
  });

  it("maps SpeechSynthesis charIndex offsets accurately to word indices", () => {
    const spans = tokenizeWordsWithOffsets("Hello world from Marginalia.");
    expect(spans).toHaveLength(4);
    expect(wordIndexForCharOffset(spans, 0)).toBe(0);
    expect(wordIndexForCharOffset(spans, 6)).toBe(1);
    expect(wordIndexForCharOffset(spans, 12)).toBe(2);
    expect(wordIndexForCharOffset(spans, 17)).toBe(3);
    expect(wordIndexForCharOffset(spans, 99)).toBe(3);
  });

  it("labels device TTS provider cleanly", () => {
    expect(providerBadgeLabel("device")).toBe("Device Voice");
    expect(providerBadgeLabel("kokoro")).toBe("Kokoro");
  });
});

describe("editor line insertion & split side panel helpers", () => {
  it("matches Ctrl+Shift+Enter above and Ctrl+Enter below", () => {
    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toBe("above");
    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe("below");
    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: false,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toBeNull();
  });

  it("clamps resizable split side panel ratios to safe bounds", () => {
    expect(clampSidePanelRatio(0.5)).toBe(0.5);
    expect(clampSidePanelRatio(0.05)).toBe(0.26);
    expect(clampSidePanelRatio(0.95)).toBe(0.74);
    expect(clampSidePanelRatio(Number.NaN)).toBe(0.5);
  });

  it("collapses secondary Notes/Highlights sidebar whenever split screen is open or pane is narrow", () => {
    // Split screen open collapses secondary sidebar even on wide 1920px+ displays
    expect(shouldCollapseListColumn(true, 1200)).toBe(true);
    expect(shouldCollapseListColumn(true, 0)).toBe(true);
    // Single-pane narrow window (<680px) collapses secondary sidebar
    expect(shouldCollapseListColumn(false, 640)).toBe(true);
    // Normal wide desktop keeps 3-column master-detail layout
    expect(shouldCollapseListColumn(false, 960)).toBe(false);
    expect(shouldCollapseListColumn(false, 0)).toBe(false);
  });

  it("opens embedded browser target directly in the side panel store", () => {
    useAppStore.setState({
      sidePanelOpen: false,
      sidePanelFullscreen: false,
      sidePanelTabs: [{ id: "t1", target: { kind: "home" } }],
      activeSidePanelTabId: "t1",
      sidePanelTarget: { kind: "home" },
    });
    const store = useAppStore.getState();
    store.openInSidePanel({ kind: "browser", url: "https://example.com" });
    expect(useAppStore.getState().sidePanelOpen).toBe(true);
    expect(useAppStore.getState().sidePanelTarget).toEqual({
      kind: "browser",
      url: "https://example.com",
    });
    useAppStore.getState().setSidePanelFullscreen(true);
    useAppStore.getState().setSidePanelOpen(false);
    expect(useAppStore.getState().sidePanelOpen).toBe(false);
    expect(useAppStore.getState().sidePanelFullscreen).toBe(false);
  });

  it("manages multiple side panel tabs like browser tabs", () => {
    useAppStore.setState({
      sidePanelOpen: true,
      sidePanelTabs: [{ id: "t1", target: { kind: "home" } }],
      activeSidePanelTabId: "t1",
      sidePanelTarget: { kind: "home" },
    });

    // openInSidePanel reuses blank "home" tab instead of spawning an extra empty tab.
    useAppStore.getState().openInSidePanel({ kind: "notes" });
    let state = useAppStore.getState();
    expect(state.sidePanelTabs).toHaveLength(1);
    expect(state.activeSidePanelTabId).toBe("t1");
    expect(state.sidePanelTarget).toEqual({ kind: "notes" });

    // Calling openInSidePanel while active tab has content opens a new tab.
    useAppStore
      .getState()
      .openInSidePanel({ kind: "browser", url: "https://www.wikipedia.org" });
    state = useAppStore.getState();
    expect(state.sidePanelTabs).toHaveLength(2);
    const browserTabId = state.activeSidePanelTabId;
    expect(browserTabId).not.toBe("t1");
    expect(state.sidePanelTarget).toEqual({
      kind: "browser",
      url: "https://www.wikipedia.org",
    });

    // Live title & loading updates stick to that tab only.
    useAppStore.getState().updateSidePanelTabMeta(browserTabId, {
      title: "Wikipedia",
      loading: true,
    });
    expect(
      useAppStore.getState().sidePanelTabs.find((t) => t.id === browserTabId)
        ?.title,
    ).toBe("Wikipedia");
    expect(
      useAppStore.getState().sidePanelTabs.find((t) => t.id === browserTabId)
        ?.loading,
    ).toBe(true);

    // Adding a background tab keeps the current active tab selected.
    const bgId = useAppStore
      .getState()
      .addSidePanelTab({ kind: "highlights" }, { activate: false });
    expect(useAppStore.getState().sidePanelTabs).toHaveLength(3);
    expect(useAppStore.getState().activeSidePanelTabId).toBe(browserTabId);

    // Switching tabs updates sidePanelTarget to match the active tab.
    useAppStore.getState().setActiveSidePanelTab(bgId);
    expect(useAppStore.getState().sidePanelTarget).toEqual({
      kind: "highlights",
    });

    // Navigating inside a tab clears stale non-browser title & loading state.
    useAppStore
      .getState()
      .updateSidePanelTabTarget(browserTabId, { kind: "books" });
    const updatedBrowserTab = useAppStore
      .getState()
      .sidePanelTabs.find((t) => t.id === browserTabId);
    expect(updatedBrowserTab?.target).toEqual({ kind: "books" });
    expect(updatedBrowserTab?.title).toBeUndefined();
    expect(updatedBrowserTab?.loading).toBe(false);

    // Closing the active tab focuses the nearest neighbor.
    useAppStore.getState().closeSidePanelTab(bgId);
    expect(useAppStore.getState().sidePanelTabs).toHaveLength(2);
    expect(useAppStore.getState().activeSidePanelTabId).toBe(browserTabId);

    // Closing the last remaining tab resets to a fresh "New Tab" home tab.
    useAppStore.getState().closeSidePanelTab(browserTabId);
    useAppStore.getState().closeSidePanelTab("t1");
    state = useAppStore.getState();
    expect(state.sidePanelTabs).toHaveLength(1);
    expect(state.sidePanelTarget).toEqual({ kind: "home" });
  });

  it("derives readable default tab titles for every side panel target", () => {
    expect(defaultSidePanelTabTitle({ kind: "home" })).toBe("New Tab");
    expect(
      defaultSidePanelTabTitle({
        kind: "browser",
        url: "https://www.github.com/tauri-apps/tauri",
      }),
    ).toBe("github.com");
    expect(
      defaultSidePanelTabTitle({ kind: "browser", url: "not-a-valid-url" }),
    ).toBe("Browser");
    expect(defaultSidePanelTabTitle({ kind: "browser" })).toBe("Browser");
    expect(defaultSidePanelTabTitle({ kind: "notes" })).toBe("Notes");
    expect(defaultSidePanelTabTitle({ kind: "whiteboards" })).toBe(
      "Whiteboards",
    );
    expect(defaultSidePanelTabTitle({ kind: "highlights" })).toBe("Highlights");
    expect(defaultSidePanelTabTitle({ kind: "books" })).toBe("Books");
    expect(defaultSidePanelTabTitle({ kind: "tasks" })).toBe("Tasks");
    expect(defaultSidePanelTabTitle({ kind: "review" })).toBe("Review");
    expect(defaultSidePanelTabTitle({ kind: "ai" })).toBe("Ask AI");
    expect(defaultSidePanelTabTitle({ kind: "archive" })).toBe("Archive");
  });
});
