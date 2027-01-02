export type BunnyCadence =
  | "off"
  | "break-only"
  | "gentle"
  | "playful"
  | "custom";

export const MIN_CUSTOM_INTERVAL_MINUTES = 1;
export const MAX_CUSTOM_INTERVAL_MINUTES = 240;
export const DEFAULT_CUSTOM_INTERVAL_MINUTES = 20;
export const BUNNY_QUICK_MINUTE_PRESETS = [5, 10, 15, 20, 30, 45, 60] as const;

export const BUNNY_SCHEDULE_STORAGE_KEY = "marginalia:bunny:next-peek";
export const BUNNY_SCHEDULE_EVENT = "marginalia:bunny-schedule-change";

export type BunnyMood =
  | "normal"
  | "sleepy"
  | "break"
  | "easter-book"
  | "easter-carrot"
  | "happy";

export interface BunnyReminderItem {
  _id: string;
  text: string;
  enabled: boolean;
  order: number;
  createdAt: number;
  lastShownAt?: number;
}

export interface BunnyPeekPayload {
  kind: "reminder" | "break" | "easter-book" | "easter-carrot" | "empty";
  reminderId?: string;
  text: string;
  subtitle: string;
  mood: BunnyMood;
}

export const BUNNY_CADENCE_OPTIONS: ReadonlyArray<{
  value: BunnyCadence;
  label: string;
  description: string;
}> = [
  {
    value: "off",
    label: "Off",
    description: "Stays tucked away unless you summon it.",
  },
  {
    value: "break-only",
    label: "Break only",
    description: "Only peeks during Pomodoro rest breaks.",
  },
  {
    value: "gentle",
    label: "Gentle",
    description: "Every ~45 min and during Pomodoro breaks.",
  },
  {
    value: "playful",
    label: "Playful",
    description: "Every ~20 min and during Pomodoro breaks.",
  },
  {
    value: "custom",
    label: "Custom",
    description: "Pick your exact interval in minutes.",
  },
];

export const BUNNY_STARTER_SUGGESTIONS: readonly string[] = [
  "Drink a glass of water",
  "Drop your shoulders and unclench your jaw",
  "Look 20 feet away for 20 seconds",
  "Keep it simple — ship the smallest working version first",
  "Stand up and stretch for a minute",
];

const BUNNY_BREAK_QUIPS: readonly string[] = [
  "Break time — hydrate and roll your shoulders.",
  "Rest your eyes away from the screen for a minute.",
  "Stand up, stretch, and take a slow breath.",
];

const EASTER_BOOK_QUIPS: readonly string[] = [
  "Just checking the margins.",
  "Keeping your place in the book.",
];

const EASTER_CARROT_QUIPS: readonly string[] = [
  "Quick snack break in the margin.",
  "Passing through — carry on!",
];

export function isLateNightHour(date: Date = new Date()): boolean {
  const hour = date.getHours();
  return hour >= 0 && hour < 4;
}

export function isSnoozed(
  snoozedUntil: number | null | undefined,
  now: number = Date.now(),
): boolean {
  return typeof snoozedUntil === "number" && snoozedUntil > now;
}

export function endOfLocalDayMs(now: number = Date.now()): number {
  const d = new Date(now);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

export function clampCustomIntervalMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEFAULT_CUSTOM_INTERVAL_MINUTES;
  return Math.max(
    MIN_CUSTOM_INTERVAL_MINUTES,
    Math.min(MAX_CUSTOM_INTERVAL_MINUTES, Math.round(minutes)),
  );
}

export function computeNextIntervalMs(
  cadence: BunnyCadence,
  randomValue: number = Math.random(),
  customIntervalMinutes?: number | null,
): number | null {
  const clamped = Math.max(0, Math.min(1, randomValue));
  if (cadence === "gentle") {
    // 40 to 50 minutes (centered at 45 min)
    return Math.round((40 + clamped * 10) * 60_000);
  }
  if (cadence === "playful") {
    // 17 to 23 minutes (centered at 20 min)
    return Math.round((17 + clamped * 6) * 60_000);
  }
  if (cadence === "custom") {
    const mins = clampCustomIntervalMinutes(
      customIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES,
    );
    return mins * 60_000;
  }
  return null;
}

export function bunnyScheduleKey(
  cadence: BunnyCadence,
  customIntervalMinutes?: number | null,
): string {
  if (cadence === "custom") {
    return `custom:${clampCustomIntervalMinutes(customIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES)}`;
  }
  return cadence;
}

