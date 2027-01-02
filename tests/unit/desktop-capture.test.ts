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
  buildCaptureNoteMarkdown,
  buildDesktopCaptureTags,
  buildDesktopSourceUrl,
  normalizeSnipRect,
  slugifyAppName,
} from "@/lib/desktopCapture";
import {
  DEFAULT_DESKTOP_SHORTCUTS,
  isModifierKey,
  parseShortcutFromKeyEvent,
  splitShortcutTokens,
} from "@/lib/desktopShortcuts";
import {
  cancelScreenSnip,
  completeScreenSnip,
  getDesktopShortcuts,
  getPendingCapture,
  getPendingSnip,
  hideOverlayWindow,
  openDesktopSpotlight,
  openMainRoute,
  resetDesktopShortcuts,
  startScreenSnip,
  subscribeDesktopCapturePayload,
  subscribeDesktopNavigate,
  subscribeDesktopShortcutsUpdated,
  subscribeDesktopSnipReady,
  subscribeDesktopSpotlightOpened,
  updateDesktopShortcuts,
} from "@/lib/desktop";

describe("desktop capture helpers", () => {
  it("slugifies Windows app names into safe URL and tag slugs", () => {
    expect(slugifyAppName("VS Code")).toBe("vs-code");
    expect(slugifyAppName("Adobe Acrobat")).toBe("adobe-acrobat");
    expect(slugifyAppName("  Notepad++  ")).toBe("notepad");
    expect(slugifyAppName("   ")).toBe("desktop");
  });

  it("builds valid https desktop source URLs", () => {
    const url = buildDesktopSourceUrl("Microsoft Word");
    expect(url).toBe("https://desktop.marginalia.app/microsoft-word");
    expect(() => new URL(url)).not.toThrow();
  });

  it("builds deduplicated capture tags for highlight and OCR modes", () => {
    expect(
      buildDesktopCaptureTags({ appName: "VS Code" }, "highlight", [
        "#TypeScript",
        "desktop",
        "vs-code",
      ]),
    ).toEqual(["desktop", "vs-code", "typescript"]);

    expect(
      buildDesktopCaptureTags({ appName: "Adobe Acrobat" }, "ocr", [
        "research",
      ]),
    ).toEqual(["desktop", "ocr", "adobe-acrobat", "research"]);
  });

  it("formats capture markdown cleanly for Lexical notes", () => {
    const md = buildCaptureNoteMarkdown(
      "Important theorem from page 42",
      { appName: "SumatraPDF", windowTitle: "Algorithms.pdf" },
      "ocr",
      "Review before exam",
    );
    expect(md).toContain("Important theorem from page 42");
    expect(md).toContain("*Screen OCR from **SumatraPDF** — Algorithms.pdf*");
    expect(md).toContain("**Note:** Review before exam");
  });

  it("normalizes CSS drag coordinates to physical screenshot pixels across DPI scales", () => {
    // 150% DPI monitor: CSS viewport 1280x720 -> physical screenshot 1920x1080
    const rect = normalizeSnipRect({
      startX: 200,
      startY: 100,
      endX: 100,
      endY: 300,
      displayWidth: 1280,
      displayHeight: 720,
      imageWidth: 1920,
      imageHeight: 1080,
    });
    expect(rect).toEqual({
      x: 150,
      y: 150,
      width: 150,
      height: 300,
    });

    // Rejects tiny accidental clicks (< 4px)
    expect(
      normalizeSnipRect({
        startX: 50,
        startY: 50,
        endX: 51,
        endY: 51,
        displayWidth: 1280,
        displayHeight: 720,
        imageWidth: 1280,
        imageHeight: 720,
      }),
    ).toBeNull();
  });
});

