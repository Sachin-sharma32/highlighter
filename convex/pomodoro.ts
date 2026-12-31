import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

const DEFAULT_WORK_MINUTES = 25;
const DEFAULT_REST_MINUTES = 5;

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again.",
  );

function clampMinutes(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function localDateKey(timestampMs: number, tzOffsetMinutes: number): string {
  const shifted = new Date(timestampMs + tzOffsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export const getState = query({
  args: {
    // Optional client local date key so "today" stays accurate even before first run.
    todayKey: v.optional(v.string()),
  },
  handler: async (ctx, { todayKey }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const state = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const activeDateKey =
      todayKey || localDateKey(Date.now(), state?.tzOffsetMinutes ?? 0);

    const todaySessions = await ctx.db
      .query("pomodoroSessions")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", userId).eq("dateKey", activeDateKey),
      )
      .collect();

    const completedToday = todaySessions.length;
    const minutesToday = todaySessions.reduce(
      (sum, s) => sum + s.durationMinutes,
      0,
    );

    if (!state) {
      return {
        phase: "work" as const,
        status: "idle" as const,
        workMinutes: DEFAULT_WORK_MINUTES,
        restMinutes: DEFAULT_REST_MINUTES,
        endsAt: undefined,
        remainingMs: DEFAULT_WORK_MINUTES * 60_000,
        timerVersion: 0,
        completedToday,
        minutesToday,
      };
    }

    return {
      phase: state.phase,
      status: state.status,
      workMinutes: state.workMinutes,
      restMinutes: state.restMinutes,
      endsAt: state.endsAt,
      remainingMs: state.remainingMs,
      timerVersion: state.timerVersion,
      completedToday,
      minutesToday,
    };
  },
});

export const getHistory = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const sessions = await ctx.db
      .query("pomodoroSessions")
      .withIndex("by_user_completedAt", (q) => q.eq("userId", userId))
      .order("desc")
      .collect();

    const byDate = new Map<
      string,
      {
        dateKey: string;
        count: number;
        totalMinutes: number;
        sessions: Array<{
          _id: string;
          durationMinutes: number;
          startedAt: number;
          completedAt: number;
        }>;
      }
    >();

    let totalMinutes = 0;
    for (const s of sessions) {
      totalMinutes += s.durationMinutes;
      let group = byDate.get(s.dateKey);
      if (!group) {
        group = {
          dateKey: s.dateKey,
          count: 0,
          totalMinutes: 0,
          sessions: [],
        };
        byDate.set(s.dateKey, group);
      }
      group.count += 1;
      group.totalMinutes += s.durationMinutes;
      group.sessions.push({
        _id: s._id,
        durationMinutes: s.durationMinutes,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
      });
    }

    return {
      totalSessions: sessions.length,
      totalMinutes,
      days: Array.from(byDate.values()),
    };
  },
});

