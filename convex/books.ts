import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

const textEncoder = new TextEncoder();

function clampFiniteInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function clampFiniteFloat(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again.",
  );

const BOOK_NOT_FOUND = () =>
  appError("NOT_FOUND", "That book could not be found.");

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const books = (
      await ctx.db
        .query("books")
        .withIndex("by_user_updatedAt", (q) => q.eq("userId", userId))
        .order("desc")
        .collect()
    ).filter((b) => b.archivedAt === undefined);

    const results = await Promise.all(
      books.map(async (book) => {
        if (typeof book.highlightCount === "number") {
          return {
            ...book,
            highlightCount: Math.max(0, book.highlightCount),
          };
        }
        const hlRows = await ctx.db
          .query("bookHighlights")
          .withIndex("by_book", (q) => q.eq("bookId", book._id))
          .collect();
        return {
          ...book,
          highlightCount: hlRows.filter((h) => h.archivedAt === undefined)
            .length,
        };
      }),
    );

    return results;
  },
});

export const byId = query({
  args: { id: v.id("books") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const book = await ctx.db.get(id);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      return null;
    }

    // Prefer stored lightweight TOC so opening large books never reads all chapter bodies.
    if (book.toc && book.toc.length > 0) {
      return {
        ...book,
        toc: [...book.toc].sort((a, b) => a.index - b.index),
      };
    }

    const chapterDocs = await ctx.db
      .query("bookChapters")
      .withIndex("by_book_index", (q) => q.eq("bookId", id))
      .collect();

    return {
      ...book,
      toc: chapterDocs.map((c) => ({
        index: c.index,
        title: c.title,
      })),
    };
  },
});

export const getChapter = query({
  args: {
    bookId: v.id("books"),
    index: v.number(),
  },
  handler: async (ctx, { bookId, index }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    // Do NOT read the `books` doc here: every reading-progress / TTS-progress /
    // bookmark patch modifies `books`, which would invalidate this query and
    // force Convex to re-read the ~136 KB chapter doc hundreds of times.
    // Ownership is enforced directly on `bookChapters.userId`.
    const chapter = await ctx.db
      .query("bookChapters")
      .withIndex("by_book_index", (q) =>
        q.eq("bookId", bookId).eq("index", index),
      )
      .first();

    if (!chapter || chapter.userId !== userId) return null;
    return {
      index: chapter.index,
      title: chapter.title,
      html: chapter.html,
      plainText: chapter.plainText,
    };
  },
});

