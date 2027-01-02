import { describe, expect, it } from "vitest";
import {
  buildPeekPayload,
  canAutoPeekNow,
  clampCustomIntervalMinutes,
  clearBunnyNextPeekAt,
  computeNextIntervalMs,
  endOfLocalDayMs,
  formatNextPeekCountdown,
  getOrInitBunnyNextPeekAt,
  hasOpenBlockingModal,
  isLateNightHour,
  isSnoozed,
  isUserActivelyTyping,
  pickNextReminder,
  readBunnyNextPeekAt,
  shouldDismissForServerAck,
  writeBunnyNextPeekAt,
  type BunnyReminderItem,
} from "../../web/src/lib/bunny";

function makeReminder(
  overrides: Partial<BunnyReminderItem> & { _id: string; text: string },
): BunnyReminderItem {
  return {
    enabled: true,
    order: 0,
    createdAt: 1_000,
    ...overrides,
  };
}

describe("web/src/lib/bunny", () => {
  describe("pickNextReminder", () => {
    it("returns null when there are no enabled reminders", () => {
      const reminders = [
        makeReminder({ _id: "1", text: "Paused", enabled: false }),
      ];
      expect(pickNextReminder([])).toBeNull();
      expect(pickNextReminder(reminders)).toBeNull();
    });

    it("returns the single enabled reminder even if it matches lastShownId", () => {
      const only = makeReminder({ _id: "1", text: "Drink water" });
      expect(pickNextReminder([only], "1")).toEqual(only);
    });

    it("rotates fairly by least-recently-shown and avoids immediate repeats", () => {
      const r1 = makeReminder({
        _id: "r1",
        text: "Drink water",
        order: -2,
        lastShownAt: 5_000,
      });
      const r2 = makeReminder({
        _id: "r2",
        text: "Check posture",
        order: -1,
        lastShownAt: 2_000,
      });
      const r3 = makeReminder({
        _id: "r3",
        text: "Rest eyes",
        order: 0,
      });

      // r3 has never been shown -> picked first
      expect(pickNextReminder([r1, r2, r3])?._id).toBe("r3");
      // Avoiding r3 -> r2 has older lastShownAt than r1
      expect(pickNextReminder([r1, r2, r3], "r3")?._id).toBe("r2");
    });
  });

  describe("buildPeekPayload", () => {
    const daytime = new Date(2027, 0, 2, 14, 0, 0).getTime();
    const lateNight = new Date(2027, 0, 2, 1, 30, 0).getTime();

    it("returns a helpful empty starter payload on manual summon with 0 active reminders", () => {
      const payload = buildPeekPayload({
        reminders: [],
        reason: "manual",
        now: daytime,
      });
      expect(payload?.kind).toBe("empty");
      expect(payload?.mood).toBe("easter-book");
    });

    it("uses sleepy mood after midnight (00:00-03:59)", () => {
      const r = makeReminder({ _id: "r1", text: "Go to bed soon" });
      const payload = buildPeekPayload({
        reminders: [r],
        reason: "manual",
        now: lateNight,
      });
      expect(payload?.kind).toBe("reminder");
      expect(payload?.mood).toBe("sleepy");
      expect(payload?.subtitle).toContain("Late-night");
    });

    it("triggers rare book and carrot Easter eggs on ~5% of scheduled peeks", () => {
      const r = makeReminder({ _id: "r1", text: "Drink water" });
      const book = buildPeekPayload({
        reminders: [r],
        reason: "scheduled",
        now: daytime,
        randomValue: 0.01,
      });
      expect(book?.kind).toBe("easter-book");
      expect(book?.mood).toBe("easter-book");

      const carrot = buildPeekPayload({
        reminders: [r],
        reason: "scheduled",
        now: daytime,
        randomValue: 0.04,
      });
      expect(carrot?.kind).toBe("easter-carrot");
      expect(carrot?.mood).toBe("easter-carrot");
    });

    it("delivers Pomodoro break nudges with or without user reminders", () => {
      const withReminder = buildPeekPayload({
        reminders: [makeReminder({ _id: "r1", text: "Stretch legs" })],
        reason: "break",
        now: daytime,
        randomValue: 0.5,
      });
      expect(withReminder?.kind).toBe("reminder");
      expect(withReminder?.mood).toBe("break");
      expect(withReminder?.text).toBe("Stretch legs");

      const fallback = buildPeekPayload({
        reminders: [],
        reason: "break",
        now: daytime,
        randomValue: 0.5,
      });
      expect(fallback?.kind).toBe("break");
      expect(fallback?.mood).toBe("break");
      expect(fallback?.text.length).toBeGreaterThan(5);
    });

    it("returns null on scheduled peek when no reminders are active", () => {
      expect(
        buildPeekPayload({
          reminders: [],
          reason: "scheduled",
          now: daytime,
          randomValue: 0.5,
        }),
      ).toBeNull();
    });
  });

  describe("canAutoPeekNow guardrails", () => {
    const now = 1_000_000;
    const base = {
      cadence: "gentle" as const,
      snoozedUntil: null,
      now,
      pomodoroStatus: "idle" as const,
      pomodoroPhase: "work" as const,
      isTyping: false,
      hasOpenModal: false,
      activeReminderCount: 2,
      reason: "scheduled" as const,
    };

    it("allows gentle scheduled peeks when idle and unsnoozed", () => {
      expect(canAutoPeekNow(base)).toBe(true);
    });

    it("blocks when cadence is off or snoozed", () => {
      expect(canAutoPeekNow({ ...base, cadence: "off" })).toBe(false);
      expect(canAutoPeekNow({ ...base, snoozedUntil: now + 60_000 })).toBe(
        false,
      );
      expect(canAutoPeekNow({ ...base, snoozedUntil: now - 1 })).toBe(true);
    });

    it("never interrupts an active Pomodoro focus (work) session", () => {
      expect(
        canAutoPeekNow({
          ...base,
          pomodoroStatus: "running",
          pomodoroPhase: "work",
        }),
      ).toBe(false);
    });

    it("allows Pomodoro break peeks even in break-only mode with 0 reminders", () => {
      expect(
        canAutoPeekNow({
          ...base,
          cadence: "break-only",
          pomodoroStatus: "running",
          pomodoroPhase: "rest",
          activeReminderCount: 0,
          reason: "break",
        }),
      ).toBe(true);
      expect(
        canAutoPeekNow({
          ...base,
          cadence: "break-only",
          reason: "scheduled",
        }),
      ).toBe(false);
    });

    it("blocks when user is actively typing or a modal is open", () => {
      expect(canAutoPeekNow({ ...base, isTyping: true })).toBe(false);
      expect(canAutoPeekNow({ ...base, hasOpenModal: true })).toBe(false);
    });
  });

  describe("time, cadence, typing, and modal helpers", () => {
    it("computes cadence intervals including custom minutes", () => {
      expect(computeNextIntervalMs("off")).toBeNull();
      expect(computeNextIntervalMs("break-only")).toBeNull();
      expect(computeNextIntervalMs("gentle", 0)).toBe(40 * 60_000);
      expect(computeNextIntervalMs("gentle", 1)).toBe(50 * 60_000);
      expect(computeNextIntervalMs("playful", 0)).toBe(17 * 60_000);
      expect(computeNextIntervalMs("playful", 1)).toBe(23 * 60_000);
      expect(computeNextIntervalMs("custom", 0.5, 12)).toBe(12 * 60_000);
      expect(computeNextIntervalMs("custom", 0.5, 0)).toBe(1 * 60_000);
      expect(computeNextIntervalMs("custom", 0.5, 999)).toBe(240 * 60_000);
      expect(clampCustomIntervalMinutes(15.6)).toBe(16);
      expect(clampCustomIntervalMinutes(Number.NaN)).toBe(20);
    });

    it("allows scheduled auto-peeks for custom cadence", () => {
      expect(
        canAutoPeekNow({
          cadence: "custom",
          snoozedUntil: null,
          now: 1_000_000,
          pomodoroStatus: "idle",
          pomodoroPhase: "work",
          isTyping: false,
          hasOpenModal: false,
          activeReminderCount: 1,
          reason: "scheduled",
        }),
      ).toBe(true);
    });

    it("persists next-peek timestamps across re-renders and resets only when cadence/minutes change", () => {
      clearBunnyNextPeekAt();
      const t0 = 1_700_000_000_000;
      const first = getOrInitBunnyNextPeekAt("custom", 15, t0);
      expect(first).toBe(t0 + 15 * 60_000);

      // Re-reading 2 minutes later keeps the exact same target instead of restarting.
      const again = getOrInitBunnyNextPeekAt("custom", 15, t0 + 2 * 60_000);
      expect(again).toBe(first);
      expect(readBunnyNextPeekAt("custom", 15, t0 + 2 * 60_000)).toBe(first);

      // Changing custom interval recomputes a fresh target immediately.
      const changed = getOrInitBunnyNextPeekAt("custom", 5, t0 + 2 * 60_000);
      expect(changed).toBe(t0 + 7 * 60_000);

      // Explicitly advancing schedule persists the new timestamp.
      writeBunnyNextPeekAt("playful", null, t0 + 20 * 60_000);
      expect(readBunnyNextPeekAt("playful", null, t0)).toBe(t0 + 20 * 60_000);

      expect(formatNextPeekCountdown(t0 + 10_000, t0)).toBe("Peeking soon");
      expect(formatNextPeekCountdown(t0 + 14 * 60_000, t0)).toBe(
        "Next peek in ~14m",
      );
      expect(formatNextPeekCountdown(t0 + 90 * 60_000, t0)).toBe(
        "Next peek in ~1h 30m",
      );
      clearBunnyNextPeekAt();
    });

    it("detects late-night hours and snooze boundaries accurately", () => {
      expect(isLateNightHour(new Date(2027, 0, 2, 0, 5))).toBe(true);
      expect(isLateNightHour(new Date(2027, 0, 2, 3, 59))).toBe(true);
      expect(isLateNightHour(new Date(2027, 0, 2, 4, 0))).toBe(false);
      expect(isLateNightHour(new Date(2027, 0, 2, 22, 0))).toBe(false);

      const morning = new Date(2027, 0, 2, 9, 0, 0).getTime();
      const eod = endOfLocalDayMs(morning);
      expect(isSnoozed(eod, morning)).toBe(true);
      expect(isSnoozed(eod, eod + 1)).toBe(false);
    });

    it("detects active typing and open modal dialogs", () => {
      const input = document.createElement("input");
      const now = 50_000;

      expect(isUserActivelyTyping(document.body, now - 3_000, now)).toBe(true);
      expect(isUserActivelyTyping(document.body, now - 10_000, now)).toBe(
        false,
      );
      expect(isUserActivelyTyping(input, now - 12_000, now)).toBe(true);
      expect(isUserActivelyTyping(input, now - 20_000, now)).toBe(false);

      document.body.innerHTML = "";
      expect(hasOpenBlockingModal(document)).toBe(false);
      const dlg = document.createElement("div");
      dlg.setAttribute("role", "dialog");
      dlg.setAttribute("data-state", "open");
      document.body.appendChild(dlg);
      expect(hasOpenBlockingModal(document)).toBe(true);
      document.body.innerHTML = "";
    });

    it("detects cross-window server acknowledgments cleanly without clock skew", () => {
      expect(shouldDismissForServerAck(0, null)).toBe(false);
      expect(shouldDismissForServerAck(0, 0)).toBe(false);
      expect(shouldDismissForServerAck(1_700_000_000, 1_700_000_000)).toBe(
        false,
      );
      expect(shouldDismissForServerAck(1_700_000_000, 1_700_000_001)).toBe(
        true,
      );
      expect(shouldDismissForServerAck(0, 1_700_000_001)).toBe(true);
    });
  });
});
