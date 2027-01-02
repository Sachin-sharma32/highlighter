import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

export const MAX_REMINDER_LENGTH = 400;
export const MAX_REMINDERS_PER_USER = 50;
export const MIN_CUSTOM_INTERVAL_MINUTES = 1;
export const MAX_CUSTOM_INTERVAL_MINUTES = 240;
export const DEFAULT_CUSTOM_INTERVAL_MINUTES = 20;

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
    return await ctx.db.insert("bunnyReminders", {
      userId,
      text: cleanText,
      enabled: true,
      order,
      createdAt: Date.now(),
    });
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

    const patch: {
      bunnyCadence?: BunnyCadence;
      bunnyIntervalMinutes?: number;
      bunnySnoozedUntil?: number | undefined;
    } = {};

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
      patch.bunnyIntervalMinutes = Math.round(intervalMinutes);
    }
    if (snoozedUntil !== undefined) {
      patch.bunnySnoozedUntil =
        snoozedUntil !== null && Number.isFinite(snoozedUntil)
          ? snoozedUntil
          : undefined;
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
