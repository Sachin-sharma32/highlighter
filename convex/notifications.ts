import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { assertSafePushEndpoint } from "./validators";

function envVar(name: string): string | undefined {
  return (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.[name];
}

export const getSettings = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const [settings, subs] = await Promise.all([
      ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("pushSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    ]);
    const vapidPublicKey = envVar("VAPID_PUBLIC_KEY") ?? null;
    const vapidPrivateKey = envVar("VAPID_PRIVATE_KEY") ?? null;
    return {
      enabled: settings?.todoNotificationsEnabled ?? true,
      pushConfigured: Boolean(vapidPublicKey && vapidPrivateKey),
      vapidPublicKey,
      subscriptions: subs.map((s) => ({
        _id: s._id,
        endpoint: s.endpoint,
        userAgent: s.userAgent ?? "Unknown device",
        createdAt: s.createdAt,
      })),
    };
  },
});

export const setEnabled = mutation({
  args: { enabled: v.boolean() },
  handler: async (ctx, { enabled }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { todoNotificationsEnabled: enabled });
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        todoNotificationsEnabled: enabled,
      });
    }
  },
});

export const saveSubscription = mutation({
  args: {
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    userAgent: v.optional(v.string()),
  },
  handler: async (ctx, { endpoint, p256dh, auth, userAgent }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }
    const safeEndpoint = assertSafePushEndpoint(endpoint);
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", safeEndpoint))
      .unique();
    if (existing) {
      if (existing.userId !== userId) {
        throw appError(
          "INVALID_INPUT",
          "This push subscription is already linked to another account.",
        );
      }
      await ctx.db.patch(existing._id, {
        p256dh,
        auth,
        userAgent,
      });
      return existing._id;
    }
    return await ctx.db.insert("pushSubscriptions", {
      userId,
      endpoint: safeEndpoint,
      p256dh,
      auth,
      userAgent,
      createdAt: Date.now(),
    });
  },
});

export const removeSubscription = mutation({
  args: {
    endpoint: v.optional(v.string()),
    id: v.optional(v.id("pushSubscriptions")),
  },
  handler: async (ctx, { endpoint, id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }
    if (id) {
      const sub = await ctx.db.get(id);
      if (sub && sub.userId === userId) await ctx.db.delete(id);
      return;
    }
    if (endpoint) {
      const sub = await ctx.db
        .query("pushSubscriptions")
        .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
        .unique();
      if (sub && sub.userId === userId) await ctx.db.delete(sub._id);
    }
  },
});

export const getDueTodosForPush = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    // Lower-bound dueAt >= 0 so Convex never scans todos with dueAt === undefined.
    const dueTodos = await ctx.db
      .query("todos")
      .withIndex("by_done_dueAt", (q) =>
        q.eq("done", false).gte("dueAt", 0).lte("dueAt", now),
      )
      .collect();

    const pending = dueTodos.filter(
      (t) =>
        t.archivedAt === undefined &&
        typeof t.dueAt === "number" &&
        t.dueAt <= now &&
        t.notifiedDueAt !== t.dueAt,
    );
    if (pending.length === 0) return [];

    // Group user preferences & subscriptions once per user.
    const userCache = new Map<
      string,
      {
        enabled: boolean;
        subs: Array<{
          _id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
        }>;
      }
    >();

    const items: Array<{
      todoId: string;
      text: string;
      dueAt: number;
      link?: string;
      linkTitle?: string;
      subscriptions: Array<{
        _id: string;
        endpoint: string;
        p256dh: string;
        auth: string;
      }>;
    }> = [];

    for (const todo of pending) {
      const uid = todo.userId;
      let cached = userCache.get(uid);
      if (!cached) {
        const [settings, subs] = await Promise.all([
          ctx.db
            .query("settings")
            .withIndex("by_user", (q) => q.eq("userId", uid))
            .first(),
          ctx.db
            .query("pushSubscriptions")
            .withIndex("by_user", (q) => q.eq("userId", uid))
            .collect(),
        ]);
        cached = {
          enabled: settings?.todoNotificationsEnabled ?? true,
          subs: subs.map((s) => ({
            _id: s._id,
            endpoint: s.endpoint,
            p256dh: s.p256dh,
            auth: s.auth,
          })),
        };
        userCache.set(uid, cached);
      }

      if (!cached.enabled || cached.subs.length === 0) continue;

      items.push({
        todoId: todo._id,
        text: todo.text,
        dueAt: todo.dueAt!,
        link: todo.link,
        linkTitle: todo.linkTitle,
        subscriptions: cached.subs,
      });
    }

    return items;
  },
});

export const getSubscriptionsForUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const subs = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return subs.map((s) => ({
      _id: s._id,
      endpoint: s.endpoint,
      p256dh: s.p256dh,
      auth: s.auth,
    }));
  },
});

export const markTodoNotified = internalMutation({
  args: { id: v.id("todos"), dueAt: v.number() },
  handler: async (ctx, { id, dueAt }) => {
    const todo = await ctx.db.get(id);
    if (!todo) return;
    await ctx.db.patch(id, { notifiedDueAt: dueAt });
  },
});

export const deleteSubscriptionInternal = internalMutation({
  args: { id: v.id("pushSubscriptions") },
  handler: async (ctx, { id }) => {
    const sub = await ctx.db.get(id);
    if (sub) await ctx.db.delete(id);
  },
});
