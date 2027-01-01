"use node";

import * as webpush from "web-push";
import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import type { Id } from "./_generated/dataModel";
import { appError } from "./errors";

function configureVapid(): boolean {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject =
    process.env.VAPID_SUBJECT || "mailto:notifications@marginalia.app";
  if (!pub || !priv) return false;
  webpush.setVapidDetails(subject, pub, priv);
  return true;
}

export const dispatchDueTodos = internalAction({
  args: {},
  handler: async (ctx) => {
    if (!configureVapid()) return { skipped: true, sent: 0 };

    const items = await ctx.runQuery(
      internal.notifications.getDueTodosForPush,
      { now: Date.now() },
    );

    let sent = 0;
    for (const item of items) {
      const payload = JSON.stringify({
        title: "Marginalia — To-do due",
        body: item.text,
        url: item.link || "/tasks",
        tag: `todo-${item.todoId}-${item.dueAt}`,
      });

      let deliveredAny = false;
      for (const sub of item.subscriptions) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
          );
          deliveredAny = true;
          sent += 1;
        } catch (err) {
          const statusCode = (err as { statusCode?: number }).statusCode;
          // 404 / 410 means the browser/phone revoked or expired the endpoint.
          if (statusCode === 404 || statusCode === 410) {
            await ctx.runMutation(
              internal.notifications.deleteSubscriptionInternal,
              { id: sub._id as Id<"pushSubscriptions"> },
            );
          }
        }
      }

      if (deliveredAny) {
        await ctx.runMutation(internal.notifications.markTodoNotified, {
          id: item.todoId as Id<"todos">,
          dueAt: item.dueAt,
        });
      }
    }

    return { skipped: false, sent };
  },
});

export const sendPomodoroPush = internalAction({
  args: {
    userId: v.id("users"),
    title: v.string(),
    body: v.string(),
    tag: v.string(),
  },
  handler: async (ctx, { userId, title, body, tag }) => {
    if (!configureVapid()) return { skipped: true, sent: 0 };

    const subs = await ctx.runQuery(
      internal.notifications.getSubscriptionsForUser,
      { userId },
    );
    if (subs.length === 0) return { skipped: false, sent: 0 };

    const payload = JSON.stringify({
      title,
      body,
      url: "/notes",
      tag,
    });

    let sent = 0;
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
        );
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await ctx.runMutation(
            internal.notifications.deleteSubscriptionInternal,
            { id: sub._id as Id<"pushSubscriptions"> },
          );
        }
      }
    }

    return { skipped: false, sent };
  },
});

export const sendTestPush = action({
  args: {},
  handler: async (ctx): Promise<{ sent: number; failed: number }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }
    if (!configureVapid()) {
      throw appError(
        "INVALID_INPUT",
        "Web Push keys (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) are not configured on the server yet.",
      );
    }

    const subs = await ctx.runQuery(
      internal.notifications.getSubscriptionsForUser,
      { userId },
    );
    if (subs.length === 0) {
      throw appError(
        "INVALID_INPUT",
        "Enable notifications on this device first before sending a test.",
      );
    }

    const payload = JSON.stringify({
      title: "Marginalia",
      body: "To-do notifications are working on this device!",
      url: "/settings/notifications",
      tag: "marginalia-test",
    });

    let sent = 0;
    let failed = 0;
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await ctx.runMutation(
            internal.notifications.deleteSubscriptionInternal,
            { id: sub._id as Id<"pushSubscriptions"> },
          );
        }
      }
    }

    return { sent, failed };
  },
});
