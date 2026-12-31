import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { assertCanCreateNote } from "./plan";

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again to continue.",
  );

const NOTE_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "That note no longer exists. Refresh the page and try again.",
  );

export const list = query({
  args: {
    search: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    // How to order the list. Defaults to creation time so editing a note
    // doesn't move it around; "updated" sorts by last-edited.
    sort: v.optional(v.union(v.literal("created"), v.literal("updated"))),
  },
  handler: async (ctx, { search, collectionId, sort }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const notes = collectionId
      ? await ctx.db
          .query("notes")
          .withIndex("by_user_collection", (q) =>
            q.eq("userId", userId).eq("collectionId", collectionId),
          )
          .collect()
      : await ctx.db
          .query("notes")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect();
    const sortKey = sort === "updated" ? "updatedAt" : "createdAt";
    notes.sort((a, b) => b[sortKey] - a[sortKey]);
    if (!search) return notes;
    const needle = search.toLowerCase();
    return notes.filter(
      (n) =>
        n.title.toLowerCase().includes(needle) ||
        n.content.toLowerCase().includes(needle),
    );
  },
});

export const byId = query({
  args: { id: v.id("notes") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId) return null;
    return note;
  },
});

export const create = mutation({
  args: {
    title: v.optional(v.string()),
    content: v.optional(v.string()),
    type: v.optional(v.union(v.literal("note"), v.literal("whiteboard"))),
    collectionId: v.optional(v.id("collections")),
  },
  handler: async (ctx, { title, content, type, collectionId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const noteType = type ?? "note";
    await assertCanCreateNote(ctx, userId, noteType);
    if (collectionId) {
      const collection = await ctx.db.get(collectionId);
      if (!collection || collection.userId !== userId) {
        throw appError(
          "NOT_FOUND",
          "That collection no longer exists. Refresh the page and try again.",
        );
      }
    }
    const now = Date.now();
    const fallbackTitle =
      noteType === "whiteboard" ? "Untitled whiteboard" : "Untitled note";
    const id = await ctx.db.insert("notes", {
      userId,
      title: title?.trim() || fallbackTitle,
      content: content ?? "",
      type: noteType,
      collectionId,
      createdAt: now,
      updatedAt: now,
    });
    if (noteType === "note") {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedNote, { id });
    }
    return id;
  },
});

export const update = mutation({
  args: {
    id: v.id("notes"),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
  },
  handler: async (ctx, { id, title, content }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId) throw NOTE_NOT_FOUND();
    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (title !== undefined) patch.title = title;
    if (content !== undefined) patch.content = content;
    await ctx.db.patch(id, patch);
    if ((note.type ?? "note") === "note") {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedNote, { id });
    }
  },
});

export const setCollection = mutation({
  args: {
    id: v.id("notes"),
    // Omit (or pass undefined) to remove the note from any collection.
    collectionId: v.optional(v.id("collections")),
  },
  handler: async (ctx, { id, collectionId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId) throw NOTE_NOT_FOUND();
    await ctx.db.patch(id, { collectionId, updatedAt: Date.now() });
  },
});

export const setStarred = mutation({
  args: { id: v.id("notes"), starred: v.boolean() },
  handler: async (ctx, { id, starred }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId) throw NOTE_NOT_FOUND();
    // Starring is metadata only — deliberately does not bump updatedAt so it
    // never reorders the "last edited" sort.
    await ctx.db.patch(id, { starred });
  },
});

export const remove = mutation({
  args: { id: v.id("notes") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId) throw NOTE_NOT_FOUND();
    await ctx.db.delete(id);
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "note",
      itemId: id,
    });
  },
});

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export const generateImageUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    return await ctx.storage.generateUploadUrl();
  },
});

export const getImageUrl = mutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const meta = await ctx.db.system.get(storageId);
    if (!meta) {
      throw appError("NOT_FOUND", "Uploaded image could not be found.");
    }
    if (!meta.contentType?.startsWith("image/")) {
      await ctx.storage.delete(storageId);
      throw appError(
        "INVALID_INPUT",
        "Only image files can be added to notes.",
      );
    }
    if (meta.size > MAX_IMAGE_BYTES) {
      await ctx.storage.delete(storageId);
      throw appError("INVALID_INPUT", "Images must be 10 MB or smaller.");
    }
    const url = await ctx.storage.getUrl(storageId);
    if (!url) {
      throw appError("NOT_FOUND", "Uploaded image could not be found.");
    }
    return url;
  },
});