export const updateDurations = mutation({
  args: {
    workMinutes: v.number(),
    restMinutes: v.number(),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, { workMinutes, restMinutes, tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const safeWork = clampMinutes(workMinutes, 1, 120);
    const safeRest = clampMinutes(restMinutes, 1, 60);
    const now = Date.now();

    const existing = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (existing) {
      const nextRemaining =
        existing.status === "idle"
          ? (existing.phase === "work" ? safeWork : safeRest) * 60_000
          : existing.remainingMs;
      await ctx.db.patch(existing._id, {
        workMinutes: safeWork,
        restMinutes: safeRest,
        remainingMs: nextRemaining,
        tzOffsetMinutes: tzOffsetMinutes ?? existing.tzOffsetMinutes,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("pomodoroState", {
        userId,
        phase: "work",
        status: "idle",
        workMinutes: safeWork,
        restMinutes: safeRest,
        remainingMs: safeWork * 60_000,
        tzOffsetMinutes: tzOffsetMinutes ?? 0,
        timerVersion: 1,
        updatedAt: now,
      });
    }
  },
});

export const start = mutation({
  args: {
    phase: v.optional(v.union(v.literal("work"), v.literal("rest"))),
    tzOffsetMinutes: v.number(),
  },
  handler: async (ctx, { phase, tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const now = Date.now();
    const existing = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const workMinutes = existing?.workMinutes ?? DEFAULT_WORK_MINUTES;
    const restMinutes = existing?.restMinutes ?? DEFAULT_REST_MINUTES;
    const targetPhase = phase ?? existing?.phase ?? "work";
    const durationMs =
      (targetPhase === "work" ? workMinutes : restMinutes) * 60_000;
    const endsAt = now + durationMs;
    const nextVersion = (existing?.timerVersion ?? 0) + 1;

    if (existing) {
      await ctx.db.patch(existing._id, {
        phase: targetPhase,
        status: "running",
        endsAt,
        remainingMs: undefined,
        tzOffsetMinutes,
        timerVersion: nextVersion,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("pomodoroState", {
        userId,
        phase: targetPhase,
        status: "running",
        workMinutes,
        restMinutes,
        endsAt,
        tzOffsetMinutes,
        timerVersion: nextVersion,
        updatedAt: now,
      });
    }

    await ctx.scheduler.runAt(endsAt, internal.pomodoro.completePhase, {
      userId,
      expectedVersion: nextVersion,
    });
  },
});

export const pause = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const existing = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!existing || existing.status !== "running") return;

    const now = Date.now();
    const remainingMs = Math.max(1000, (existing.endsAt ?? now) - now);
    await ctx.db.patch(existing._id, {
      status: "paused",
      endsAt: undefined,
      remainingMs,
      timerVersion: existing.timerVersion + 1,
      updatedAt: now,
    });
  },
});

export const resume = mutation({
  args: { tzOffsetMinutes: v.number() },
  handler: async (ctx, { tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const existing = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!existing || existing.status !== "paused") return;

    const now = Date.now();
    const fallbackMs =
      (existing.phase === "work"
        ? existing.workMinutes
        : existing.restMinutes) * 60_000;
    const remainingMs = Math.max(1000, existing.remainingMs ?? fallbackMs);
    const endsAt = now + remainingMs;
    const nextVersion = existing.timerVersion + 1;

    await ctx.db.patch(existing._id, {
      status: "running",
      endsAt,
      remainingMs: undefined,
      tzOffsetMinutes,
      timerVersion: nextVersion,
      updatedAt: now,
    });

    await ctx.scheduler.runAt(endsAt, internal.pomodoro.completePhase, {
      userId,
      expectedVersion: nextVersion,
    });
  },
});

export const reset = mutation({
  args: {
    phase: v.optional(v.union(v.literal("work"), v.literal("rest"))),
  },
  handler: async (ctx, { phase }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const existing = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!existing) return;

    const targetPhase = phase ?? existing.phase;
    const durationMs =
      (targetPhase === "work" ? existing.workMinutes : existing.restMinutes) *
      60_000;

    await ctx.db.patch(existing._id, {
      phase: targetPhase,
      status: "idle",
      endsAt: undefined,
      remainingMs: durationMs,
      timerVersion: existing.timerVersion + 1,
      updatedAt: Date.now(),
    });
  },
});

export const skipPhase = mutation({
  args: {
    tzOffsetMinutes: v.number(),
  },
  handler: async (ctx, { tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const existing = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!existing) return;

    const now = Date.now();
    const nextPhase = existing.phase === "work" ? "rest" : "work";
    const durationMs =
      (nextPhase === "work" ? existing.workMinutes : existing.restMinutes) *
      60_000;
    const nextVersion = existing.timerVersion + 1;

    // Skipping work resets straight to idle Rest; skipping rest lands on idle Work.
    await ctx.db.patch(existing._id, {
      phase: nextPhase,
      status: "idle",
      endsAt: undefined,
      remainingMs: durationMs,
      tzOffsetMinutes,
      timerVersion: nextVersion,
      updatedAt: now,
    });
  },
});

/**
 * Runs at the exact timestamp a running Pomodoro phase finishes.
 * - Work complete: logs the completed session, notifies PC + phone via Web Push,
 *   and AUTOMATICALLY starts the Rest session.
 * - Rest complete: notifies PC + phone via Web Push, and returns to idle Work
 *   (does NOT auto-start the next Work session).
 */
export const completePhase = internalMutation({
  args: {
    userId: v.id("users"),
    expectedVersion: v.number(),
  },
  handler: async (ctx, { userId, expectedVersion }) => {
    const state = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (
      !state ||
      state.status !== "running" ||
      state.timerVersion !== expectedVersion
    ) {
      return;
    }

    const now = Date.now();
    const nextVersion = state.timerVersion + 1;

    if (state.phase === "work") {
      const dateKey = localDateKey(now, state.tzOffsetMinutes);
      const startedAt = now - state.workMinutes * 60_000;

      await ctx.db.insert("pomodoroSessions", {
        userId,
        dateKey,
        durationMinutes: state.workMinutes,
        startedAt,
        completedAt: now,
      });

      // Automatically start the Rest session.
      const restEndsAt = now + state.restMinutes * 60_000;
      await ctx.db.patch(state._id, {
        phase: "rest",
        status: "running",
        endsAt: restEndsAt,
        remainingMs: undefined,
        timerVersion: nextVersion,
        updatedAt: now,
      });

      await ctx.scheduler.runAt(restEndsAt, internal.pomodoro.completePhase, {
        userId,
        expectedVersion: nextVersion,
      });

      const todaySessions = await ctx.db
        .query("pomodoroSessions")
        .withIndex("by_user_date", (q) =>
          q.eq("userId", userId).eq("dateKey", dateKey),
        )
        .collect();

      await ctx.scheduler.runAfter(
        0,
        internal.notificationsDispatch.sendPomodoroPush,
        {
          userId,
          title: "Focus complete — time to rest",
          body: `${state.workMinutes}m session logged (#${todaySessions.length} today). Starting ${state.restMinutes}m rest.`,
          tag: `pomodoro-work-${nextVersion}`,
        },
      );
      return;
    }

    // Rest completed — stop and wait for user to start the next Work session.
    await ctx.db.patch(state._id, {
      phase: "work",
      status: "idle",
      endsAt: undefined,
      remainingMs: state.workMinutes * 60_000,
      timerVersion: nextVersion,
      updatedAt: now,
    });

    await ctx.scheduler.runAfter(
      0,
      internal.notificationsDispatch.sendPomodoroPush,
      {
        userId,
        title: "Rest complete",
        body: `Ready for your next ${state.workMinutes}m focus session?`,
        tag: `pomodoro-rest-${nextVersion}`,
      },
    );
  },
});
