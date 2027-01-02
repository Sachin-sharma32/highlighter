import { v } from "convex/values";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { adjustUsageCounter, assertCanCreateNote } from "./plan";
import {
  computeNotePreview,
  readNoteContent,
  writeNoteContent,
} from "./noteBodyHelpers";
import { noteContentToText } from "./noteFormat";
import { assertOwnsCollections, isAllowedRasterImageMime } from "./validators";

const AUTO_VERSION_MIN_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
const AUTO_VERSION_SIGNIFICANT_DELTA_CHARS = 120;
const MAX_VERSIONS_PER_NOTE = 40;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

async function recordNoteVersion(
  ctx: MutationCtx,
  params: {
    userId: Id<"users">;
    noteId: Id<"notes">;
    noteType: "note" | "whiteboard";
    title: string;
    content: string;
    reason: "auto" | "manual" | "pre_restore";
    now: number;
  },
): Promise<Id<"noteVersions">> {
  const plain = noteContentToText(params.content, params.noteType);
  const preview = computeNotePreview(params.content, params.noteType);
  const versionId = await ctx.db.insert("noteVersions", {
    userId: params.userId,
    noteId: params.noteId,
    title: params.title,
    content: params.content,
    preview,
    wordCount: countWords(plain),
    reason: params.reason,
    createdAt: params.now,
  });

  // Cap per-note version history to the newest MAX_VERSIONS_PER_NOTE entries.
  const allVersions = await ctx.db
    .query("noteVersions")
    .withIndex("by_noteId_createdAt", (q) => q.eq("noteId", params.noteId))
    .order("desc")
    .collect();
  if (allVersions.length > MAX_VERSIONS_PER_NOTE) {
    for (const stale of allVersions.slice(MAX_VERSIONS_PER_NOTE)) {
      await ctx.db.delete(stale._id);
    }
  }
  return versionId;
}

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

const NOTE_SORT_VALIDATOR = v.union(
  v.literal("created"),
  v.literal("updated"),
  v.literal("alpha"),
);

const NOTE_SORT_DIR_VALIDATOR = v.union(v.literal("asc"), v.literal("desc"));

const TOKEN_RE = /(\d+(?:\.\d+)+|\d+|\s+|[^\d\s]+)/g;
const NUMERIC_TOKEN_RE = /^\d+(?:\.\d+)*$/;
const STARTS_WITH_LETTER_RE = /^\p{L}/u;
const STARTS_WITH_DIGIT_RE = /^\d/;

function leadBucket(text: string): number {
  if (STARTS_WITH_LETTER_RE.test(text)) return 0; // Alphabetical first
  if (STARTS_WITH_DIGIT_RE.test(text)) return 1; // Numbers after alphabet
  return 2; // Punctuation / symbols last
}

function compareNumericTokens(a: string, b: string): number {
  const aDots = (a.match(/\./g) ?? []).length;
  const bDots = (b.match(/\./g) ?? []).length;

  // Multi-dot outline/version numbers (e.g. 1.2.1 vs 1.10.1): compare segment by segment.
  if (aDots > 1 || bDots > 1) {
    const aParts = a.split(".").map(Number);
    const bParts = b.split(".").map(Number);
    const len = Math.max(aParts.length, bParts.length);
    for (let i = 0; i < len; i++) {
      const av = aParts[i] ?? 0;
      const bv = bParts[i] ?? 0;
      if (av !== bv) return av - bv;
    }
    return a.length - b.length;
  }

  // Integers and decimal numbers (e.g. 0.5 < 1.1 == 1.10 < 1.2 < 1.25 < 2 < 10).
  const aNum = parseFloat(a);
  const bNum = parseFloat(b);
  if (aNum !== bNum) return aNum - bNum;
  return a.length - b.length;
}

function compareNoteTitles(rawA: string, rawB: string): number {
  const a = rawA.trim();
  const b = rawB.trim();

  const bucketDiff = leadBucket(a) - leadBucket(b);
  if (bucketDiff !== 0) return bucketDiff;

  const aTokens = a.match(TOKEN_RE) ?? [];
  const bTokens = b.match(TOKEN_RE) ?? [];
  const len = Math.min(aTokens.length, bTokens.length);

  for (let i = 0; i < len; i++) {
    const at = aTokens[i];
    const bt = bTokens[i];
    const aIsNum = NUMERIC_TOKEN_RE.test(at);
    const bIsNum = NUMERIC_TOKEN_RE.test(bt);

    if (aIsNum && bIsNum) {
      const numDiff = compareNumericTokens(at, bt);
      if (numDiff !== 0) return numDiff;
      continue;
    }
    if (aIsNum !== bIsNum) {
      // Keep letters ahead of digits at matching positions too.
      const subDiff = leadBucket(at) - leadBucket(bt);
      if (subDiff !== 0) return subDiff;
    }

    const strDiff = at.localeCompare(bt, undefined, { sensitivity: "base" });
    if (strDiff !== 0) return strDiff;
  }

  if (aTokens.length !== bTokens.length) {
    return aTokens.length - bTokens.length;
  }
  return a.localeCompare(b);
}

