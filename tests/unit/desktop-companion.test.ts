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
  DEFAULT_DESKTOP_PREFS,
  DESKTOP_PREFS_EVENT,
  findNewlyDueTodos,
  formatTrayPomodoroTooltip,
  readDesktopPrefs,
  shouldAutoPausePomodoro,
  writeDesktopPrefs,
} from "@/lib/desktopCompanion";
import {
  computeUpdatePercent,
  recordStartupAutoUpdateAttempt,
  shouldAutoInstallOnStartup,
} from "@/lib/desktopUpdaterStore";
import {
  getDesktopAutostartEnabled,
  getSystemIdleSeconds,
  hideDesktopBunnyOverlay,
  isDesktopMainWindowFocused,
  sendDesktopNotification,
  setDesktopAutostartEnabled,
  setDesktopFocusHudAutoShow,
  setDesktopFocusHudCompact,
  setDesktopFocusHudMode,
  setDesktopTrayTooltip,
  showDesktopBunnyOverlay,
  subscribeDesktopBunnySummon,
  subscribeDesktopHudResetMode,
  toggleDesktopFocusHud,
} from "@/lib/desktop";

describe("desktop companion helpers", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("reads defaults, clamps idle threshold, persists prefs, and broadcasts change events", () => {
    expect(readDesktopPrefs()).toEqual(DEFAULT_DESKTOP_PREFS);

    const listener = vi.fn();
    window.addEventListener(DESKTOP_PREFS_EVENT, listener);

    const updated = writeDesktopPrefs({
      nativeToastsEnabled: false,
      idleThresholdMinutes: 999,
    });
    expect(updated).toEqual({
      nativeToastsEnabled: false,
      desktopBunnyEnabled: true,
      autoShowFocusHud: true,
      autoPauseOnIdle: true,
      idleThresholdMinutes: 60,
      microReviewOnBreak: true,
      microReviewCadenceMinutes: 0,
      microReviewSessionSize: 5,
    });
    expect(readDesktopPrefs()).toEqual(updated);
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener(DESKTOP_PREFS_EVENT, listener);
  });

  it("formats live Windows system tray tooltip for Pomodoro states", () => {
    expect(
      formatTrayPomodoroTooltip({
        status: "idle",
        phase: "work",
        remainingMs: 25 * 60_000,
      }),
    ).toBe("Marginalia");

    expect(
      formatTrayPomodoroTooltip({
        status: "running",
        phase: "work",
        remainingMs: 12 * 60_000 + 5_000,
      }),
    ).toBe("Marginalia · 12:05 Focus");

    expect(
      formatTrayPomodoroTooltip({
        status: "running",
        phase: "rest",
        remainingMs: 90_000,
      }),
    ).toBe("Marginalia · 01:30 Rest");

    expect(
      formatTrayPomodoroTooltip({
        status: "paused",
        phase: "work",
        remainingMs: 600_000,
      }),
    ).toBe("Marginalia · 10:00 Paused");
  });

  it("decides when to auto-pause active Pomodoro work sessions on OS idle", () => {
    expect(
      shouldAutoPausePomodoro({
        autoPauseOnIdle: true,
        idleSeconds: 300,
        thresholdMinutes: 5,
        status: "running",
        phase: "work",
      }),
    ).toBe(true);

    // Below threshold
    expect(
      shouldAutoPausePomodoro({
        autoPauseOnIdle: true,
        idleSeconds: 299,
        thresholdMinutes: 5,
        status: "running",
        phase: "work",
      }),
    ).toBe(false);

    // Never auto-pause rest or disabled setting
    expect(
      shouldAutoPausePomodoro({
        autoPauseOnIdle: true,
        idleSeconds: 600,
        thresholdMinutes: 5,
        status: "running",
        phase: "rest",
      }),
    ).toBe(false);

    expect(
      shouldAutoPausePomodoro({
        autoPauseOnIdle: false,
        idleSeconds: 600,
        thresholdMinutes: 5,
        status: "running",
        phase: "work",
      }),
    ).toBe(false);
  });

  it("detects newly due tasks without re-notifying stale or already-notified items", () => {
    const now = 1_700_000_000_000;
    const notified = new Set<string>([`t2:${now - 30_000}`]);
    const due = findNewlyDueTodos(
      [
        { _id: "t1", text: "Due just now", done: false, dueAt: now - 5_000 },
        {
          _id: "t2",
          text: "Already notified",
          done: false,
          dueAt: now - 30_000,
        },
        { _id: "t3", text: "Done task", done: true, dueAt: now - 5_000 },
        { _id: "t4", text: "Future task", done: false, dueAt: now + 60_000 },
        {
          _id: "t5",
          text: "Very old overdue",
          done: false,
          dueAt: now - 60 * 60_000,
        },
      ],
      now,
      notified,
    );

    expect(due).toHaveLength(1);
    expect(due[0]?.todo._id).toBe("t1");
    expect(due[0]?.key).toBe(`t1:${now - 5_000}`);
  });

  it("auto-installs updates on production startup with cooldown protection, never during mid-session or dev", () => {
    const t0 = 1_700_000_000_000;
    expect(
      shouldAutoInstallOnStartup({
        isStartupCheck: true,
        isDev: false,
        version: "0.2.0",
        nowMs: t0,
      }),
    ).toBe(true);

    // Mid-session background check shows TopNav "Update" button instead of interrupting
    expect(
      shouldAutoInstallOnStartup({
        isStartupCheck: false,
        isDev: false,
        version: "0.2.0",
        nowMs: t0,
      }),
    ).toBe(false);

    // Dev builds never auto-restart on startup
    expect(
      shouldAutoInstallOnStartup({
        isStartupCheck: true,
        isDev: true,
        version: "0.2.0",
        nowMs: t0,
      }),
    ).toBe(false);

    // Recording an attempt prevents retry loops for the same version during cooldown
    recordStartupAutoUpdateAttempt("0.2.0", t0);
    expect(
      shouldAutoInstallOnStartup({
        isStartupCheck: true,
        isDev: false,
        version: "0.2.0",
        nowMs: t0 + 60_000,
      }),
    ).toBe(false);

    // A newer version or post-cooldown check is allowed again
    expect(
      shouldAutoInstallOnStartup({
        isStartupCheck: true,
        isDev: false,
        version: "0.2.1",
        nowMs: t0 + 60_000,
      }),
    ).toBe(true);
    expect(
      shouldAutoInstallOnStartup({
        isStartupCheck: true,
        isDev: false,
        version: "0.2.0",
        nowMs: t0 + 11 * 60_000,
      }),
    ).toBe(true);

    expect(computeUpdatePercent(null)).toBeNull();
    expect(computeUpdatePercent({ downloaded: 450, total: 1000 })).toBe(45);
    expect(computeUpdatePercent({ downloaded: 1500, total: 1000 })).toBe(100);
  });
});

