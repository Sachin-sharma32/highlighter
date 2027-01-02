import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

export const MAX_REMINDER_LENGTH = 400;
export const MAX_REMINDERS_PER_USER = 50;
export const MIN_CUSTOM_INTERVAL_MINUTES = 1;
export const MAX_CUSTOM_INTERVAL_MINUTES = 240;
export const DEFAULT_CUSTOM_INTERVAL_MINUTES = 20;
const MIN_PEEK_DELAY_MS = 60_000;
const MAX_PEEK_DELAY_MS = MAX_CUSTOM_INTERVAL_MINUTES * 60_000;
const SCHEDULED_PEEK_DEDUP_MS = 15_000;
const BREAK_PEEK_DEDUP_MS = 30_000;

function defaultIntervalMsForCadence(
  cadence: BunnyCadence,
  intervalMinutes: number,
): number | null {
  if (cadence === "gentle") return 45 * 60_000;
  if (cadence === "playful") return 20 * 60_000;
  if (cadence === "custom") {
    const mins = Math.max(
      MIN_CUSTOM_INTERVAL_MINUTES,
      Math.min(MAX_CUSTOM_INTERVAL_MINUTES, Math.round(intervalMinutes)),
    );
    return mins * 60_000;
  }
  return null;
}

function clampDelayMs(
  rawDelayMs: number | undefined,
  fallbackMs: number,
): number {
  if (typeof rawDelayMs !== "number" || !Number.isFinite(rawDelayMs)) {
    return fallbackMs;
  }
  return Math.max(
    MIN_PEEK_DELAY_MS,
    Math.min(MAX_PEEK_DELAY_MS, Math.round(rawDelayMs)),
  );
}

export const bunnyCadenceValidator = v.union(
  v.literal("off"),
  v.literal("break-only"),
  v.literal("gentle"),
  v.literal("playful"),
  v.literal("custom"),
);

export type BunnyCadence =
  | "off"
  | "break-only"
  | "gentle"
  | "playful"
  | "custom";

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again to continue.",
  );

const REMINDER_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "That reminder no longer exists. Refresh the page and try again.",
  );

function sanitizeReminderText(raw: string): string {
  const clean = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!clean) {
    throw appError("INVALID_INPUT", "Reminder text cannot be empty.");
  }
  if (clean.length > MAX_REMINDER_LENGTH) {
    throw appError(
      "INVALID_INPUT",
      `Keep reminders under ${MAX_REMINDER_LENGTH} characters so they fit cleanly on a margin slip.`,
    );
  }
  return clean;
}

export const getConfig = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const [settings, reminders] = await Promise.all([
      ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("bunnyReminders")
        .withIndex("by_user_order", (q) => q.eq("userId", userId))
        .order("asc")
        .collect(),
    ]);

    return {
      cadence: (settings?.bunnyCadence ?? "gentle") as BunnyCadence,
      intervalMinutes:
        settings?.bunnyIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES,
      snoozedUntil: settings?.bunnySnoozedUntil ?? null,
      nextPeekAt: settings?.bunnyNextPeekAt ?? null,
      lastPeekAt: settings?.bunnyLastPeekAt ?? null,
      lastAckAt: settings?.bunnyLastAckAt ?? null,
      reminders,
    };
  },
});

export const createReminder = mutation({
  args: {
    text: v.string(),
  },
  handler: async (ctx, { text }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const cleanText = sanitizeReminderText(text);

    const existing = await ctx.db
      .query("bunnyReminders")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .order("asc")
      .collect();

    if (existing.length >= MAX_REMINDERS_PER_USER) {
      throw appError(
        "INVALID_INPUT",
        `You can keep up to ${MAX_REMINDERS_PER_USER} Margin Bunny reminders at a time.`,
      );
    }

    const order = (existing[0]?.order ?? 0) - 1;
    const now = Date.now();
    const id = await ctx.db.insert("bunnyReminders", {
      userId,
      text: cleanText,
      enabled: true,
      order,
      createdAt: now,
    });

    // If this is the first reminder and no shared schedule exists yet, initialize it.
    if (existing.length === 0) {
      const settings = await ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first();
      const cadence = (settings?.bunnyCadence ?? "gentle") as BunnyCadence;
      const intervalMinutes =
        settings?.bunnyIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;
      const intervalMs = defaultIntervalMsForCadence(cadence, intervalMinutes);
      if (intervalMs !== null && !settings?.bunnyNextPeekAt) {
        if (settings) {
          await ctx.db.patch(settings._id, {
            bunnyNextPeekAt: now + intervalMs,
          });
        } else {
          await ctx.db.insert("settings", {
            userId,
            highlightColors: null,
            bunnyNextPeekAt: now + intervalMs,
          });
        }
      }
    }

    return id;
  },
});

export const updateReminder = mutation({
  args: {
    id: v.id("bunnyReminders"),
    text: v.optional(v.string()),
    enabled: v.optional(v.boolean()),
  },
  handler: async (ctx, { id, text, enabled }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const reminder = await ctx.db.get(id);
    if (!reminder || reminder.userId !== userId) {
      throw REMINDER_NOT_FOUND();
    }

    const patch: { text?: string; enabled?: boolean } = {};
    if (text !== undefined) {
      patch.text = sanitizeReminderText(text);
    }
    if (enabled !== undefined) {
      patch.enabled = enabled;
    }

    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(id, patch);
    }
  },
});

