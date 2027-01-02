import { beforeEach, describe, expect, it, vi } from "vitest";

const mockInvoke = vi.fn();
const mockIsTauri = vi.fn(() => false);
const mockListen = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
  isTauri: () => mockIsTauri(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

import {
  clearPendingDesktopApkgFiles,
  consumeDesktopApkgFile,
  formatCacheSize,
  localApkgPayloadToFile,
  PENDING_APKG_EVENT,
  pickDefaultMicroReviewDeckId,
  queueDesktopApkgFile,
} from "../../web/src/lib/desktopFlashcards";
import {
  DEFAULT_DESKTOP_PREFS,
  readDesktopPrefs,
  writeDesktopPrefs,
} from "../../web/src/lib/desktopCompanion";
import {
  cacheFlashcardMedia,
  clearFlashcardMediaCache,
  getCachedFlashcardMedia,
  getFlashcardMediaCacheStats,
  getPendingApkgFiles,
  getPendingMicroReview,
  openDesktopMicroReview,
  toggleDesktopMicroReview,
} from "../../web/src/lib/desktop";

describe("desktopFlashcards helpers", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    clearPendingDesktopApkgFiles();
    mockInvoke.mockReset();
    mockIsTauri.mockReset();
    mockListen.mockReset();
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
      clear: () => storage.clear(),
    });
  });

  it("converts base64 local .apkg payloads into File instances", async () => {
    const raw = "PK\x03\x04fake-apkg-bytes";
    const file = localApkgPayloadToFile({
      path: "C:\\Decks\\German_A1.apkg",
      fileName: "German_A1.apkg",
      extension: "apkg",
      sizeBytes: raw.length,
      base64: btoa(raw),
    });
    expect(file.name).toBe("German_A1.apkg");
    expect(file.type).toBe("application/octet-stream");
    expect(await file.text()).toBe(raw);
  });

  it("queues and consumes pending desktop .apkg files with DOM event notification", () => {
    const spy = vi.fn();
    window.addEventListener(PENDING_APKG_EVENT, spy);
    try {
      const f1 = new File(["a"], "deck1.apkg");
      const f2 = new File(["b"], "deck2.colpkg");
      queueDesktopApkgFile(f1);
      queueDesktopApkgFile(f2);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(consumeDesktopApkgFile()?.name).toBe("deck1.apkg");
      expect(consumeDesktopApkgFile()?.name).toBe("deck2.colpkg");
      expect(consumeDesktopApkgFile()).toBeNull();
    } finally {
      window.removeEventListener(PENDING_APKG_EVENT, spy);
    }
  });

  it("picks preferred deck when valid, otherwise first due deck, otherwise first deck", () => {
    const decks = [
      { _id: "d1", newCount: 0, learningCount: 0, reviewCount: 0 },
      { _id: "d2", newCount: 5, learningCount: 0, reviewCount: 2 },
      { _id: "d3", newCount: 10, learningCount: 1, reviewCount: 0 },
    ];
    expect(pickDefaultMicroReviewDeckId(decks, "d3")).toBe("d3");
    expect(pickDefaultMicroReviewDeckId(decks, "missing")).toBe("d2");
    expect(pickDefaultMicroReviewDeckId(decks)).toBe("d2");
    expect(
      pickDefaultMicroReviewDeckId([
        { _id: "empty1", newCount: 0, learningCount: 0, reviewCount: 0 },
      ]),
    ).toBe("empty1");
    expect(pickDefaultMicroReviewDeckId([])).toBeNull();
  });

  it("formats cache byte sizes across KB, MB, and GB", () => {
    expect(formatCacheSize(0)).toBe("0 KB");
    expect(formatCacheSize(2048)).toBe("2 KB");
    expect(formatCacheSize(4.5 * 1024 * 1024)).toBe("4.5 MB");
    expect(formatCacheSize(1.25 * 1024 * 1024 * 1024)).toBe("1.25 GB");
  });

  it("clamps micro-review preferences safely in DesktopCompanionPrefs", () => {
    expect(readDesktopPrefs()).toEqual(DEFAULT_DESKTOP_PREFS);
    const next = writeDesktopPrefs({
      microReviewOnBreak: false,
      microReviewCadenceMinutes: 5, // clamped up to 15
      microReviewSessionSize: 99, // clamped down to 25
    });
    expect(next.microReviewOnBreak).toBe(false);
    expect(next.microReviewCadenceMinutes).toBe(15);
    expect(next.microReviewSessionSize).toBe(25);
  });

  it("no-ops safely in web browser and invokes expected Tauri commands on desktop", async () => {
    mockIsTauri.mockReturnValue(false);
    expect(await getPendingApkgFiles()).toEqual([]);
    expect(await getCachedFlashcardMedia(["a.mp3"])).toEqual({});
    expect(
      await cacheFlashcardMedia([
        { filename: "a.mp3", remoteUrl: "https://x" },
      ]),
    ).toBe(0);
    expect(await getFlashcardMediaCacheStats()).toBeNull();
    expect(await clearFlashcardMediaCache()).toBe(0);
    expect(await openDesktopMicroReview()).toBe(false);
    expect(await toggleDesktopMicroReview()).toBe(false);
    expect(await getPendingMicroReview()).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();

    mockIsTauri.mockReturnValue(true);
    mockInvoke.mockResolvedValueOnce(true);
    expect(
      await openDesktopMicroReview({
        deckId: "deck_1",
        reason: "break",
        activate: false,
      }),
    ).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("open_micro_review", {
      deckId: "deck_1",
      reason: "break",
      activate: false,
    });
  });
});
