import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  compatibilityBadgeClass,
  DEFAULT_LOCAL_TTS_PREFS,
  formatBytesCompact,
  LOCAL_TTS_PREFS_EVENT,
  readLocalTtsPrefs,
  shortFileName,
  writeLocalTtsPrefs,
} from "../../web/src/lib/localTtsStore";
import { providerBadgeLabel } from "../../web/src/lib/tts/cloudTts";

describe("localTtsStore helpers", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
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

  it("reads defaults and persists updates with live event dispatch", () => {
    expect(readLocalTtsPrefs()).toEqual(DEFAULT_LOCAL_TTS_PREFS);

    const listener = vi.fn();
    window.addEventListener(LOCAL_TTS_PREFS_EVENT, listener);
    try {
      const next = writeLocalTtsPrefs({
        activeModelId: "orpheus-3b-q4",
        overrideCloud: true,
        orpheusVoice: "leo",
      });
      expect(next.activeModelId).toBe("orpheus-3b-q4");
      expect(next.overrideCloud).toBe(true);
      expect(next.orpheusVoice).toBe("leo");
      expect(readLocalTtsPrefs()).toEqual(next);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(LOCAL_TTS_PREFS_EVENT, listener);
    }
  });

  it("falls back safely if stored model id is invalid", () => {
    storage.set(
      "marginalia.localTts.v1",
      JSON.stringify({ activeModelId: "nonexistent-model" }),
    );
    expect(readLocalTtsPrefs().activeModelId).toBe("kokoro-82m");
  });

  it("formats disk sizes and reference file names", () => {
    expect(formatBytesCompact(0)).toBe("0 MB");
    expect(formatBytesCompact(92 * 1024 * 1024)).toBe("92 MB");
    expect(formatBytesCompact(2_092_569_120)).toBe("1.95 GB");
    expect(shortFileName("C:\\Users\\Reader\\voice.wav")).toBe("voice.wav");
    expect(shortFileName("/home/me/ref.mp3")).toBe("ref.mp3");
  });

  it("returns distinct classes for compatibility tiers and badges", () => {
    expect(compatibilityBadgeClass("recommended")).toContain("emerald");
    expect(compatibilityBadgeClass("good")).toContain("accent");
    expect(compatibilityBadgeClass("slower")).toContain("amber");
    expect(compatibilityBadgeClass("insufficient")).toContain("red");

    expect(providerBadgeLabel("orpheus")).toBe("Orpheus");
    expect(providerBadgeLabel("f5-tts")).toBe("F5-TTS");
  });
});
