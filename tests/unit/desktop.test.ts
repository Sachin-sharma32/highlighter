import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  checkDesktopUpdate,
  closeDesktopWindow,
  DEFAULT_DESKTOP_RELEASES_URL,
  getDesktopDownloadUrl,
  getDesktopInfo,
  hideDesktopToTray,
  initDesktopRuntime,
  installDesktopUpdate,
  isAllowedExternalUrl,
  isDesktopApp,
  isDesktopWindowMaximized,
  isWindowsClient,
  minimizeDesktopWindow,
  openExternalUrl,
  requestManualDesktopUpdateCheck,
  setDesktopAlwaysOnTop,
  showDesktopWindow,
  startDesktopWindowDrag,
  subscribeDesktopCheckUpdatesRequest,
  subscribeDesktopMaximized,
  subscribeDesktopUpdateProgress,
  toggleMaximizeDesktopWindow,
} from "@/lib/desktop";
import tokens from "../../tokens/tailwind.tokens.js";

describe("desktop bridge", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockIsTauri.mockReset();
    mockListen.mockReset();
    mockIsTauri.mockReturnValue(false);
    document.body.innerHTML = "";
    delete document.documentElement.dataset.desktop;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("isAllowedExternalUrl", () => {
    it("allows http and https URLs", () => {
      expect(isAllowedExternalUrl("https://marginalia.dev")).toBe(true);
      expect(isAllowedExternalUrl("http://localhost:5173/notes")).toBe(true);
      expect(isAllowedExternalUrl("  HTTPS://example.com/path?a=1  ")).toBe(
        true,
      );
    });

    it("rejects empty, relative, or non-http(s) URLs", () => {
      expect(isAllowedExternalUrl("")).toBe(false);
      expect(isAllowedExternalUrl("   ")).toBe(false);
      expect(isAllowedExternalUrl("/notes/123")).toBe(false);
      expect(isAllowedExternalUrl("javascript:alert(1)")).toBe(false);
      expect(isAllowedExternalUrl("file:///C:/Windows/win.ini")).toBe(false);
      expect(isAllowedExternalUrl("data:text/html,hi")).toBe(false);
      expect(isAllowedExternalUrl("mailto:test@example.com")).toBe(false);
    });
  });

  describe("download URL and platform helpers", () => {
    it("resolves default or valid configured desktop download URL", () => {
      expect(getDesktopDownloadUrl()).toBe(DEFAULT_DESKTOP_RELEASES_URL);
      expect(
        getDesktopDownloadUrl(
          "  https://downloads.marginalia.dev/Marginalia-Setup.exe  ",
        ),
      ).toBe("https://downloads.marginalia.dev/Marginalia-Setup.exe");
      expect(getDesktopDownloadUrl("javascript:alert(1)")).toBe(
        DEFAULT_DESKTOP_RELEASES_URL,
      );
    });

    it("detects Windows user agents accurately", () => {
      expect(
        isWindowsClient(
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        ),
      ).toBe(true);
      expect(
        isWindowsClient("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"),
      ).toBe(false);
      expect(isWindowsClient("Mozilla/5.0 (X11; Linux x86_64)")).toBe(false);
    });

    it("keeps shared border-radius tokens subtle across containers and buttons", () => {
      const radii = Object.values(tokens.borderRadius).map((val) =>
        Number.parseInt(String(val), 10),
      );
      expect(Math.max(...radii)).toBeLessThanOrEqual(10);
      expect(tokens.borderRadius.lg).toBe("8px");
    });
  });

  describe("when running in a standard browser", () => {
    it("reports isDesktopApp() as false and avoids IPC calls", async () => {
      expect(isDesktopApp()).toBe(false);
      expect(await getDesktopInfo()).toBeNull();
      expect(await setDesktopAlwaysOnTop(true)).toBe(false);
      await showDesktopWindow();
      await hideDesktopToTray();
      await minimizeDesktopWindow();
      expect(await toggleMaximizeDesktopWindow()).toBe(false);
      expect(await isDesktopWindowMaximized()).toBe(false);
      await closeDesktopWindow();
      await startDesktopWindowDrag();
      const unsub = await subscribeDesktopMaximized(() => {});
      unsub();
      expect(await checkDesktopUpdate()).toBeNull();
      await installDesktopUpdate();
      const unsubProgress = await subscribeDesktopUpdateProgress(() => {});
      unsubProgress();
      const unsubCheck = await subscribeDesktopCheckUpdatesRequest(() => {});
      unsubCheck();
      requestManualDesktopUpdateCheck();
      expect(mockInvoke).not.toHaveBeenCalled();
      expect(mockListen).not.toHaveBeenCalled();
    });

    it("opens external links via window.open and blocks invalid schemes", async () => {
      const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

      expect(await openExternalUrl("https://example.com/docs")).toBe(true);
      expect(openSpy).toHaveBeenCalledWith(
        "https://example.com/docs",
        "_blank",
        "noopener,noreferrer",
      );

      openSpy.mockClear();
      expect(await openExternalUrl("javascript:alert(1)")).toBe(false);
      expect(openSpy).not.toHaveBeenCalled();
    });

    it("does not enable desktop dataset in initDesktopRuntime()", () => {
      const cleanup = initDesktopRuntime();
      expect(document.documentElement.dataset.desktop).toBeUndefined();
      cleanup();
    });
  });

  describe("when running inside Tauri v2 desktop", () => {
    beforeEach(() => {
      mockIsTauri.mockReturnValue(true);
    });

    it("fetches desktop info and falls back to null on error", async () => {
      const payload = {
        platform: "windows",
        arch: "x86_64",
        version: "0.1.0",
        isDev: true,
        alwaysOnTop: false,
      };
      mockInvoke.mockResolvedValueOnce(payload);

      expect(isDesktopApp()).toBe(true);
      expect(await getDesktopInfo()).toEqual(payload);
      expect(mockInvoke).toHaveBeenCalledWith("desktop_info");

      mockInvoke.mockRejectedValueOnce(new Error("ipc unavailable"));
      expect(await getDesktopInfo()).toBeNull();
    });

    it("forwards window and tray commands via invoke", async () => {
      mockInvoke.mockResolvedValueOnce(true);
      expect(await setDesktopAlwaysOnTop(true)).toBe(true);
      expect(mockInvoke).toHaveBeenCalledWith("set_always_on_top", {
        enabled: true,
      });

      mockInvoke.mockResolvedValueOnce(undefined);
      await showDesktopWindow();
      expect(mockInvoke).toHaveBeenCalledWith("show_main_window");

      mockInvoke.mockResolvedValueOnce(undefined);
      await hideDesktopToTray();
      expect(mockInvoke).toHaveBeenCalledWith("hide_to_tray");

      mockInvoke.mockResolvedValueOnce(undefined);
      await minimizeDesktopWindow();
      expect(mockInvoke).toHaveBeenCalledWith("minimize_window");

      mockInvoke.mockResolvedValueOnce(true);
      expect(await toggleMaximizeDesktopWindow()).toBe(true);
      expect(mockInvoke).toHaveBeenCalledWith("toggle_maximize_window");

      mockInvoke.mockResolvedValueOnce(true);
      expect(await isDesktopWindowMaximized()).toBe(true);
      expect(mockInvoke).toHaveBeenCalledWith("is_window_maximized");

      mockInvoke.mockResolvedValueOnce(undefined);
      await closeDesktopWindow();
      expect(mockInvoke).toHaveBeenCalledWith("close_window");

      mockInvoke.mockResolvedValueOnce(undefined);
      await startDesktopWindowDrag();
      expect(mockInvoke).toHaveBeenCalledWith("start_window_drag");

      const unlistenSpy = vi.fn();
      mockListen.mockImplementationOnce(
        async (
          _eventName: string,
          handler: (e: { payload: boolean }) => void,
        ) => {
          handler({ payload: true });
          return unlistenSpy;
        },
      );
      const onChange = vi.fn();
      const unsub = await subscribeDesktopMaximized(onChange);
      expect(onChange).toHaveBeenCalledWith(true);
      unsub();
      expect(unlistenSpy).toHaveBeenCalledTimes(1);
    });

    it("supports updater check, install, progress, and manual check events", async () => {
      const updatePayload = {
        currentVersion: "0.1.0",
        version: "0.2.0",
        notes: "Added auto-updater",
        publishedAt: "2027-01-02T00:00:00Z",
      };
      mockInvoke.mockResolvedValueOnce(updatePayload);
      expect(await checkDesktopUpdate()).toEqual(updatePayload);
      expect(mockInvoke).toHaveBeenCalledWith("check_desktop_update");

      mockInvoke.mockResolvedValueOnce(undefined);
      await installDesktopUpdate();
      expect(mockInvoke).toHaveBeenCalledWith("install_desktop_update");

      const unlistenProgress = vi.fn();
      mockListen.mockImplementationOnce(
        async (
          _eventName: string,
          handler: (e: {
            payload: { downloaded: number; total: number | null };
          }) => void,
        ) => {
          handler({ payload: { downloaded: 500, total: 1000 } });
          return unlistenProgress;
        },
      );
      const onProgress = vi.fn();
      const unsubProgress = await subscribeDesktopUpdateProgress(onProgress);
      expect(onProgress).toHaveBeenCalledWith({ downloaded: 500, total: 1000 });
      unsubProgress();
      expect(unlistenProgress).toHaveBeenCalledTimes(1);

      const unlistenCheck = vi.fn();
      mockListen.mockImplementationOnce(
        async (_eventName: string, handler: () => void) => {
          handler();
          return unlistenCheck;
        },
      );
      const onCheck = vi.fn();
      const unsubCheck = await subscribeDesktopCheckUpdatesRequest(onCheck);
      expect(onCheck).toHaveBeenCalledTimes(1);

      requestManualDesktopUpdateCheck();
      expect(onCheck).toHaveBeenCalledTimes(2);

      unsubCheck();
      expect(unlistenCheck).toHaveBeenCalledTimes(1);
      requestManualDesktopUpdateCheck();
      expect(onCheck).toHaveBeenCalledTimes(2);
    });

    it("routes openExternalUrl through Rust opener command", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);
      const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

      expect(await openExternalUrl("  https://marginalia.dev/help  ")).toBe(
        true,
      );
      expect(mockInvoke).toHaveBeenCalledWith("open_external_url", {
        url: "https://marginalia.dev/help",
      });
      expect(openSpy).not.toHaveBeenCalled();
    });

    it("sets data-desktop and intercepts external anchor clicks until cleaned up", () => {
      mockInvoke.mockResolvedValue(undefined);
      const cleanup = initDesktopRuntime();
      expect(document.documentElement.dataset.desktop).toBe("true");

      const externalLink = document.createElement("a");
      externalLink.href = "https://example.com/article";
      externalLink.textContent = "Read more";
      document.body.appendChild(externalLink);

      const externalClick = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      externalLink.dispatchEvent(externalClick);
      expect(externalClick.defaultPrevented).toBe(true);
      expect(mockInvoke).toHaveBeenCalledWith("open_external_url", {
        url: "https://example.com/article",
      });

      mockInvoke.mockClear();

      const internalLink = document.createElement("a");
      internalLink.setAttribute("href", "/notes");
      internalLink.textContent = "Notes";
      document.body.appendChild(internalLink);

      const internalClick = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      internalLink.dispatchEvent(internalClick);
      expect(internalClick.defaultPrevented).toBe(false);
      expect(mockInvoke).not.toHaveBeenCalled();

      cleanup();
      expect(document.documentElement.dataset.desktop).toBeUndefined();

      const afterCleanupClick = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      externalLink.dispatchEvent(afterCleanupClick);
      expect(afterCleanupClick.defaultPrevented).toBe(false);
      expect(mockInvoke).not.toHaveBeenCalled();
    });
  });
});
