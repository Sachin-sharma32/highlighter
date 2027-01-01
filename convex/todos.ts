import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { assertSafeHttpUrl } from "./validators";
import { nextRecurringDueAt } from "./todoHelpers";

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again to continue.",
  );

const TODO_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "That task no longer exists. Refresh the page and try again.",
  );

const recurrenceValidator = v.union(
  v.literal("daily"),
  v.literal("weekly"),
  v.literal("monthly"),
);

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query("todos")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .order("asc")
      .collect();
    return rows.filter((t) => t.archivedAt === undefined);
  },
});

export const create = mutation({
  args: {
    text: v.string(),
    link: v.optional(v.string()),
    linkTitle: v.optional(v.string()),
    dueAt: v.optional(v.number()),
    recurrence: v.optional(recurrenceValidator),
  },
  handler: async (ctx, { text, link, linkTitle, dueAt, recurrence }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const cleanText = text.trim();
    if (!cleanText) {
      throw appError("INVALID_INPUT", "Task text cannot be empty.");
    }
    const safeLink =
      link && link.trim() ? assertSafeHttpUrl(link, "Task link") : undefined;
    const first = await ctx.db
      .query("todos")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .order("asc")
      .first();
    const order = (first?.order ?? 0) - 1;
    return await ctx.db.insert("todos", {
      userId,
      text: cleanText,
      done: false,
      link: safeLink,
      linkTitle: linkTitle?.trim() || undefined,
      dueAt: dueAt !== undefined && Number.isFinite(dueAt) ? dueAt : undefined,
      recurrence,
      order,
      createdAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("todos"),
    text: v.optional(v.string()),
    done: v.optional(v.boolean()),
    link: v.optional(v.union(v.string(), v.null())),
    linkTitle: v.optional(v.union(v.string(), v.null())),
    dueAt: v.optional(v.union(v.number(), v.null())),
    recurrence: v.optional(v.union(recurrenceValidator, v.null())),
  },
  handler: async (
    ctx,
    { id, text, done, link, linkTitle, dueAt, recurrence },
  ) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId || todo.archivedAt !== undefined) {
      throw TODO_NOT_FOUND();
    }

    const patch: Record<string, unknown> = {};
    if (text !== undefined) {
      const clean = text.trim();
      if (!clean) throw appError("INVALID_INPUT", "Task text cannot be empty.");
      patch.text = clean;
    }
    if (link !== undefined) {
      patch.link =
        link && link.trim() ? assertSafeHttpUrl(link, "Task link") : undefined;
    }
    if (linkTitle !== undefined) {
      patch.linkTitle = linkTitle?.trim() || undefined;
    }
    if (dueAt !== undefined) {
      const nextDue =
        dueAt !== null && Number.isFinite(dueAt) ? dueAt : undefined;
      patch.dueAt = nextDue;
      if (nextDue !== todo.dueAt) {
        patch.notifiedDueAt = undefined;
      }
    }
    if (recurrence !== undefined) {
      patch.recurrence = recurrence ?? undefined;
    }

    const now = Date.now();
    if (done !== undefined) {
      patch.done = done;
      patch.completedAt = done ? now : undefined;
    }

    await ctx.db.patch(id, patch);

    // Spawn the next recurring occurrence when transitioning undone -> done.
    const nextRecurrence =
      recurrence === undefined ? todo.recurrence : (recurrence ?? undefined);
    if (done === true && !todo.done && nextRecurrence) {
      const baseDue =
        dueAt === undefined ? (todo.dueAt ?? now) : (dueAt ?? now);
      const nextDueAt = nextRecurringDueAt(baseDue, nextRecurrence);
      const first = await ctx.db
        .query("todos")
        .withIndex("by_user_order", (q) => q.eq("userId", userId))
        .order("asc")
        .first();
      await ctx.db.insert("todos", {
        userId,
        text: (patch.text as string | undefined) ?? todo.text,
        done: false,
        link: "link" in patch ? (patch.link as string | undefined) : todo.link,
        linkTitle:
          "linkTitle" in patch
            ? (patch.linkTitle as string | undefined)
            : todo.linkTitle,
        dueAt: nextDueAt,
        recurrence: nextRecurrence,
        order: (first?.order ?? 0) - 1,
        createdAt: now,
      });
    }
  },
});

export const remove = mutation({
  args: { id: v.id("todos") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId || todo.archivedAt !== undefined) {
      throw TODO_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
  },
});

export const clearCompleted = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const todos = await ctx.db
      .query("todos")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const now = Date.now();
    let deleted = 0;
    for (const todo of todos) {
      if (todo.done && todo.archivedAt === undefined) {
        await ctx.db.patch(todo._id, { archivedAt: now });
        deleted += 1;
      }
    }
    return { deleted };
  },
});

export const reorder = mutation({
  args: { ids: v.array(v.id("todos")) },
  handler: async (ctx, { ids }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    await Promise.all(
      ids.map(async (id, index) => {
        const todo = await ctx.db.get(id);
        if (todo && todo.userId === userId && todo.archivedAt === undefined) {
          await ctx.db.patch(id, { order: index });
        }
      }),
    );
  },
});
