import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  applyAppearanceSettings,
  readStoredAppearance,
  resolveTheme,
  safeWriteAppearance,
  watchSystemTheme,
} from "../../web/src/lib/appearance";

type ChangeListener = (event: MediaQueryListEvent) => void;

function mockMatchMedia(initialDark: boolean) {
  let matches = initialDark;
  const listeners = new Set<ChangeListener>();

  const mql = {
    get matches() {
      return matches;
    },
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener: vi.fn((event: string, cb: ChangeListener) => {
      if (event === "change") listeners.add(cb);
    }),
    removeEventListener: vi.fn((event: string, cb: ChangeListener) => {
      if (event === "change") listeners.delete(cb);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn(() => mql),
  });

  return {
    setDark(next: boolean) {
      matches = next;
      const evt = { matches: next } as MediaQueryListEvent;
      for (const cb of listeners) cb(evt);
    },
    listenerCount: () => listeners.size,
  };
}

describe("web/src/lib/appearance (light / dark / system)", () => {
  let metaEl: HTMLMetaElement;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themePreference;

    metaEl = document.createElement("meta");
    metaEl.setAttribute("name", "theme-color");
    metaEl.setAttribute("content", THEME_COLOR_LIGHT);
    document.head.appendChild(metaEl);
  });

  afterEach(() => {
    metaEl.remove();
    vi.restoreAllMocks();
  });

  it("defaults to system theme when storage is empty or invalid", () => {
    expect(readStoredAppearance().theme).toBe("system");

    localStorage.setItem("marginalia.theme", "sepia-invalid");
    expect(readStoredAppearance().theme).toBe("system");

    safeWriteAppearance("dark", "literary");
    expect(readStoredAppearance()).toEqual({
      theme: "dark",
      typography: "literary",
    });

    safeWriteAppearance("system", "editorial");
    expect(readStoredAppearance().theme).toBe("system");
  });

  it("resolves explicit and system themes accurately", () => {
    expect(resolveTheme("light", "dark")).toBe("light");
    expect(resolveTheme("dark", "light")).toBe("dark");
    expect(resolveTheme("system", "dark")).toBe("dark");
    expect(resolveTheme("system", "light")).toBe("light");

    const mm = mockMatchMedia(true);
    expect(resolveTheme("system")).toBe("dark");
    mm.setDark(false);
    expect(resolveTheme("system")).toBe("light");
  });

  it("applies resolved theme, dark class, colorScheme, and theme-color meta tag", () => {
    mockMatchMedia(true);
    const resolved = applyAppearanceSettings("system", "editorial");

    expect(resolved).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themePreference).toBe("system");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(metaEl.getAttribute("content")).toBe(THEME_COLOR_DARK);

    const resolvedLight = applyAppearanceSettings("light", "mono");
    expect(resolvedLight).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.themePreference).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(metaEl.getAttribute("content")).toBe(THEME_COLOR_LIGHT);
  });

  it("updates live on OS preference change only when theme is set to system", () => {
    const mm = mockMatchMedia(false);
    safeWriteAppearance("system", "editorial");
    applyAppearanceSettings("system", "editorial");
    expect(document.documentElement.dataset.theme).toBe("light");

    const stop = watchSystemTheme();
    expect(mm.listenerCount()).toBe(1);

    // OS switches to dark -> app follows live
    mm.setDark(true);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    // Explicit light override ignores OS dark changes
    safeWriteAppearance("light", "editorial");
    applyAppearanceSettings("light", "editorial");
    mm.setDark(false);
    mm.setDark(true);
    expect(document.documentElement.dataset.theme).toBe("light");

    stop();
    expect(mm.listenerCount()).toBe(0);
  });
});