export const removeReminder = mutation({
  args: {
    id: v.id("bunnyReminders"),
  },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const reminder = await ctx.db.get(id);
    if (!reminder || reminder.userId !== userId) {
      throw REMINDER_NOT_FOUND();
    }

    await ctx.db.delete(id);
  },
});

export const markShown = mutation({
  args: {
    id: v.id("bunnyReminders"),
  },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const reminder = await ctx.db.get(id);
    if (!reminder || reminder.userId !== userId) {
      throw REMINDER_NOT_FOUND();
    }

    await ctx.db.patch(id, { lastShownAt: Date.now() });
  },
});

export const updateSettings = mutation({
  args: {
    cadence: v.optional(bunnyCadenceValidator),
    intervalMinutes: v.optional(v.number()),
    snoozedUntil: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, { cadence, intervalMinutes, snoozedUntil }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const now = Date.now();
    const patch: {
      bunnyCadence?: BunnyCadence;
      bunnyIntervalMinutes?: number;
      bunnySnoozedUntil?: number | undefined;
      bunnyNextPeekAt?: number | undefined;
      bunnyLastAckAt?: number;
    } = {};

    const nextCadence =
      cadence ?? ((existing?.bunnyCadence ?? "gentle") as BunnyCadence);
    let nextIntervalMinutes =
      existing?.bunnyIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;

    if (cadence !== undefined) {
      patch.bunnyCadence = cadence;
    }
    if (intervalMinutes !== undefined) {
      if (
        !Number.isFinite(intervalMinutes) ||
        intervalMinutes < MIN_CUSTOM_INTERVAL_MINUTES ||
        intervalMinutes > MAX_CUSTOM_INTERVAL_MINUTES
      ) {
        throw appError(
          "INVALID_INPUT",
          `Custom interval must be between ${MIN_CUSTOM_INTERVAL_MINUTES} and ${MAX_CUSTOM_INTERVAL_MINUTES} minutes.`,
        );
      }
      nextIntervalMinutes = Math.round(intervalMinutes);
      patch.bunnyIntervalMinutes = nextIntervalMinutes;
    }

    if (cadence !== undefined || intervalMinutes !== undefined) {
      const intervalMs = defaultIntervalMsForCadence(
        nextCadence,
        nextIntervalMinutes,
      );
      patch.bunnyNextPeekAt =
        intervalMs !== null ? now + intervalMs : undefined;
    }

    if (snoozedUntil !== undefined) {
      const isSnoozing =
        snoozedUntil !== null &&
        Number.isFinite(snoozedUntil) &&
        snoozedUntil > now;
      patch.bunnySnoozedUntil = isSnoozing ? snoozedUntil : undefined;
      if (isSnoozing) {
        // Immediately dismiss any open bunny across website + desktop + overlay.
        patch.bunnyLastAckAt = Math.max(
          now,
          (existing?.bunnyLastAckAt ?? 0) + 1,
        );
      } else {
        const intervalMs = defaultIntervalMsForCadence(
          nextCadence,
          nextIntervalMinutes,
        );
        if (intervalMs !== null) {
          patch.bunnyNextPeekAt = now + intervalMs;
        }
      }
    }

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        ...patch,
      });
    }
  },
});

/**
 * Ensures a shared `bunnyNextPeekAt` schedule exists on the server when a user
 * has active reminders and a scheduled cadence. Idempotent: never resets an
 * already-initialized schedule.
 */
export const ensureSchedule = mutation({
  args: {
    nextDelayMs: v.optional(v.number()),
  },
  handler: async (ctx, { nextDelayMs }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const cadence = (existing?.bunnyCadence ?? "gentle") as BunnyCadence;
    const intervalMinutes =
      existing?.bunnyIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;
    const fallbackMs = defaultIntervalMsForCadence(cadence, intervalMinutes);
    if (fallbackMs === null) return null;

    const now = Date.now();
    const maxFutureMs = Math.max(fallbackMs, 50 * 60_000) + 120_000;
    if (
      existing?.bunnyNextPeekAt &&
      existing.bunnyNextPeekAt - now <= maxFutureMs
    ) {
      return existing.bunnyNextPeekAt;
    }

    const delayMs = clampDelayMs(nextDelayMs, fallbackMs);
    const nextPeekAt = now + delayMs;
    if (existing) {
      await ctx.db.patch(existing._id, { bunnyNextPeekAt: nextPeekAt });
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        bunnyNextPeekAt: nextPeekAt,
      });
    }
    return nextPeekAt;
  },
});

/**
 * Atomically claims a scheduled or Pomodoro-break Margin Bunny peek across all
 * connected clients (browser tabs, desktop main window, and desktop overlay).
 * Because Convex mutations execute serially, at most ONE client can win a peek
 * window — eliminating duplicate bunnies and cross-window race conditions.
 */