describe("desktop capture IPC bridge", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockIsTauri.mockReset();
    mockListen.mockReset();
  });

  it("no-ops safely in a standard web browser", async () => {
    mockIsTauri.mockReturnValue(false);
    expect(await getDesktopShortcuts()).toBeNull();
    expect(await getPendingCapture()).toBeNull();
    expect(await getPendingSnip()).toBeNull();
    expect(
      await completeScreenSnip({ x: 0, y: 0, width: 10, height: 10 }),
    ).toBeNull();
    await startScreenSnip();
    await cancelScreenSnip();
    await hideOverlayWindow();
    await openMainRoute("/notes");
    await openDesktopSpotlight();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("forwards capture, snip OCR, spotlight, and navigation commands in Tauri", async () => {
    mockIsTauri.mockReturnValue(true);

    mockInvoke.mockResolvedValueOnce({
      captureSelection: "Ctrl+Shift+H",
      screenOcr: "Ctrl+Shift+O",
      spotlight: "Ctrl+Shift+M",
      microReview: "Ctrl+Shift+R",
    });
    expect(await getDesktopShortcuts()).toEqual({
      captureSelection: "Ctrl+Shift+H",
      screenOcr: "Ctrl+Shift+O",
      spotlight: "Ctrl+Shift+M",
      microReview: "Ctrl+Shift+R",
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await startScreenSnip();
    expect(mockInvoke).toHaveBeenCalledWith("start_screen_snip");

    mockInvoke.mockResolvedValueOnce({
      mode: "ocr",
      text: "Hello OCR",
      source: {
        windowTitle: "Slide 1",
        processName: "POWERPNT.EXE",
        appName: "Microsoft PowerPoint",
        executablePath: null,
      },
      capturedAt: 1234,
    });
    const ocrResult = await completeScreenSnip({
      x: 10,
      y: 20,
      width: 200,
      height: 80,
    });
    expect(ocrResult?.text).toBe("Hello OCR");
    expect(mockInvoke).toHaveBeenCalledWith("complete_screen_snip", {
      x: 10,
      y: 20,
      width: 200,
      height: 80,
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await cancelScreenSnip();
    expect(mockInvoke).toHaveBeenCalledWith("cancel_screen_snip");

    mockInvoke.mockResolvedValueOnce(undefined);
    await hideOverlayWindow();
    expect(mockInvoke).toHaveBeenCalledWith("hide_overlay_window");

    mockInvoke.mockResolvedValueOnce(undefined);
    await openMainRoute("/notes/abc");
    expect(mockInvoke).toHaveBeenCalledWith("open_main_route", {
      path: "/notes/abc",
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await openDesktopSpotlight();
    expect(mockInvoke).toHaveBeenCalledWith("open_spotlight");

    const unlistenSpy = vi.fn();
    mockListen.mockImplementation(
      async (_name: string, handler: (e: { payload: unknown }) => void) => {
        handler({ payload: "/tasks" });
        return unlistenSpy;
      },
    );
    const navCb = vi.fn();
    const unsubNav = await subscribeDesktopNavigate(navCb);
    expect(navCb).toHaveBeenCalledWith("/tasks");
    unsubNav();

    const unsubCap = await subscribeDesktopCapturePayload(() => {});
    unsubCap();
    const unsubSnip = await subscribeDesktopSnipReady(() => {});
    unsubSnip();
    const unsubSpot = await subscribeDesktopSpotlightOpened(() => {});
    unsubSpot();
    expect(unlistenSpy).toHaveBeenCalledTimes(4);

    mockInvoke.mockResolvedValueOnce({
      captureSelection: "Ctrl+Alt+H",
      screenOcr: "Ctrl+Alt+O",
      spotlight: "Alt+Space",
      microReview: "Ctrl+Alt+R",
    });
    const updated = await updateDesktopShortcuts({
      captureSelection: "Ctrl+Alt+H",
      screenOcr: "Ctrl+Alt+O",
      spotlight: "Alt+Space",
      microReview: "Ctrl+Alt+R",
    });
    expect(updated.spotlight).toBe("Alt+Space");
    expect(mockInvoke).toHaveBeenCalledWith("update_desktop_shortcuts", {
      shortcuts: {
        captureSelection: "Ctrl+Alt+H",
        screenOcr: "Ctrl+Alt+O",
        spotlight: "Alt+Space",
        microReview: "Ctrl+Alt+R",
      },
    });

    mockInvoke.mockResolvedValueOnce(DEFAULT_DESKTOP_SHORTCUTS);
    expect(await resetDesktopShortcuts()).toEqual(DEFAULT_DESKTOP_SHORTCUTS);
    expect(mockInvoke).toHaveBeenCalledWith("reset_desktop_shortcuts");

    const unsubShortcuts = await subscribeDesktopShortcutsUpdated(() => {});
    unsubShortcuts();
    expect(unlistenSpy).toHaveBeenCalledTimes(5);
  });
});

describe("desktop shortcut recorder helpers", () => {
  it("ignores bare modifier keypresses", () => {
    expect(isModifierKey("Control")).toBe(true);
    expect(
      parseShortcutFromKeyEvent({
        key: "Control",
        code: "ControlLeft",
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      }),
    ).toEqual({ status: "ignore" });
  });

  it("formats valid global shortcut combinations cleanly", () => {
    expect(
      parseShortcutFromKeyEvent({
        key: "h",
        code: "KeyH",
        ctrlKey: true,
        altKey: true,
        shiftKey: false,
        metaKey: false,
      }),
    ).toEqual({ status: "valid", shortcut: "Ctrl+Alt+H" });

    expect(
      parseShortcutFromKeyEvent({
        key: " ",
        code: "Space",
        ctrlKey: false,
        altKey: true,
        shiftKey: false,
        metaKey: false,
      }),
    ).toEqual({ status: "valid", shortcut: "Alt+Space" });

    expect(
      parseShortcutFromKeyEvent({
        key: "F8",
        code: "F8",
        ctrlKey: true,
        altKey: false,
        shiftKey: true,
        metaKey: false,
      }),
    ).toEqual({ status: "valid", shortcut: "Ctrl+Shift+F8" });
  });

  it("rejects shortcuts without Ctrl, Alt, or Win", () => {
    const res = parseShortcutFromKeyEvent({
      key: "K",
      code: "KeyK",
      ctrlKey: false,
      altKey: false,
      shiftKey: true,
      metaKey: false,
    });
    expect(res.status).toBe("invalid");
  });

  it("splits shortcut labels into individual keycap tokens", () => {
    expect(splitShortcutTokens("Ctrl+Shift+H")).toEqual(["Ctrl", "Shift", "H"]);
  });
});