export const createBook = mutation({
  args: {
    title: v.string(),
    author: v.optional(v.string()),
    format: v.union(v.literal("epub"), v.literal("txt"), v.literal("md")),
    chapterCount: v.number(),
    totalChars: v.number(),
  },
  handler: async (ctx, { title, author, format, chapterCount, totalChars }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const now = Date.now();
    return await ctx.db.insert("books", {
      userId,
      title: title.trim() || "Untitled book",
      author: author?.trim() || undefined,
      format,
      chapterCount: Math.max(0, chapterCount),
      totalChars: Math.max(0, totalChars),
      highlightCount: 0,
      currentChapter: 0,
      currentScrollPct: 0,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const addChapter = mutation({
  args: {
    bookId: v.id("books"),
    index: v.number(),
    title: v.string(),
    html: v.string(),
    plainText: v.string(),
  },
  handler: async (ctx, { bookId, index, title, html, plainText }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(bookId);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    const cleanTitle = title.trim() || `Chapter ${index + 1}`;
    const safeIndex = clampFiniteInt(index, 0, Math.max(0, book.chapterCount));

    // Measure UTF-8 bytes so CJK/emoji text stays below Convex's 1 MiB document limit.
    const byteSize =
      textEncoder.encode(html).byteLength +
      textEncoder.encode(plainText).byteLength;
    if (byteSize > 850_000) {
      throw appError(
        "INVALID_INPUT",
        "A chapter exceeded the maximum supported size.",
      );
    }

    const existing = await ctx.db
      .query("bookChapters")
      .withIndex("by_book_index", (q) =>
        q.eq("bookId", bookId).eq("index", safeIndex),
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { title: cleanTitle, html, plainText });
    } else {
      await ctx.db.insert("bookChapters", {
        userId,
        bookId,
        index: safeIndex,
        title: cleanTitle,
        html,
        plainText,
      });
    }

    // Keep lightweight TOC synced on the book doc.
    const toc = (book.toc ?? []).filter((entry) => entry.index !== safeIndex);
    toc.push({ index: safeIndex, title: cleanTitle });
    toc.sort((a, b) => a.index - b.index);
    await ctx.db.patch(bookId, { toc });
  },
});

export const updateProgress = mutation({
  args: {
    id: v.id("books"),
    currentChapter: v.number(),
    currentScrollPct: v.number(),
  },
  handler: async (ctx, { id, currentChapter, currentScrollPct }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(id);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    const nextChapter = clampFiniteInt(
      currentChapter,
      0,
      Math.max(0, book.chapterCount - 1),
    );
    const nextScrollPct = clampFiniteFloat(currentScrollPct, 0, 1);
    if (
      book.currentChapter === nextChapter &&
      Math.round((book.currentScrollPct ?? 0) * 1000) ===
        Math.round(nextScrollPct * 1000)
    ) {
      return;
    }

    await ctx.db.patch(id, {
      currentChapter: nextChapter,
      currentScrollPct: nextScrollPct,
      updatedAt: Date.now(),
    });
  },
});

export const updateTtsProgress = mutation({
  args: {
    id: v.id("books"),
    chapterIndex: v.number(),
    paragraphIndex: v.number(),
    chunkIndex: v.number(),
  },
  handler: async (ctx, { id, chapterIndex, paragraphIndex, chunkIndex }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(id);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    const nextChapter = clampFiniteInt(
      chapterIndex,
      0,
      Math.max(0, book.chapterCount - 1),
    );
    const nextParagraph = clampFiniteInt(
      paragraphIndex,
      0,
      Number.MAX_SAFE_INTEGER,
    );
    const nextChunk = clampFiniteInt(chunkIndex, 0, Number.MAX_SAFE_INTEGER);
    if (
      book.ttsChapter === nextChapter &&
      book.ttsParagraph === nextParagraph &&
      book.ttsChunk === nextChunk
    ) {
      return;
    }

    await ctx.db.patch(id, {
      ttsChapter: nextChapter,
      ttsParagraph: nextParagraph,
      ttsChunk: nextChunk,
      ttsUpdatedAt: Date.now(),
    });
  },
});

export const clearTtsProgress = mutation({
  args: { id: v.id("books") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(id);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    await ctx.db.patch(id, {
      ttsChapter: undefined,
      ttsParagraph: undefined,
      ttsChunk: undefined,
      ttsUpdatedAt: undefined,
    });
  },
});

export const setBookmark = mutation({
  args: {
    id: v.id("books"),
    chapterIndex: v.number(),
    chapterTitle: v.string(),
    wordText: v.string(),
    snippet: v.string(),
    startOffset: v.number(),
    endOffset: v.number(),
    pageHint: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(args.id);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    await ctx.db.patch(args.id, {
      bookmark: {
        chapterIndex: Math.max(
          0,
          Math.min(
            Math.max(0, book.chapterCount - 1),
            Math.floor(args.chapterIndex),
          ),
        ),
        chapterTitle: args.chapterTitle.trim(),
        wordText: args.wordText.trim().slice(0, 120),
        snippet: args.snippet.trim().slice(0, 220),
        startOffset: Math.max(0, Math.floor(args.startOffset)),
        endOffset: Math.max(0, Math.floor(args.endOffset)),
        pageHint:
          args.pageHint !== undefined
            ? Math.max(1, Math.floor(args.pageHint))
            : undefined,
        updatedAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
  },
});

export const clearBookmark = mutation({
  args: { id: v.id("books") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(id);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    await ctx.db.patch(id, { bookmark: undefined });
  },
});

export const remove = mutation({
  args: { id: v.id("books") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(id);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    // Soft-archive the book so chapters and highlights remain intact for restore.
    await ctx.db.patch(id, { archivedAt: Date.now() });
  },
});

export const deleteBookChildrenBatch = internalMutation({
  args: { bookId: v.id("books") },
  handler: async (ctx, { bookId }) => {
    const chapters = await ctx.db
      .query("bookChapters")
      .withIndex("by_book", (q) => q.eq("bookId", bookId))
      .take(10);
    for (const ch of chapters) await ctx.db.delete(ch._id);

    const highlights = await ctx.db
      .query("bookHighlights")
      .withIndex("by_book", (q) => q.eq("bookId", bookId))
      .take(100);
    for (const hl of highlights) await ctx.db.delete(hl._id);

    if (chapters.length === 10 || highlights.length === 100) {
      await ctx.scheduler.runAfter(0, internal.books.deleteBookChildrenBatch, {
        bookId,
      });
    }
  },
});

export const listHighlights = query({
  args: { bookId: v.id("books") },
  handler: async (ctx, { bookId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // Enforce ownership directly on `bookHighlights.userId` instead of reading
    // `books`, so reading/TTS progress patches never invalidate highlights.
    const rows = (
      await ctx.db
        .query("bookHighlights")
        .withIndex("by_book", (q) => q.eq("bookId", bookId))
        .collect()
    ).filter((h) => h.userId === userId && h.archivedAt === undefined);

    rows.sort((a, b) => {
      if (a.chapterIndex !== b.chapterIndex) {
        return a.chapterIndex - b.chapterIndex;
      }
      if (a.startOffset !== b.startOffset) {
        return a.startOffset - b.startOffset;
      }
      return a.createdAt - b.createdAt;
    });

    return rows;
  },
});

export const listAllHighlights = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const [rawBooks, highlights] = await Promise.all([
      ctx.db
        .query("books")
        .withIndex("by_user_updatedAt", (q) => q.eq("userId", userId))
        .order("desc")
        .collect(),
      ctx.db
        .query("bookHighlights")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    ]);

    const books = rawBooks.filter((b) => b.archivedAt === undefined);
    const bookMap = new Map(books.map((b) => [b._id, b]));
    return highlights
      .filter((h) => h.archivedAt === undefined && bookMap.has(h.bookId))
      .map((h) => ({
        ...h,
        bookTitle: bookMap.get(h.bookId)?.title ?? "Book",
        bookAuthor: bookMap.get(h.bookId)?.author,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const addHighlight = mutation({
  args: {
    bookId: v.id("books"),
    chapterIndex: v.number(),
    chapterTitle: v.string(),
    text: v.string(),
    startOffset: v.number(),
    endOffset: v.number(),
    color: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const book = await ctx.db.get(args.bookId);
    if (!book || book.userId !== userId || book.archivedAt !== undefined) {
      throw BOOK_NOT_FOUND();
    }

    const text = args.text.trim();
    if (!text) {
      throw appError("INVALID_INPUT", "Select some text to highlight.");
    }

    const id = await ctx.db.insert("bookHighlights", {
      userId,
      bookId: args.bookId,
      chapterIndex: args.chapterIndex,
      chapterTitle: args.chapterTitle,
      text,
      startOffset: Math.max(0, Math.floor(args.startOffset)),
      endOffset: Math.max(0, Math.floor(args.endOffset)),
      color: args.color,
      note: args.note?.trim() || undefined,
      createdAt: Date.now(),
    });
    if (typeof book.highlightCount === "number") {
      await ctx.db.patch(book._id, {
        highlightCount: book.highlightCount + 1,
      });
    } else {
      const allHls = await ctx.db
        .query("bookHighlights")
        .withIndex("by_book", (q) => q.eq("bookId", book._id))
        .collect();
      await ctx.db.patch(book._id, {
        highlightCount: allHls.filter((h) => h.archivedAt === undefined).length,
      });
    }
    return id;
  },
});

export const updateHighlightNote = mutation({
  args: {
    id: v.id("bookHighlights"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { id, note }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const hl = await ctx.db.get(id);
    if (!hl || hl.userId !== userId || hl.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "That highlight could not be found.");
    }
    await ctx.db.patch(id, { note: note?.trim() || undefined });
  },
});

export const updateHighlightColor = mutation({
  args: {
    id: v.id("bookHighlights"),
    color: v.string(),
  },
  handler: async (ctx, { id, color }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const hl = await ctx.db.get(id);
    if (!hl || hl.userId !== userId || hl.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "That highlight could not be found.");
    }
    await ctx.db.patch(id, { color });
  },
});

export const removeHighlight = mutation({
  args: { id: v.id("bookHighlights") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const hl = await ctx.db.get(id);
    if (!hl || hl.userId !== userId || hl.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "That highlight could not be found.");
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
    const book = await ctx.db.get(hl.bookId);
    if (book && book.userId === userId) {
      if (typeof book.highlightCount === "number") {
        await ctx.db.patch(book._id, {
          highlightCount: Math.max(0, book.highlightCount - 1),
        });
      } else {
        const allHls = await ctx.db
          .query("bookHighlights")
          .withIndex("by_book", (q) => q.eq("bookId", book._id))
          .collect();
        await ctx.db.patch(book._id, {
          highlightCount: allHls.filter((h) => h.archivedAt === undefined)
            .length,
        });
      }
    }
  },
});