export const claimPeek = mutation({
  args: {
    reason: v.union(v.literal("scheduled"), v.literal("break")),
    nextDelayMs: v.optional(v.number()),
  },
  handler: async (ctx, { reason, nextDelayMs }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { granted: false, peekAt: null, nextPeekAt: null };
    }

    const [existing, reminders] = await Promise.all([
      ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("bunnyReminders")
        .withIndex("by_user_order", (q) => q.eq("userId", userId))
        .collect(),
    ]);

    const now = Date.now();
    const cadence = (existing?.bunnyCadence ?? "gentle") as BunnyCadence;
    const intervalMinutes =
      existing?.bunnyIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;

    if (cadence === "off") {
      return { granted: false, peekAt: null, nextPeekAt: null };
    }
    if (existing?.bunnySnoozedUntil && existing.bunnySnoozedUntil > now) {
      return {
        granted: false,
        peekAt: null,
        nextPeekAt: existing.bunnyNextPeekAt ?? null,
      };
    }

    if (reason === "scheduled") {
      const fallbackMs = defaultIntervalMsForCadence(cadence, intervalMinutes);
      const hasEnabled = reminders.some((r) => r.enabled);
      if (fallbackMs === null || !hasEnabled) {
        return { granted: false, peekAt: null, nextPeekAt: null };
      }
      if (existing?.bunnyNextPeekAt && now < existing.bunnyNextPeekAt) {
        return {
          granted: false,
          peekAt: null,
          nextPeekAt: existing.bunnyNextPeekAt,
        };
      }
      if (
        existing?.bunnyLastPeekAt &&
        now - existing.bunnyLastPeekAt < SCHEDULED_PEEK_DEDUP_MS
      ) {
        return {
          granted: false,
          peekAt: null,
          nextPeekAt: existing.bunnyNextPeekAt ?? null,
        };
      }

      const delayMs = clampDelayMs(nextDelayMs, fallbackMs);
      const nextPeekAt = now + delayMs;
      if (existing) {
        await ctx.db.patch(existing._id, {
          bunnyNextPeekAt: nextPeekAt,
          bunnyLastPeekAt: now,
        });
      } else {
        await ctx.db.insert("settings", {
          userId,
          highlightColors: null,
          bunnyNextPeekAt: nextPeekAt,
          bunnyLastPeekAt: now,
        });
      }
      return { granted: true, peekAt: now, nextPeekAt };
    }

    // Break peek: deduplicate across all open tabs and desktop windows.
    if (
      existing?.bunnyLastPeekAt &&
      now - existing.bunnyLastPeekAt < BREAK_PEEK_DEDUP_MS
    ) {
      return {
        granted: false,
        peekAt: null,
        nextPeekAt: existing.bunnyNextPeekAt ?? null,
      };
    }

    const fallbackMs = defaultIntervalMsForCadence(cadence, intervalMinutes);
    const nextPeekAt =
      fallbackMs !== null
        ? now + clampDelayMs(nextDelayMs, fallbackMs)
        : (existing?.bunnyNextPeekAt ?? null);

    if (existing) {
      await ctx.db.patch(existing._id, {
        bunnyLastPeekAt: now,
        ...(nextPeekAt !== null ? { bunnyNextPeekAt: nextPeekAt } : {}),
      });
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        bunnyLastPeekAt: now,
        ...(nextPeekAt !== null ? { bunnyNextPeekAt: nextPeekAt } : {}),
      });
    }

    return { granted: true, peekAt: now, nextPeekAt };
  },
});

/**
 * Broadcasts a Margin Bunny acknowledgment / dismissal to every connected
 * window (website tabs, desktop main window, and global desktop overlay) and
 * ensures the shared next-peek schedule stays ahead of `now`.
 */
export const acknowledgePeek = mutation({
  args: {
    nextDelayMs: v.optional(v.number()),
  },
  handler: async (ctx, { nextDelayMs }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const now = Date.now();
    const cadence = (existing?.bunnyCadence ?? "gentle") as BunnyCadence;
    const intervalMinutes =
      existing?.bunnyIntervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;
    const fallbackMs = defaultIntervalMsForCadence(cadence, intervalMinutes);

    let nextPeekAt = existing?.bunnyNextPeekAt;
    if (fallbackMs !== null) {
      const target = now + clampDelayMs(nextDelayMs, fallbackMs);
      // Keep the schedule at least `target` out so acknowledging never leaves an overdue peek.
      if (!nextPeekAt || nextPeekAt < now + MIN_PEEK_DELAY_MS) {
        nextPeekAt = target;
      }
    }

    const ackAt = Math.max(now, (existing?.bunnyLastAckAt ?? 0) + 1);
    if (existing) {
      await ctx.db.patch(existing._id, {
        bunnyLastAckAt: ackAt,
        ...(nextPeekAt !== undefined ? { bunnyNextPeekAt: nextPeekAt } : {}),
      });
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        bunnyLastAckAt: ackAt,
        ...(nextPeekAt !== undefined ? { bunnyNextPeekAt: nextPeekAt } : {}),
      });
    }

    return { ackAt, nextPeekAt: nextPeekAt ?? null };
  },
});