export const list = query({
  args: {
    search: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    // How to order the list. Defaults to creation time (newest first);
    // "updated" sorts by last-edited; "alpha" sorts alphabetically
    // (letters first, then numbers with natural/decimal order).
    sort: v.optional(NOTE_SORT_VALIDATOR),
    // Sort direction: "asc" (A–Z / oldest first) or "desc" (Z–A / newest first).
    sortDir: v.optional(NOTE_SORT_DIR_VALIDATOR),
  },
  handler: async (ctx, { search, collectionId, sort, sortDir }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const notes = (
      collectionId
        ? await ctx.db
            .query("notes")
            .withIndex("by_user_collection", (q) =>
              q.eq("userId", userId).eq("collectionId", collectionId),
            )
            .collect()
        : await ctx.db
            .query("notes")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .collect()
    ).filter((n) => n.archivedAt === undefined);
    if (sort === "alpha") {
      const factor = sortDir === "desc" ? -1 : 1;
      notes.sort((a, b) => {
        const titleA =
          a.title ||
          (a.type === "whiteboard" ? "Untitled whiteboard" : "Untitled note");
        const titleB =
          b.title ||
          (b.type === "whiteboard" ? "Untitled whiteboard" : "Untitled note");
        return compareNoteTitles(titleA, titleB) * factor;
      });
    } else {
      const sortKey = sort === "updated" ? "updatedAt" : "createdAt";
      const factor = sortDir === "asc" ? 1 : -1;
      notes.sort((a, b) => (a[sortKey] - b[sortKey]) * factor);
    }
    const lightweight = notes.map((n) => {
      const preview =
        n.preview !== undefined
          ? n.preview
          : computeNotePreview(n.content, n.type);
      return {
        ...n,
        // Never ship megabytes of Lexical/Excalidraw JSON in list views.
        content: preview,
        preview,
      };
    });
    if (!search) return lightweight;
    const needle = search.toLowerCase();
    return lightweight.filter(
      (n) =>
        n.title.toLowerCase().includes(needle) ||
        n.preview.toLowerCase().includes(needle),
    );
  },
});

/** On-demand full export query (only called when user clicks Export in Settings). */
export const exportAll = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const notes = (
      await ctx.db
        .query("notes")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((n) => n.archivedAt === undefined);
    return await Promise.all(
      notes.map(async (n) => ({
        ...n,
        content: await readNoteContent(ctx, n),
      })),
    );
  },
});

