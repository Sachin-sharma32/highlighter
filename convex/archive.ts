import { v } from "convex/values";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import type { Id } from "./_generated/dataModel";
import { appError } from "./errors";
import {
  adjustUsageCounter,
  assertCanCreateHighlight,
  assertCanCreateNote,
} from "./plan";
import { computeNotePreview, deleteNoteBody } from "./noteBodyHelpers";
import { normalizeHighlightCollections } from "./validators";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_ARCHIVE_RETENTION_DAYS = 30 as const;
export const MIN_ARCHIVE_RETENTION_DAYS = 30;

export type ArchiveRetentionDays = 30 | 60;

export type ArchiveEntityType =
  | "notes"
  | "highlights"
  | "collections"
  | "todos"
  | "books"
  | "bookHighlights"
  | "flashcardDecks"
  | "flashcardNotes";

export type ArchiveItemKind =
  | "note"
  | "whiteboard"
  | "highlight"
  | "youtube"
  | "collection"
  | "todo"
  | "book"
  | "bookHighlight"
  | "flashcardDeck"
  | "flashcardNote";

const entityTypeValidator = v.union(
  v.literal("notes"),
  v.literal("highlights"),
  v.literal("collections"),
  v.literal("todos"),
  v.literal("books"),
  v.literal("bookHighlights"),
  v.literal("flashcardDecks"),
  v.literal("flashcardNotes"),
);

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again to continue.",
  );

const ITEM_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "That archived item no longer exists. Refresh and try again.",
  );

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\{\{c\d+::(.*?)(?:::(.*?))?\}\}/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export async function getUserArchiveRetentionDays(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<ArchiveRetentionDays> {
  const settings = await ctx.db
    .query("settings")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return settings?.archiveRetentionDays === 60 ? 60 : 30;
}

export const getSettings = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { retentionDays: DEFAULT_ARCHIVE_RETENTION_DAYS };
    const retentionDays = await getUserArchiveRetentionDays(ctx, userId);
    return { retentionDays };
  },
});

export const setRetentionDays = mutation({
  args: {
    retentionDays: v.union(v.literal(30), v.literal(60)),
  },
  handler: async (ctx, { retentionDays }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        archiveRetentionDays: retentionDays,
      });
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        archiveRetentionDays: retentionDays,
      });
    }
    return { retentionDays };
  },
});

export const count = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { total: 0 };

    const [
      notes,
      highlights,
      collections,
      todos,
      books,
      bookHighlights,
      flashcardDecks,
      flashcardNotes,
    ] = await Promise.all([
      ctx.db
        .query("notes")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("highlights")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("collections")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("todos")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("books")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("bookHighlights")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("flashcardDecks")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("flashcardNotes")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
    ]);

    return {
      total:
        notes.length +
        highlights.length +
        collections.length +
        todos.length +
        books.length +
        bookHighlights.length +
        flashcardDecks.length +
        flashcardNotes.length,
    };
  },
});