function maxExpectedIntervalMs(
  cadence: BunnyCadence,
  customIntervalMinutes?: number | null,
): number {
  if (cadence === "gentle") return 50 * 60_000;
  if (cadence === "playful") return 23 * 60_000;
  if (cadence === "custom") {
    return (
      clampCustomIntervalMinutes(
        customIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES,
      ) * 60_000
    );
  }
  return 0;
}

export function readBunnyNextPeekAt(
  cadence: BunnyCadence,
  customIntervalMinutes?: number | null,
  now: number = Date.now(),
): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BUNNY_SCHEDULE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { key?: string; nextPeekAt?: number };
    const expectedKey = bunnyScheduleKey(cadence, customIntervalMinutes);
    if (
      parsed.key !== expectedKey ||
      typeof parsed.nextPeekAt !== "number" ||
      !Number.isFinite(parsed.nextPeekAt)
    ) {
      return null;
    }
    // Guard against stale clock jumps far into the future.
    const maxMs = maxExpectedIntervalMs(cadence, customIntervalMinutes);
    if (maxMs > 0 && parsed.nextPeekAt - now > maxMs + 60_000) {
      return null;
    }
    return parsed.nextPeekAt;
  } catch {
    return null;
  }
}

export function writeBunnyNextPeekAt(
  cadence: BunnyCadence,
  customIntervalMinutes: number | null | undefined,
  nextPeekAt: number,
) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      BUNNY_SCHEDULE_STORAGE_KEY,
      JSON.stringify({
        key: bunnyScheduleKey(cadence, customIntervalMinutes),
        nextPeekAt,
      }),
    );
    window.dispatchEvent(new Event(BUNNY_SCHEDULE_EVENT));
  } catch {
    // Ignore storage quota / private mode errors.
  }
}

export function clearBunnyNextPeekAt() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(BUNNY_SCHEDULE_STORAGE_KEY);
    window.dispatchEvent(new Event(BUNNY_SCHEDULE_EVENT));
  } catch {
    // Ignore storage errors.
  }
}

export function resetBunnyNextPeekFromNow(
  cadence: BunnyCadence,
  customIntervalMinutes?: number | null,
): number | null {
  const intervalMs = computeNextIntervalMs(
    cadence,
    undefined,
    customIntervalMinutes,
  );
  if (intervalMs === null) {
    clearBunnyNextPeekAt();
    return null;
  }
  const target = Date.now() + intervalMs;
  writeBunnyNextPeekAt(cadence, customIntervalMinutes, target);
  return target;
}

/**
 * Reads an existing persisted next-peek timestamp for the current cadence &
 * custom interval, or initializes a fresh one if missing / cadence changed.
 * Prevents React re-renders or Convex subscription ticks from ever resetting
 * the countdown back to 0.
 */
export function getOrInitBunnyNextPeekAt(
  cadence: BunnyCadence,
  customIntervalMinutes?: number | null,
  now: number = Date.now(),
  randomValue?: number,
): number | null {
  const intervalMs = computeNextIntervalMs(
    cadence,
    randomValue,
    customIntervalMinutes,
  );
  if (intervalMs === null) {
    clearBunnyNextPeekAt();
    return null;
  }
  const existing = readBunnyNextPeekAt(cadence, customIntervalMinutes, now);
  if (existing !== null) return existing;
  const target = now + intervalMs;
  writeBunnyNextPeekAt(cadence, customIntervalMinutes, target);
  return target;
}