export const byId = query({
  args: { id: v.id("notes") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      return null;
    }
    const content = await readNoteContent(ctx, note);
    return { ...note, content };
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
      if (
        !collection ||
        collection.userId !== userId ||
        collection.archivedAt !== undefined
      ) {
        throw appError(
          "NOT_FOUND",
          "That collection no longer exists. Refresh the page and try again.",
        );
      }
    }
    const now = Date.now();
    const fallbackTitle =
      noteType === "whiteboard" ? "Untitled whiteboard" : "Untitled note";
    const body = content ?? "";
    const preview = computeNotePreview(body, noteType);
    const id = await ctx.db.insert("notes", {
      userId,
      title: title?.trim() || fallbackTitle,
      content: "",
      preview,
      type: noteType,
      collectionId,
      createdAt: now,
      updatedAt: now,
    });
    if (body) {
      await writeNoteContent(ctx, userId, id, body, now);
    }
    await adjustUsageCounter(
      ctx,
      userId,
      noteType === "whiteboard" ? { whiteboards: 1 } : { notes: 1 },
    );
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
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw NOTE_NOT_FOUND();
    }
    const now = Date.now();
    const noteType = note.type ?? "note";
    const metaPatch: Record<string, unknown> = {};

    if (title !== undefined && title !== note.title) {
      metaPatch.title = title;
      metaPatch.updatedAt = now;
    }

    if (content !== undefined) {
      const prevContent = await readNoteContent(ctx, note);
      if (prevContent.trim().length > 0 && prevContent !== content) {
        const latestVersion = await ctx.db
          .query("noteVersions")
          .withIndex("by_noteId_createdAt", (q) => q.eq("noteId", id))
          .order("desc")
          .first();
        const elapsed = latestVersion
          ? now - latestVersion.createdAt
          : Infinity;
        const deltaChars = Math.abs(content.length - prevContent.length);
        const shouldSnapshot =
          !latestVersion ||
          elapsed >= AUTO_VERSION_MIN_INTERVAL_MS ||
          deltaChars >= AUTO_VERSION_SIGNIFICANT_DELTA_CHARS;
        if (shouldSnapshot && latestVersion?.content !== prevContent) {
          await recordNoteVersion(ctx, {
            userId,
            noteId: id,
            noteType,
            title: note.title,
            content: prevContent,
            reason: "auto",
            now,
          });
        }
      }

      await writeNoteContent(ctx, userId, id, content, now);
      const nextPreview = computeNotePreview(content, noteType);
      if (note.content !== "") {
        // Lazily clear legacy inline content so `notes` stays tiny.
        metaPatch.content = "";
      }
      if (note.preview !== nextPreview) {
        metaPatch.preview = nextPreview;
      }
      // Throttle `updatedAt` bumps on the metadata row to once per minute while
      // actively typing/drawing so Sidebar & NotesList do not re-run on every save.
      if (now - note.updatedAt >= 60_000) {
        metaPatch.updatedAt = now;
      }
    }

    if (Object.keys(metaPatch).length > 0) {
      await ctx.db.patch(id, metaPatch);
    }
    if (noteType === "note" && (title !== undefined || content !== undefined)) {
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
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw NOTE_NOT_FOUND();
    }
    await assertOwnsCollections(ctx, userId, collectionId, undefined);
    await ctx.db.patch(id, { collectionId, updatedAt: Date.now() });
  },
});

export const setStarred = mutation({
  args: { id: v.id("notes"), starred: v.boolean() },
  handler: async (ctx, { id, starred }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw NOTE_NOT_FOUND();
    }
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
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw NOTE_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
    await adjustUsageCounter(
      ctx,
      userId,
      note.type === "whiteboard" ? { whiteboards: -1 } : { notes: -1 },
    );
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "note",
      itemId: id,
    });
  },
});

export const removeMany = mutation({
  args: { ids: v.array(v.id("notes")) },
  handler: async (ctx, { ids }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const uniqueIds = Array.from(new Set(ids));
    const now = Date.now();
    let deletedCount = 0;
    let deletedNotes = 0;
    let deletedWhiteboards = 0;
    for (const id of uniqueIds) {
      const note = await ctx.db.get(id);
      if (!note || note.userId !== userId || note.archivedAt !== undefined) {
        continue;
      }
      await ctx.db.patch(id, { archivedAt: now });
      await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
        userId,
        itemType: "note",
        itemId: id,
      });
      if (note.type === "whiteboard") deletedWhiteboards += 1;
      else deletedNotes += 1;
      deletedCount += 1;
    }
    if (deletedNotes > 0 || deletedWhiteboards > 0) {
      await adjustUsageCounter(ctx, userId, {
        notes: -deletedNotes,
        whiteboards: -deletedWhiteboards,
      });
    }
    return { deletedCount };
  },
});

/**
 * One-time migration helper: moves legacy inline `notes.content` payloads into
 * `noteBodies` and populates `preview` + `usageCounters` so list queries stay tiny.
 */
export const migrateBodiesBatch = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("notes")
      .paginate({ numItems: 25, cursor: cursor ?? null });
    let migrated = 0;
    const touchedUsers = new Set<string>();
    for (const note of page.page) {
      touchedUsers.add(note.userId);
      if (note.content !== "" || note.preview === undefined) {
        const body = await readNoteContent(ctx, note);
        if (body) {
          await writeNoteContent(
            ctx,
            note.userId,
            note._id,
            body,
            note.updatedAt,
          );
        }
        await ctx.db.patch(note._id, {
          content: "",
          preview: computeNotePreview(body, note.type),
        });
        migrated += 1;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.notes.migrateBodiesBatch, {
        cursor: page.continueCursor,
      });
    }
    return { migrated, isDone: page.isDone, usersSeen: touchedUsers.size };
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

    const existingOwner = await ctx.db
      .query("noteImages")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .unique();
    if (existingOwner && existingOwner.userId !== userId) {
      throw appError("NOT_FOUND", "Uploaded image could not be found.");
    }

    const meta = await ctx.db.system.get(storageId);
    if (!meta) {
      throw appError("NOT_FOUND", "Uploaded image could not be found.");
    }
    // Allowlist raster image types only (blocks SVG XSS).
    if (!isAllowedRasterImageMime(meta.contentType)) {
      await ctx.storage.delete(storageId);
      if (existingOwner) await ctx.db.delete(existingOwner._id);
      throw appError(
        "INVALID_INPUT",
        "Only PNG, JPEG, WebP, GIF, or AVIF images can be added to notes.",
      );
    }
    if (meta.size > MAX_IMAGE_BYTES) {
      await ctx.storage.delete(storageId);
      if (existingOwner) await ctx.db.delete(existingOwner._id);
      throw appError("INVALID_INPUT", "Images must be 10 MB or smaller.");
    }
    const url = await ctx.storage.getUrl(storageId);
    if (!url) {
      throw appError("NOT_FOUND", "Uploaded image could not be found.");
    }
    if (!existingOwner) {
      await ctx.db.insert("noteImages", {
        storageId,
        userId,
        contentType: meta.contentType ?? "application/octet-stream",
        bytes: meta.size,
        createdAt: Date.now(),
      });
    }
    return url;
  },
});