export type ArchivedListItem = {
  id: string;
  entityType: ArchiveEntityType;
  kind: ArchiveItemKind;
  title: string;
  preview?: string;
  meta?: string;
  color?: string;
  archivedAt: number;
  expiresAt: number;
};

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        retentionDays: DEFAULT_ARCHIVE_RETENTION_DAYS as ArchiveRetentionDays,
        items: [] as ArchivedListItem[],
      };
    }

    const [
      retentionDays,
      notes,
      highlights,
      collections,
      todos,
      books,
      bookHighlights,
      flashcardDecks,
      flashcardNotes,
    ] = await Promise.all([
      getUserArchiveRetentionDays(ctx, userId),
      ctx.db
        .query("notes")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("highlights")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("collections")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("todos")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("books")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("bookHighlights")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("flashcardDecks")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
      ctx.db
        .query("flashcardNotes")
        .withIndex("by_user_archivedAt", (q) =>
          q.eq("userId", userId).gt("archivedAt", 0),
        )
        .collect(),
    ]);

    const retentionMs = retentionDays * DAY_MS;
    const items: ArchivedListItem[] = [];

    for (const n of notes) {
      if (typeof n.archivedAt !== "number") continue;
      const isWhiteboard = n.type === "whiteboard";
      const preview = isWhiteboard
        ? "Excalidraw canvas"
        : (n.preview !== undefined
            ? n.preview
            : computeNotePreview(n.content, n.type)
          ).slice(0, 180) || undefined;
      items.push({
        id: n._id,
        entityType: "notes",
        kind: isWhiteboard ? "whiteboard" : "note",
        title:
          n.title?.trim() ||
          (isWhiteboard ? "Untitled whiteboard" : "Untitled note"),
        preview,
        archivedAt: n.archivedAt,
        expiresAt: n.archivedAt + retentionMs,
      });
    }

    for (const h of highlights) {
      if (typeof h.archivedAt !== "number") continue;
      const isYoutube = h.sourceType === "youtube";
      const domain = hostnameOf(h.url);
      const tagSummary =
        h.tags.length > 0
          ? ` · ${h.tags
              .slice(0, 3)
              .map((t) => `#${t}`)
              .join(" ")}`
          : "";
      items.push({
        id: h._id,
        entityType: "highlights",
        kind: isYoutube ? "youtube" : "highlight",
        title: h.title || domain,
        preview: (h.text || h.note || "").slice(0, 180) || undefined,
        meta: `${isYoutube ? h.youtubeChannelTitle || "YouTube" : domain}${tagSummary}`,
        color: h.color,
        archivedAt: h.archivedAt,
        expiresAt: h.archivedAt + retentionMs,
      });
    }

    for (const col of collections) {
      if (typeof col.archivedAt !== "number") continue;
      const hlCount = col.archivedHighlightIds?.length ?? 0;
      const noteCount = col.archivedNoteIds?.length ?? 0;
      const parts: string[] = [];
      if (hlCount > 0) {
        parts.push(`${hlCount} highlight${hlCount === 1 ? "" : "s"}`);
      }
      if (noteCount > 0) {
        parts.push(`${noteCount} note${noteCount === 1 ? "" : "s"}`);
      }
      items.push({
        id: col._id,
        entityType: "collections",
        kind: "collection",
        title: col.name,
        meta: parts.length > 0 ? `Had ${parts.join(", ")}` : "Empty collection",
        archivedAt: col.archivedAt,
        expiresAt: col.archivedAt + retentionMs,
      });
    }

    for (const t of todos) {
      if (typeof t.archivedAt !== "number") continue;
      const metaParts: string[] = [];
      if (t.done) metaParts.push("Completed");
      if (t.recurrence) metaParts.push(`Repeats ${t.recurrence}`);
      if (t.link) metaParts.push(t.linkTitle || hostnameOf(t.link));
      items.push({
        id: t._id,
        entityType: "todos",
        kind: "todo",
        title: t.text,
        meta: metaParts.length > 0 ? metaParts.join(" · ") : undefined,
        archivedAt: t.archivedAt,
        expiresAt: t.archivedAt + retentionMs,
      });
    }

    for (const b of books) {
      if (typeof b.archivedAt !== "number") continue;
      const metaParts = [b.format.toUpperCase()];
      if (b.author) metaParts.unshift(b.author);
      if (b.chapterCount > 0) {
        metaParts.push(
          `${b.chapterCount} chapter${b.chapterCount === 1 ? "" : "s"}`,
        );
      }
      items.push({
        id: b._id,
        entityType: "books",
        kind: "book",
        title: b.title,
        meta: metaParts.join(" · "),
        archivedAt: b.archivedAt,
        expiresAt: b.archivedAt + retentionMs,
      });
    }

    // Hydrate book titles for archived individual book highlights
    const bookCache = new Map<string, string>();
    for (const bh of bookHighlights) {
      if (typeof bh.archivedAt !== "number") continue;
      let bookTitle = bookCache.get(bh.bookId);
      if (bookTitle === undefined) {
        const bookDoc = await ctx.db.get(bh.bookId);
        bookTitle = bookDoc?.title ?? "Book";
        bookCache.set(bh.bookId, bookTitle);
      }
      items.push({
        id: bh._id,
        entityType: "bookHighlights",
        kind: "bookHighlight",
        title: bookTitle,
        preview: bh.text.slice(0, 180),
        meta: bh.chapterTitle || `Chapter ${bh.chapterIndex + 1}`,
        color: bh.color,
        archivedAt: bh.archivedAt,
        expiresAt: bh.archivedAt + retentionMs,
      });
    }

    for (const deck of flashcardDecks) {
      if (typeof deck.archivedAt !== "number") continue;
      const cards = await ctx.db
        .query("flashcards")
        .withIndex("by_deck", (q) => q.eq("deckId", deck._id))
        .collect();
      const activeInDeck = cards.filter((c) => !c.archivedAt).length;
      items.push({
        id: deck._id,
        entityType: "flashcardDecks",
        kind: "flashcardDeck",
        title: deck.name,
        preview: deck.description,
        meta: `${activeInDeck} card${activeInDeck === 1 ? "" : "s"}`,
        archivedAt: deck.archivedAt,
        expiresAt: deck.archivedAt + retentionMs,
      });
    }

    const deckNameCache = new Map<string, string>();
    for (const fn of flashcardNotes) {
      if (typeof fn.archivedAt !== "number") continue;
      const firstCard = await ctx.db
        .query("flashcards")
        .withIndex("by_note", (q) => q.eq("noteId", fn._id))
        .first();
      let deckName: string | undefined;
      if (firstCard) {
        deckName = deckNameCache.get(firstCard.deckId);
        if (deckName === undefined) {
          const deckDoc = await ctx.db.get(firstCard.deckId);
          deckName = deckDoc?.name ?? "Flashcard deck";
          deckNameCache.set(firstCard.deckId, deckName);
        }
      }
      const front = stripHtml(fn.fields[0] ?? "") || "Flashcard";
      const back = stripHtml(fn.fields[1] ?? "");
      items.push({
        id: fn._id,
        entityType: "flashcardNotes",
        kind: "flashcardNote",
        title: front.slice(0, 140),
        preview: back ? back.slice(0, 160) : undefined,
        meta: deckName,
        archivedAt: fn.archivedAt,
        expiresAt: fn.archivedAt + retentionMs,
      });
    }

    items.sort((a, b) => b.archivedAt - a.archivedAt);
    return { retentionDays, items };
  },
});

async function restoreOneItem(
  ctx: MutationCtx,
  userId: Id<"users">,
  entityType: ArchiveEntityType,
  rawId: string,
): Promise<{ restored: boolean; restoredParent?: boolean }> {
  if (entityType === "highlights") {
    const id = rawId as Id<"highlights">;
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    await assertCanCreateHighlight(ctx, userId);

    // Filter out any collection references that are missing or still archived.
    const candidateColIds = new Set<Id<"collections">>();
    if (h.collectionId) candidateColIds.add(h.collectionId);
    if (h.collectionIds) {
      for (const cid of h.collectionIds) candidateColIds.add(cid);
    }
    const validColIds: Id<"collections">[] = [];
    for (const cid of candidateColIds) {
      const col = await ctx.db.get(cid);
      if (col && col.userId === userId && col.archivedAt === undefined) {
        validColIds.push(cid);
      }
    }
    const normalized = normalizeHighlightCollections(undefined, validColIds);
    await ctx.db.patch(id, {
      archivedAt: undefined,
      collectionId: normalized.collectionId,
      collectionIds: normalized.collectionIds,
    });
    await adjustUsageCounter(ctx, userId, { highlights: 1 });
    await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, { id });
    return { restored: true };
  }

  if (entityType === "notes") {
    const id = rawId as Id<"notes">;
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId || note.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    const noteType = note.type ?? "note";
    await assertCanCreateNote(ctx, userId, noteType);

    let nextCollectionId = note.collectionId;
    if (nextCollectionId) {
      const col = await ctx.db.get(nextCollectionId);
      if (!col || col.userId !== userId || col.archivedAt !== undefined) {
        nextCollectionId = undefined;
      }
    }
    await ctx.db.patch(id, {
      archivedAt: undefined,
      collectionId: nextCollectionId,
    });
    await adjustUsageCounter(
      ctx,
      userId,
      noteType === "whiteboard" ? { whiteboards: 1 } : { notes: 1 },
    );
    if (noteType === "note") {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedNote, { id });
    }
    return { restored: true };
  }

  if (entityType === "collections") {
    const id = rawId as Id<"collections">;
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId || col.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    const memberHighlightIds = col.archivedHighlightIds ?? [];
    const memberNoteIds = col.archivedNoteIds ?? [];
    await ctx.db.patch(id, {
      archivedAt: undefined,
      archivedHighlightIds: undefined,
      archivedNoteIds: undefined,
    });

    // Re-attach highlights that are still active without clobbering newer collections.
    for (const hid of memberHighlightIds) {
      const h = await ctx.db.get(hid);
      if (!h || h.userId !== userId || h.archivedAt !== undefined) continue;
      const existingIds = Array.from(
        new Set([
          ...(h.collectionIds ?? []),
          ...(h.collectionId ? [h.collectionId] : []),
          id,
        ]),
      );
      const cols = normalizeHighlightCollections(undefined, existingIds);
      await ctx.db.patch(hid, {
        collectionId: cols.collectionId,
        collectionIds: cols.collectionIds,
      });
    }

    // Re-attach notes that are still active and uncollected.
    for (const nid of memberNoteIds) {
      const n = await ctx.db.get(nid);
      if (!n || n.userId !== userId || n.archivedAt !== undefined) continue;
      if (!n.collectionId) {
        await ctx.db.patch(nid, { collectionId: id });
      }
    }
    return { restored: true };
  }

  if (entityType === "todos") {
    const id = rawId as Id<"todos">;
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId || todo.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: undefined });
    return { restored: true };
  }

  if (entityType === "books") {
    const id = rawId as Id<"books">;
    const book = await ctx.db.get(id);
    if (!book || book.userId !== userId || book.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: undefined });
    return { restored: true };
  }

  if (entityType === "bookHighlights") {
    const id = rawId as Id<"bookHighlights">;
    const hl = await ctx.db.get(id);
    if (!hl || hl.userId !== userId || hl.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    const book = await ctx.db.get(hl.bookId);
    if (!book || book.userId !== userId) {
      throw appError(
        "NOT_FOUND",
        "The book for this highlight was permanently deleted, so it can no longer be restored.",
      );
    }
    let restoredParent = false;
    if (book.archivedAt !== undefined) {
      await ctx.db.patch(book._id, { archivedAt: undefined });
      restoredParent = true;
    }
    await ctx.db.patch(id, { archivedAt: undefined });
    if (typeof book.highlightCount === "number") {
      await ctx.db.patch(book._id, { highlightCount: book.highlightCount + 1 });
    }
    return { restored: true, restoredParent };
  }

  if (entityType === "flashcardDecks") {
    const id = rawId as Id<"flashcardDecks">;
    const deck = await ctx.db.get(id);
    if (!deck || deck.userId !== userId || deck.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: undefined });
    return { restored: true };
  }

  if (entityType === "flashcardNotes") {
    const id = rawId as Id<"flashcardNotes">;
    const fn = await ctx.db.get(id);
    if (!fn || fn.userId !== userId || fn.archivedAt === undefined) {
      throw ITEM_NOT_FOUND();
    }
    const cards = await ctx.db
      .query("flashcards")
      .withIndex("by_note", (q) => q.eq("noteId", id))
      .collect();
    let restoredParent = false;
    const checkedDecks = new Set<string>();
    for (const c of cards) {
      if (!checkedDecks.has(c.deckId)) {
        checkedDecks.add(c.deckId);
        const deck = await ctx.db.get(c.deckId);
        if (!deck || deck.userId !== userId) {
          throw appError(
            "NOT_FOUND",
            "The deck for this flashcard was permanently deleted, so it can no longer be restored.",
          );
        }
        if (deck.archivedAt !== undefined) {
          await ctx.db.patch(deck._id, { archivedAt: undefined });
          restoredParent = true;
        }
      }
      await ctx.db.patch(c._id, { archivedAt: undefined });
    }
    await ctx.db.patch(id, { archivedAt: undefined });
    return { restored: true, restoredParent };
  }

  throw ITEM_NOT_FOUND();
}

async function permanentlyDeleteOneItem(
  ctx: MutationCtx,
  userId: Id<"users">,
  entityType: ArchiveEntityType,
  rawId: string,
): Promise<boolean> {
  if (entityType === "highlights") {
    const id = rawId as Id<"highlights">;
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt === undefined) return false;
    await ctx.db.delete(id);
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "highlight",
      itemId: id,
    });
    return true;
  }

  if (entityType === "notes") {
    const id = rawId as Id<"notes">;
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId || n.archivedAt === undefined) return false;
    await deleteNoteBody(ctx, id);
    await ctx.db.delete(id);
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "note",
      itemId: id,
    });
    return true;
  }

  if (entityType === "collections") {
    const id = rawId as Id<"collections">;
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId || col.archivedAt === undefined) {
      return false;
    }
    await ctx.db.delete(id);
    return true;
  }

  if (entityType === "todos") {
    const id = rawId as Id<"todos">;
    const t = await ctx.db.get(id);
    if (!t || t.userId !== userId || t.archivedAt === undefined) return false;
    await ctx.db.delete(id);
    return true;
  }

  if (entityType === "books") {
    const id = rawId as Id<"books">;
    const b = await ctx.db.get(id);
    if (!b || b.userId !== userId || b.archivedAt === undefined) return false;
    await ctx.db.delete(id);
    await ctx.scheduler.runAfter(0, internal.books.deleteBookChildrenBatch, {
      bookId: id,
    });
    return true;
  }

  if (entityType === "bookHighlights") {
    const id = rawId as Id<"bookHighlights">;
    const hl = await ctx.db.get(id);
    if (!hl || hl.userId !== userId || hl.archivedAt === undefined)
      return false;
    await ctx.db.delete(id);
    return true;
  }

  if (entityType === "flashcardDecks") {
    const id = rawId as Id<"flashcardDecks">;
    const deck = await ctx.db.get(id);
    if (!deck || deck.userId !== userId || deck.archivedAt === undefined) {
      return false;
    }
    await ctx.db.delete(id);
    await ctx.scheduler.runAfter(
      0,
      internal.flashcards.deleteDeckChildrenBatch,
      { userId, deckId: id },
    );
    return true;
  }

  if (entityType === "flashcardNotes") {
    const id = rawId as Id<"flashcardNotes">;
    const fn = await ctx.db.get(id);
    if (!fn || fn.userId !== userId || fn.archivedAt === undefined)
      return false;
    const cards = await ctx.db
      .query("flashcards")
      .withIndex("by_note", (q) => q.eq("noteId", id))
      .collect();
    for (const c of cards) {
      const logs = await ctx.db
        .query("flashcardRevlogs")
        .withIndex("by_card", (q) => q.eq("cardId", c._id))
        .collect();
      for (const rl of logs) await ctx.db.delete(rl._id);
      await ctx.db.delete(c._id);
    }
    await ctx.db.delete(id);
    return true;
  }

  return false;
}

export const restore = mutation({
  args: {
    entityType: entityTypeValidator,
    id: v.string(),
  },
  handler: async (ctx, { entityType, id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    return await restoreOneItem(ctx, userId, entityType, id);
  },
});

export const restoreMany = mutation({
  args: {
    items: v.array(
      v.object({
        entityType: entityTypeValidator,
        id: v.string(),
      }),
    ),
  },
  handler: async (ctx, { items }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    let restoredCount = 0;
    for (const item of items.slice(0, 100)) {
      await restoreOneItem(ctx, userId, item.entityType, item.id);
      restoredCount += 1;
    }
    return { restoredCount };
  },
});

export const deletePermanently = mutation({
  args: {
    entityType: entityTypeValidator,
    id: v.string(),
  },
  handler: async (ctx, { entityType, id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const deleted = await permanentlyDeleteOneItem(ctx, userId, entityType, id);
    if (!deleted) throw ITEM_NOT_FOUND();
    return { deleted: true };
  },
});

export const deletePermanentlyMany = mutation({
  args: {
    items: v.array(
      v.object({
        entityType: entityTypeValidator,
        id: v.string(),
      }),
    ),
  },
  handler: async (ctx, { items }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    let deletedCount = 0;
    for (const item of items.slice(0, 100)) {
      const ok = await permanentlyDeleteOneItem(
        ctx,
        userId,
        item.entityType,
        item.id,
      );
      if (ok) deletedCount += 1;
    }
    return { deletedCount };
  },
});

async function emptyArchiveBatch(
  ctx: MutationCtx,
  userId: Id<"users">,
  perTableLimit = 40,
): Promise<{ deletedCount: number; hasMore: boolean }> {
  const tables: ArchiveEntityType[] = [
    "highlights",
    "notes",
    "collections",
    "todos",
    "books",
    "bookHighlights",
    "flashcardDecks",
    "flashcardNotes",
  ];
  let deletedCount = 0;
  let hasMore = false;

  for (const table of tables) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_user_archivedAt", (q) =>
        q.eq("userId", userId).gt("archivedAt", 0),
      )
      .take(perTableLimit);
    if (rows.length === perTableLimit) hasMore = true;
    for (const row of rows) {
      const ok = await permanentlyDeleteOneItem(ctx, userId, table, row._id);
      if (ok) deletedCount += 1;
    }
  }

  return { deletedCount, hasMore };
}

export const emptyArchive = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const { deletedCount, hasMore } = await emptyArchiveBatch(ctx, userId, 40);
    if (hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.archive.emptyArchiveForUserBatch,
        { userId },
      );
    }
    return { deletedCount, continuingInBackground: hasMore };
  },
});

export const emptyArchiveForUserBatch = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const { hasMore } = await emptyArchiveBatch(ctx, userId, 40);
    if (hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.archive.emptyArchiveForUserBatch,
        { userId },
      );
    }
  },
});

/**
 * Scheduled cron job: permanently removes archived items that have exceeded
 * each user's configured archive retention window (30 days default, or 60 days).
 */
export const purgeExpiredArchive = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const maxCutoff = now - MIN_ARCHIVE_RETENTION_DAYS * DAY_MS;
    const retentionCache = new Map<Id<"users">, ArchiveRetentionDays>();

    const getRetention = async (
      userId: Id<"users">,
    ): Promise<ArchiveRetentionDays> => {
      const cached = retentionCache.get(userId);
      if (cached !== undefined) return cached;
      const days = await getUserArchiveRetentionDays(ctx, userId);
      retentionCache.set(userId, days);
      return days;
    };

    const tables: ArchiveEntityType[] = [
      "highlights",
      "notes",
      "collections",
      "todos",
      "books",
      "bookHighlights",
      "flashcardDecks",
      "flashcardNotes",
    ];

    const SCAN_LIMIT = 80;
    const DELETE_LIMIT_PER_TABLE = 40;
    let totalPurged = 0;
    let shouldContinue = false;

    for (const table of tables) {
      const candidates = await ctx.db
        .query(table)
        .withIndex("by_archivedAt", (q) =>
          q.gt("archivedAt", 0).lte("archivedAt", maxCutoff),
        )
        .order("asc")
        .take(SCAN_LIMIT);

      let purgedInTable = 0;
      for (const doc of candidates) {
        if (typeof doc.archivedAt !== "number") continue;
        const retentionDays = await getRetention(doc.userId);
        const userCutoff = now - retentionDays * DAY_MS;
        if (doc.archivedAt > userCutoff) continue;

        const ok = await permanentlyDeleteOneItem(
          ctx,
          doc.userId,
          table,
          doc._id,
        );
        if (ok) {
          purgedInTable += 1;
          totalPurged += 1;
        }
        if (purgedInTable >= DELETE_LIMIT_PER_TABLE) {
          shouldContinue = true;
          break;
        }
      }
    }

    if (shouldContinue) {
      await ctx.scheduler.runAfter(0, internal.archive.purgeExpiredArchive, {});
    }

    return { totalPurged, continuing: shouldContinue };
  },
});