describe("desktop companion IPC bridge", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockIsTauri.mockReset();
    mockListen.mockReset();
  });

  it("safely no-ops in a standard web browser", async () => {
    mockIsTauri.mockReturnValue(false);
    expect(await toggleDesktopFocusHud()).toBe(false);
    await setDesktopFocusHudMode("pill");
    await setDesktopFocusHudCompact(true);
    expect(await setDesktopFocusHudAutoShow(false)).toBe(false);
    await showDesktopBunnyOverlay("manual");
    await hideDesktopBunnyOverlay();
    await sendDesktopNotification("Title", "Body");
    await setDesktopTrayTooltip("Marginalia");
    expect(await getSystemIdleSeconds()).toBe(0);
    expect(await getDesktopAutostartEnabled()).toBe(false);
    expect(await setDesktopAutostartEnabled(true)).toBe(false);
    expect(await isDesktopMainWindowFocused()).toBe(true);
    const unsub = await subscribeDesktopBunnySummon(() => {});
    unsub();
    const unsubReset = await subscribeDesktopHudResetMode(() => {});
    unsubReset();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("forwards HUD, Bunny, Toast, Tray, Idle, and Autostart calls in Tauri", async () => {
    mockIsTauri.mockReturnValue(true);

    mockInvoke.mockResolvedValueOnce(true);
    expect(await toggleDesktopFocusHud()).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("toggle_focus_hud");

    mockInvoke.mockResolvedValueOnce(undefined);
    await setDesktopFocusHudMode("controls");
    expect(mockInvoke).toHaveBeenCalledWith("set_focus_hud_mode", {
      mode: "controls",
    });

    mockInvoke.mockResolvedValueOnce(true);
    expect(await setDesktopFocusHudAutoShow(true)).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("set_focus_hud_auto_show", {
      enabled: true,
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await setDesktopFocusHudCompact(true);
    expect(mockInvoke).toHaveBeenCalledWith("set_focus_hud_compact", {
      compact: true,
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await showDesktopBunnyOverlay("break");
    expect(mockInvoke).toHaveBeenCalledWith("show_bunny_overlay", {
      reason: "break",
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await hideDesktopBunnyOverlay();
    expect(mockInvoke).toHaveBeenCalledWith("hide_bunny_overlay", {
      broadcastToMain: false,
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await hideDesktopBunnyOverlay(true);
    expect(mockInvoke).toHaveBeenCalledWith("hide_bunny_overlay", {
      broadcastToMain: true,
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await sendDesktopNotification("Focus done", "Take a break");
    expect(mockInvoke).toHaveBeenCalledWith("send_desktop_notification", {
      title: "Focus done",
      body: "Take a break",
    });

    mockInvoke.mockResolvedValueOnce(undefined);
    await setDesktopTrayTooltip("Marginalia · 10:00 Focus");
    expect(mockInvoke).toHaveBeenCalledWith("set_tray_tooltip", {
      tooltip: "Marginalia · 10:00 Focus",
    });

    mockInvoke.mockResolvedValueOnce(142);
    expect(await getSystemIdleSeconds()).toBe(142);
    expect(mockInvoke).toHaveBeenCalledWith("get_system_idle_seconds");

    mockInvoke.mockResolvedValueOnce(true);
    expect(await setDesktopAutostartEnabled(true)).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("set_autostart_enabled", {
      enabled: true,
    });

    mockInvoke.mockResolvedValueOnce(true);
    expect(await getDesktopAutostartEnabled()).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("get_autostart_enabled");

    mockInvoke.mockResolvedValueOnce(false);
    expect(await isDesktopMainWindowFocused()).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith("is_main_window_focused");

    const unlistenSpy = vi.fn();
    mockListen.mockImplementationOnce(
      async (_name: string, handler: (e: { payload: string }) => void) => {
        handler({ payload: "break" });
        return unlistenSpy;
      },
    );
    const cb = vi.fn();
    const unsub = await subscribeDesktopBunnySummon(cb);
    expect(cb).toHaveBeenCalledWith("break");
    unsub();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);

    mockListen.mockImplementationOnce(
      async (_name: string, handler: (e: { payload: string }) => void) => {
        handler({ payload: "pill" });
        return unlistenSpy;
      },
    );
    const resetCb = vi.fn();
    const unsubReset = await subscribeDesktopHudResetMode(resetCb);
    expect(resetCb).toHaveBeenCalledWith("pill");
    unsubReset();
    expect(unlistenSpy).toHaveBeenCalledTimes(2);
  });
});