export const saveAiInsight = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("notes"),
    mode: v.union(v.literal("summary"), v.literal("layman")),
    text: v.string(),
    model: v.string(),
  },
  handler: async (ctx, { userId, id, mode, text, model }) => {
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId || note.archivedAt !== undefined)
      return;
    const entry = { text, model, updatedAt: Date.now() };
    // Intentionally do not bump updatedAt so generating an AI insight
    // doesn't reorder the note under "Date modified".
    if (mode === "layman") {
      await ctx.db.patch(id, { aiLayman: entry });
    } else {
      await ctx.db.patch(id, { aiSummary: entry });
    }
  },
});

export const listVersions = query({
  args: { noteId: v.id("notes") },
  handler: async (ctx, { noteId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const note = await ctx.db.get(noteId);
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      return [];
    }
    const versions = await ctx.db
      .query("noteVersions")
      .withIndex("by_noteId_createdAt", (q) => q.eq("noteId", noteId))
      .order("desc")
      .take(MAX_VERSIONS_PER_NOTE);
    return versions.map((ver) => ({
      _id: ver._id,
      noteId: ver.noteId,
      title: ver.title,
      preview: ver.preview,
      wordCount: ver.wordCount,
      reason: ver.reason,
      createdAt: ver.createdAt,
    }));
  },
});

export const getVersion = query({
  args: { versionId: v.id("noteVersions") },
  handler: async (ctx, { versionId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const version = await ctx.db.get(versionId);
    if (!version || version.userId !== userId) return null;
    return version;
  },
});

export const saveVersionCheckpoint = mutation({
  args: {
    noteId: v.id("notes"),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
  },
  handler: async (ctx, { noteId, title, content }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(noteId);
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw NOTE_NOT_FOUND();
    }
    const now = Date.now();
    const noteType = note.type ?? "note";
    const resolvedTitle = title?.trim() || note.title;
    const resolvedContent =
      content !== undefined ? content : await readNoteContent(ctx, note);
    return await recordNoteVersion(ctx, {
      userId,
      noteId,
      noteType,
      title: resolvedTitle,
      content: resolvedContent,
      reason: "manual",
      now,
    });
  },
});

export const restoreVersion = mutation({
  args: {
    noteId: v.id("notes"),
    versionId: v.id("noteVersions"),
  },
  handler: async (ctx, { noteId, versionId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(noteId);
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw NOTE_NOT_FOUND();
    }
    const version = await ctx.db.get(versionId);
    if (!version || version.userId !== userId || version.noteId !== noteId) {
      throw appError("NOT_FOUND", "That version snapshot could not be found.");
    }

    const now = Date.now();
    const noteType = note.type ?? "note";
    const currentContent = await readNoteContent(ctx, note);

    // Save a safety snapshot of the current note before overwriting so
    // restoring any historical version is itself 100% reversible.
    if (currentContent !== version.content || note.title !== version.title) {
      await recordNoteVersion(ctx, {
        userId,
        noteId,
        noteType,
        title: note.title,
        content: currentContent,
        reason: "pre_restore",
        now,
      });
    }

    await writeNoteContent(ctx, userId, noteId, version.content, now + 1);
    const nextPreview = computeNotePreview(version.content, noteType);
    await ctx.db.patch(noteId, {
      title: version.title,
      content: "",
      preview: nextPreview,
      updatedAt: now + 1,
    });
    if (noteType === "note") {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedNote, {
        id: noteId,
      });
    }
    return {
      title: version.title,
      content: version.content,
      restoredAt: now + 1,
    };
  },
});
