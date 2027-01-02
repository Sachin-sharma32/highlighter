import { beforeEach, describe, expect, it } from "vitest";
import {
  isValidStartupTab,
  readStartupTab,
  saveStartupTab,
  STARTUP_TAB_KEY,
  STARTUP_TAB_OPTIONS,
  startupTabPath,
} from "../../web/src/lib/startupTab";
import { matchInsertLineShortcut } from "../../web/src/lib/editorLineShortcuts";
import {
  FEATURE_CATALOG,
  hasCompletedOnboarding,
  markFeatureExplored,
  markOnboardingCompleted,
  readExploredFeatureIds,
} from "../../web/src/lib/featureAtlas";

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

describe("Startup Tab preference", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: createMemoryStorage(),
        dispatchEvent: () => true,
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

  it("defaults to notes and persists valid selections", () => {
    expect(readStartupTab()).toBe("notes");
    expect(startupTabPath("notes")).toBe("/notes");
    expect(startupTabPath("books")).toBe("/books");
    expect(startupTabPath("review")).toBe("/review");
    expect(startupTabPath("highlights")).toBe("/highlights");
    expect(startupTabPath("inbox")).toBe("/inbox");
    expect(startupTabPath("tasks")).toBe("/tasks");

    expect(saveStartupTab("books")).toBe("books");
    expect(readStartupTab()).toBe("books");
    expect(window.localStorage.getItem(STARTUP_TAB_KEY)).toBe("books");
  });

  it("ignores invalid stored values safely", () => {
    window.localStorage.setItem(STARTUP_TAB_KEY, "nonexistent");
    expect(isValidStartupTab("nonexistent")).toBe(false);
    expect(readStartupTab()).toBe("notes");
    expect(STARTUP_TAB_OPTIONS.length).toBe(6);
  });
});

describe("Editor Ctrl+Enter / Ctrl+Shift+Enter shortcut matcher", () => {
  it("matches Ctrl/Cmd+Enter as below and Ctrl/Cmd+Shift+Enter as above", () => {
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
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toBe("above");

    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: false,
        metaKey: true,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe("below");

    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: false,
        metaKey: true,
        shiftKey: true,
        altKey: false,
      }),
    ).toBe("above");
  });

  it("ignores plain Enter, Shift+Enter, Alt+Enter, and non-Enter keys", () => {
    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBeNull();
    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: false,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      }),
    ).toBeNull();
    expect(
      matchInsertLineShortcut({
        key: "Enter",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: true,
      }),
    ).toBeNull();
    expect(
      matchInsertLineShortcut({
        key: "a",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBeNull();
  });
});

describe("Onboarding & Feature Atlas state", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: createMemoryStorage(),
        dispatchEvent: () => true,
      },
      configurable: true,
    });
  });

  it("tracks onboarding completion and explored features without duplicates", () => {
    expect(hasCompletedOnboarding()).toBe(false);
    markOnboardingCompleted();
    expect(hasCompletedOnboarding()).toBe(true);

    expect(readExploredFeatureIds()).toEqual([]);
    expect(markFeatureExplored("screen-ocr")).toEqual(["screen-ocr"]);
    expect(markFeatureExplored("screen-ocr")).toEqual(["screen-ocr"]);
    expect(markFeatureExplored("version-history")).toEqual([
      "screen-ocr",
      "version-history",
    ]);
  });

  it("defines unique, well-formed catalog items across web and desktop", () => {
    const ids = new Set(FEATURE_CATALOG.map((item) => item.id));
    expect(ids.size).toBe(FEATURE_CATALOG.length);
    expect(FEATURE_CATALOG.length).toBeGreaterThanOrEqual(14);
    for (const item of FEATURE_CATALOG) {
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.tagline.length).toBeGreaterThan(10);
      expect(item.platforms.length).toBeGreaterThan(0);
    }
  });
});
