import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { promoteRemainingCollectionIds } from "./validators";

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again to continue.",
  );

const COLLECTION_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "That collection no longer exists. Refresh the page and try again.",
  );

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const cols = await ctx.db
      .query("collections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("asc")
      .collect();
    return cols.filter((c) => c.archivedAt === undefined);
  },
});

export const create = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const clean = name.trim();
    if (!clean) {
      throw appError("INVALID_INPUT", "Collection name cannot be empty.");
    }
    return await ctx.db.insert("collections", {
      userId,
      name: clean,
      createdAt: Date.now(),
    });
  },
});

export const rename = mutation({
  args: { id: v.id("collections"), name: v.string() },
  handler: async (ctx, { id, name }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId || col.archivedAt !== undefined) {
      throw COLLECTION_NOT_FOUND();
    }
    const clean = name.trim();
    if (!clean) {
      throw appError("INVALID_INPUT", "Collection name cannot be empty.");
    }
    await ctx.db.patch(id, { name: clean });
  },
});

export const remove = mutation({
  args: { id: v.id("collections") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId || col.archivedAt !== undefined) {
      throw COLLECTION_NOT_FOUND();
    }
    // Unlink active highlights while remembering membership for restore.
    const allHighlights = await ctx.db
      .query("highlights")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const archivedHighlightIds = [];
    for (const h of allHighlights) {
      const next = promoteRemainingCollectionIds(
        h.collectionId,
        h.collectionIds,
        id,
      );
      if (next.changed) {
        if (h.archivedAt === undefined) {
          archivedHighlightIds.push(h._id);
        }
        await ctx.db.patch(h._id, {
          collectionId: next.collectionId,
          collectionIds: next.collectionIds,
        });
      }
    }
    // Unlink notes from this collection while remembering membership for restore.
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_user_collection", (q) =>
        q.eq("userId", userId).eq("collectionId", id),
      )
      .collect();
    const archivedNoteIds = [];
    for (const n of notes) {
      if (n.archivedAt === undefined) {
        archivedNoteIds.push(n._id);
      }
      await ctx.db.patch(n._id, { collectionId: undefined });
    }
    await ctx.db.patch(id, {
      archivedAt: Date.now(),
      archivedHighlightIds:
        archivedHighlightIds.length > 0
          ? archivedHighlightIds.slice(0, 1000)
          : undefined,
      archivedNoteIds:
        archivedNoteIds.length > 0 ? archivedNoteIds.slice(0, 1000) : undefined,
    });
  },
});