export function formatNextPeekCountdown(
  nextPeekAt: number | null,
  now: number = Date.now(),
): string | null {
  if (nextPeekAt === null) return null;
  const diffMs = nextPeekAt - now;
  if (diffMs <= 30_000) return "Peeking soon";
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return `Next peek in ~${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `Next peek in ~${hrs}h` : `Next peek in ~${hrs}h ${rem}m`;
}

/**
 * Picks the next enabled reminder fairly: favors least-recently-shown items
 * and avoids repeating `lastShownId` whenever 2+ enabled reminders exist.
 */
export function pickNextReminder(
  reminders: readonly BunnyReminderItem[],
  lastShownId?: string | null,
): BunnyReminderItem | null {
  const active = reminders.filter((r) => r.enabled);
  if (active.length === 0) return null;
  if (active.length === 1) return active[0]!;

  const candidates = lastShownId
    ? active.filter((r) => r._id !== lastShownId)
    : active;
  const pool = candidates.length > 0 ? candidates : active;

  const sorted = [...pool].sort((a, b) => {
    const shownDiff = (a.lastShownAt ?? 0) - (b.lastShownAt ?? 0);
    if (shownDiff !== 0) return shownDiff;
    return a.order - b.order;
  });
  return sorted[0] ?? null;
}

export function buildPeekPayload(opts: {
  reminders: readonly BunnyReminderItem[];
  lastShownId?: string | null;
  reason: "scheduled" | "break" | "manual";
  now?: number;
  randomValue?: number;
}): BunnyPeekPayload | null {
  const now = opts.now ?? Date.now();
  const rand = opts.randomValue ?? Math.random();
  const lateNight = isLateNightHour(new Date(now));
  const next = pickNextReminder(opts.reminders, opts.lastShownId);

  if (opts.reason === "manual") {
    if (next) {
      return {
        kind: "reminder",
        reminderId: next._id,
        text: next.text,
        subtitle: lateNight ? "Late-night margin note" : "Keep in mind",
        mood: lateNight ? "sleepy" : "normal",
      };
    }
    return {
      kind: "empty",
      text: "Add things you tend to forget, and I’ll gently peek in from the margin.",
      subtitle: "Margin Hare",
      mood: lateNight ? "sleepy" : "easter-book",
    };
  }

  // Rare ~5% delightful Easter egg on automatic peeks
  if (opts.reason === "scheduled" && rand < 0.05) {
    const isBook = rand < 0.025;
    const quips = isBook ? EASTER_BOOK_QUIPS : EASTER_CARROT_QUIPS;
    const idx = Math.floor(now / 1000) % quips.length;
    return {
      kind: isBook ? "easter-book" : "easter-carrot",
      text: quips[idx]!,
      subtitle: "Margin Hare",
      mood: isBook ? "easter-book" : "easter-carrot",
    };
  }

  if (opts.reason === "break") {
    if (next) {
      return {
        kind: "reminder",
        reminderId: next._id,
        text: next.text,
        subtitle: "Pomodoro break · Keep in mind",
        mood: lateNight ? "sleepy" : "break",
      };
    }
    const idx =
      Math.floor(rand * BUNNY_BREAK_QUIPS.length) % BUNNY_BREAK_QUIPS.length;
    return {
      kind: "break",
      text: BUNNY_BREAK_QUIPS[idx]!,
      subtitle: "Pomodoro break",
      mood: lateNight ? "sleepy" : "break",
    };
  }

  // Scheduled reminder peek
  if (!next) return null;
  return {
    kind: "reminder",
    reminderId: next._id,
    text: next.text,
    subtitle: lateNight ? "Late-night margin note" : "Keep in mind",
    mood: lateNight ? "sleepy" : "normal",
  };
}

export function canAutoPeekNow(opts: {
  cadence: BunnyCadence;
  snoozedUntil: number | null | undefined;
  now: number;
  pomodoroStatus?: "idle" | "running" | "paused";
  pomodoroPhase?: "work" | "rest";
  isTyping: boolean;
  hasOpenModal: boolean;
  activeReminderCount: number;
  reason: "scheduled" | "break";
}): boolean {
  if (opts.cadence === "off") return false;
  if (isSnoozed(opts.snoozedUntil, opts.now)) return false;
  // Never interrupt deep focus during a running Pomodoro work block.
  if (opts.pomodoroStatus === "running" && opts.pomodoroPhase === "work") {
    return false;
  }
  if (opts.isTyping || opts.hasOpenModal) return false;

  if (opts.reason === "break") {
    return true;
  }

  if (
    opts.cadence !== "gentle" &&
    opts.cadence !== "playful" &&
    opts.cadence !== "custom"
  ) {
    return false;
  }
  return opts.activeReminderCount > 0;
}

export function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return el.getAttribute("contenteditable") === "true";
}

export function isUserActivelyTyping(
  activeElement: Element | null,
  lastKeypressAt: number,
  now: number,
): boolean {
  if (lastKeypressAt > 0 && now - lastKeypressAt < 8_000) {
    return true;
  }
  if (
    isEditableElement(activeElement) &&
    lastKeypressAt > 0 &&
    now - lastKeypressAt < 15_000
  ) {
    return true;
  }
  return false;
}

export function hasOpenBlockingModal(doc: Document): boolean {
  return Boolean(
    doc.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    ),
  );
}

/**
 * Clock-skew-safe check for synced cross-window / cross-tab bunny dismissal:
 * compares the monotonic server `lastAckAt` captured when a peek opened against
 * the latest reactive `lastAckAt` from Convex.
 */
export function shouldDismissForServerAck(
  ackAtWhenShown: number,
  latestServerAckAt: number | null | undefined,
): boolean {
  return (
    typeof latestServerAckAt === "number" &&
    latestServerAckAt > 0 &&
    latestServerAckAt > ackAtWhenShown
  );
}
