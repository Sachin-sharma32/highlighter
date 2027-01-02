import { v } from "convex/values";
import { action, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { normalizeHistory, runAiChat } from "./ai";
import {
  ensureBuiltinNotetype,
  extractClozeOrdinals,
  generateGuid,
} from "./mcpFlashcards";
import {
  adjustUsageCounter,
  assertCanCreateHighlight,
  assertCanCreateNote,
  getUserPlan,
  getUsageBreakdown,
  FREE_USAGE_LIMIT,
} from "./plan";
import {
  computeNotePreview,
  readNoteContent,
  writeNoteContent,
} from "./noteBodyHelpers";
import { appError } from "./errors";
import {
  assertOwnsCollections,
  assertSafeHttpUrl,
  assertValidClip,
  normalizeHighlightCollections,
  sha256Hex,
} from "./validators";
import { nextRecurringDueAt } from "./todoHelpers";

const colorValidator = v.string();
const sourceTypeValidator = v.optional(
  v.union(v.literal("web"), v.literal("youtube")),
);

const INVALID_SESSION = () =>
  appError(
    "INVALID_EXTENSION_SESSION",
    "Your extension session is no longer valid. Please reconnect from the extension popup.",
  );

const HIGHLIGHT_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "We couldn’t find that highlight — it may have already been deleted.",
  );

async function findExtensionSession(
  ctx: QueryCtx | MutationCtx,
  token: string,
) {
  const tokenHash = await sha256Hex(token);
  const hashed = await ctx.db
    .query("extensionSessions")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  if (hashed) return hashed;
  // Backward-compatible fallback for legacy plaintext sessions created prior to hashing.
  return await ctx.db
    .query("extensionSessions")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();
}

async function userIdFromToken(
  ctx: QueryCtx | MutationCtx,
  token: string,
): Promise<Id<"users"> | null> {
  const session = await findExtensionSession(ctx, token);
  if (!session) return null;
  if (session.expiresAt && session.expiresAt < Date.now()) return null;
  return session.userId;
}

export const listByUrl = query({
  args: { token: v.string(), url: v.string() },
  handler: async (ctx, { token, url }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return [];
    const rows = await ctx.db
      .query("highlights")
      .withIndex("by_user_url", (q) => q.eq("userId", userId).eq("url", url))
      .order("desc")
      .collect();
    return rows.filter((h) => h.archivedAt === undefined);
  },
});

export const listAll = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return [];
    const rows = await ctx.db
      .query("highlights")
      .withIndex("by_user_createdAt", (q) => q.eq("userId", userId))
      .order("desc")
      .collect();
    return rows.filter((h) => h.archivedAt === undefined);
  },
});

export const listCollections = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return [];
    const cols = await ctx.db
      .query("collections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("asc")
      .collect();
    return cols.filter((c) => c.archivedAt === undefined);
  },
});

export const getColors = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return null;
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    return settings?.highlightColors ?? null;
  },
});

export const createCollection = mutation({
  args: { token: v.string(), name: v.string() },
  handler: async (ctx, { token, name }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    return await ctx.db.insert("collections", {
      userId,
      name: name.trim(),
      createdAt: Date.now(),
    });
  },
});

export const usage = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId)
      return { plan: "free" as const, count: 0, limit: FREE_USAGE_LIMIT };
    const plan = await getUserPlan(ctx, userId);
    const breakdown = await getUsageBreakdown(ctx, userId);
    return { plan, count: breakdown.units, limit: FREE_USAGE_LIMIT };
  },
});

export const create = mutation({
  args: {
    token: v.string(),
    url: v.string(),
    title: v.string(),
    author: v.optional(v.string()),
    text: v.string(),
    textContext: v.optional(v.string()),
    anchorPrefix: v.optional(v.string()),
    anchorSuffix: v.optional(v.string()),
    anchorStart: v.optional(v.number()),
    anchorEnd: v.optional(v.number()),
    color: colorValidator,
    note: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    collectionIds: v.optional(v.array(v.id("collections"))),
    tags: v.optional(v.array(v.string())),
    sourceType: sourceTypeValidator,
    youtubeVideoId: v.optional(v.string()),
    clipStart: v.optional(v.number()),
    clipEnd: v.optional(v.number()),
    youtubeChannelTitle: v.optional(v.string()),
    transcript: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { token, tags, collectionId, collectionIds, url, ...data },
  ) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    await assertCanCreateHighlight(ctx, userId);
    assertValidClip(data);
    const safeUrl = assertSafeHttpUrl(url, "Highlight URL");
    await assertOwnsCollections(ctx, userId, collectionId, collectionIds);
    const cols = normalizeHighlightCollections(collectionId, collectionIds);
    const id = await ctx.db.insert("highlights", {
      ...data,
      url: safeUrl,
      userId,
      tags: tags ?? [],
      collectionId: cols.collectionId,
      collectionIds: cols.collectionIds,
      createdAt: Date.now(),
    });
    await adjustUsageCounter(ctx, userId, { highlights: 1 });
    await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, { id });
    return id;
  },
});

export const update = mutation({
  args: {
    token: v.string(),
    id: v.id("highlights"),
    color: v.optional(colorValidator),
    note: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    collectionId: v.optional(v.union(v.id("collections"), v.null())),
    collectionIds: v.optional(v.array(v.id("collections"))),
  },
  handler: async (
    ctx,
    { token, id, collectionId, collectionIds, ...patch },
  ) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) {
      throw HIGHLIGHT_NOT_FOUND();
    }
    await assertOwnsCollections(ctx, userId, collectionId, collectionIds);
    const finalPatch: Record<string, unknown> = { ...patch };
    if (collectionId !== undefined || collectionIds !== undefined) {
      const cols = normalizeHighlightCollections(collectionId, collectionIds);
      finalPatch.collectionId = cols.collectionId;
      finalPatch.collectionIds = cols.collectionIds;
    }
    await ctx.db.patch(id, finalPatch);
    if (patch.note !== undefined || patch.tags !== undefined) {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, {
        id,
      });
    }
  },
});

export const remove = mutation({
  args: { token: v.string(), id: v.id("highlights") },
  handler: async (ctx, { token, id }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) {
      throw HIGHLIGHT_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
    await adjustUsageCounter(ctx, userId, { highlights: -1 });
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "highlight",
      itemId: id,
    });
  },
});

export const signOut = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const session = await findExtensionSession(ctx, token);
    if (session) await ctx.db.delete(session._id);
  },
});

// --- Todos -----------------------------------------------------------------

const TODO_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "That task no longer exists. Refresh the page and try again.",
  );

export const listTodos = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return [];
    const rows = await ctx.db
      .query("todos")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .order("asc")
      .collect();
    return rows.filter((t) => t.archivedAt === undefined);
  },
});

const recurrenceValidator = v.union(
  v.literal("daily"),
  v.literal("weekly"),
  v.literal("monthly"),
);

export const createTodo = mutation({
  args: {
    token: v.string(),
    text: v.string(),
    link: v.optional(v.string()),
    linkTitle: v.optional(v.string()),
    dueAt: v.optional(v.number()),
    recurrence: v.optional(recurrenceValidator),
  },
  handler: async (ctx, { token, text, link, linkTitle, dueAt, recurrence }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const safeLink =
      link && link.trim() ? assertSafeHttpUrl(link, "Task link") : undefined;
    const cleanText = text.trim();
    if (!cleanText) {
      throw appError("INVALID_INPUT", "Task text cannot be empty.");
    }
    // New todos go to the top: one below the current minimum order.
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
      dueAt,
      recurrence,
      order,
      createdAt: Date.now(),
    });
  },
});

export const updateTodo = mutation({
  args: {
    token: v.string(),
    id: v.id("todos"),
    text: v.optional(v.string()),
    done: v.optional(v.boolean()),
    link: v.optional(v.union(v.string(), v.null())),
    linkTitle: v.optional(v.union(v.string(), v.null())),
    dueAt: v.optional(v.union(v.number(), v.null())),
    recurrence: v.optional(v.union(recurrenceValidator, v.null())),
    completedAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (
    ctx,
    { token, id, link, linkTitle, dueAt, recurrence, completedAt, text, done },
  ) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId || todo.archivedAt !== undefined) {
      throw TODO_NOT_FOUND();
    }
    const finalPatch: Record<string, unknown> = {};
    if (text !== undefined) {
      const clean = text.trim();
      if (!clean) throw appError("INVALID_INPUT", "Task text cannot be empty.");
      finalPatch.text = clean;
    }
    if (link !== undefined) {
      finalPatch.link =
        link && link.trim() ? assertSafeHttpUrl(link, "Task link") : undefined;
    }
    if (linkTitle !== undefined)
      finalPatch.linkTitle = linkTitle?.trim() || undefined;
    if (dueAt !== undefined) {
      finalPatch.dueAt = dueAt ?? undefined;
      if (dueAt !== todo.dueAt) {
        finalPatch.notifiedDueAt = undefined;
      }
    }
    if (recurrence !== undefined)
      finalPatch.recurrence = recurrence ?? undefined;

    const now = Date.now();
    if (done !== undefined) {
      finalPatch.done = done;
      finalPatch.completedAt = done ? now : undefined;
    } else if (completedAt !== undefined) {
      finalPatch.completedAt = completedAt ?? undefined;
    }

    await ctx.db.patch(id, finalPatch);

    // Spawn next recurring occurrence when transitioning from undone -> done.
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
        text: (finalPatch.text as string | undefined) ?? todo.text,
        done: false,
        link:
          "link" in finalPatch
            ? (finalPatch.link as string | undefined)
            : todo.link,
        linkTitle:
          "linkTitle" in finalPatch
            ? (finalPatch.linkTitle as string | undefined)
            : todo.linkTitle,
        dueAt: nextDueAt,
        recurrence: nextRecurrence,
        order: (first?.order ?? 0) - 1,
        createdAt: now,
      });
    }
  },
});

export const removeTodo = mutation({
  args: { token: v.string(), id: v.id("todos") },
  handler: async (ctx, { token, id }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId || todo.archivedAt !== undefined) {
      throw TODO_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
  },
});

export const reorderTodos = mutation({
  args: { token: v.string(), ids: v.array(v.id("todos")) },
  handler: async (ctx, { token, ids }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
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

// --- Notes -----------------------------------------------------------------

const NOTE_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "That note no longer exists. Refresh the page and try again.",
  );

export const listNotes = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return [];
    const notes = (
      await ctx.db
        .query("notes")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((n) => n.archivedAt === undefined);
    notes.sort((a, b) => b.updatedAt - a.updatedAt);
    return await Promise.all(
      notes.map(async (n) => {
        if (n.type === "whiteboard") {
          return { ...n, content: "" };
        }
        return { ...n, content: await readNoteContent(ctx, n) };
      }),
    );
  },
});

export const createNote = mutation({
  args: {
    token: v.string(),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
    type: v.optional(v.union(v.literal("note"), v.literal("whiteboard"))),
    collectionId: v.optional(v.id("collections")),
  },
  handler: async (ctx, { token, title, content, type, collectionId }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const noteType = type ?? "note";
    await assertCanCreateNote(ctx, userId, noteType);
    await assertOwnsCollections(ctx, userId, collectionId, undefined);
    const now = Date.now();
    const fallbackTitle =
      noteType === "whiteboard" ? "Untitled whiteboard" : "Untitled note";
    const body = content ?? "";
    const id = await ctx.db.insert("notes", {
      userId,
      title: title?.trim() || fallbackTitle,
      content: "",
      preview: computeNotePreview(body, noteType),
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

export const updateNote = mutation({
  args: {
    token: v.string(),
    id: v.id("notes"),
    title: v.optional(v.string()),
    content: v.optional(v.string()),
  },
  handler: async (ctx, { token, id, title, content }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw NOTE_NOT_FOUND();
    }
    const updatedAt = Date.now();
    const noteType = note.type ?? "note";
    const patch: Record<string, unknown> = {};
    if (title !== undefined && title !== note.title) {
      patch.title = title;
      patch.updatedAt = updatedAt;
    }
    if (content !== undefined) {
      await writeNoteContent(ctx, userId, id, content, updatedAt);
      const nextPreview = computeNotePreview(content, noteType);
      if (note.content !== "") patch.content = "";
      if (note.preview !== nextPreview) patch.preview = nextPreview;
      if (updatedAt - note.updatedAt >= 60_000) patch.updatedAt = updatedAt;
    }
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(id, patch);
    }
    if (noteType === "note") {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedNote, { id });
    }
    return { updatedAt };
  },
});

export const getNotificationSettings = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return { enabled: false };
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    return {
      enabled: settings?.todoNotificationsEnabled ?? true,
    };
  },
});

export const removeNote = mutation({
  args: { token: v.string(), id: v.id("notes") },
  handler: async (ctx, { token, id }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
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

// --- Extension Pomodoro sync & controls ------------------------------------

function localDateKeyExt(timestampMs: number, tzOffsetMinutes: number): string {
  const shifted = new Date(timestampMs + tzOffsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export const getPomodoro = query({
  args: { token: v.string(), todayKey: v.optional(v.string()) },
  handler: async (ctx, { token, todayKey }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return null;

    const state = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const activeDateKey =
      todayKey || localDateKeyExt(Date.now(), state?.tzOffsetMinutes ?? 0);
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
        workMinutes: 25,
        restMinutes: 5,
        endsAt: undefined,
        remainingMs: 25 * 60_000,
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

export const pomodoroAction = mutation({
  args: {
    token: v.string(),
    action: v.union(
      v.literal("start"),
      v.literal("pause"),
      v.literal("resume"),
      v.literal("reset"),
      v.literal("skip"),
    ),
    phase: v.optional(v.union(v.literal("work"), v.literal("rest"))),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, { token, action, phase, tzOffsetMinutes }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();

    const now = Date.now();
    const existing = await ctx.db
      .query("pomodoroState")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    const tz = tzOffsetMinutes ?? existing?.tzOffsetMinutes ?? 0;
    const workMinutes = existing?.workMinutes ?? 25;
    const restMinutes = existing?.restMinutes ?? 5;
    const nextVersion = (existing?.timerVersion ?? 0) + 1;

    if (action === "start") {
      const targetPhase = phase ?? existing?.phase ?? "work";
      const endsAt =
        now + (targetPhase === "work" ? workMinutes : restMinutes) * 60_000;
      if (existing) {
        await ctx.db.patch(existing._id, {
          phase: targetPhase,
          status: "running",
          endsAt,
          remainingMs: undefined,
          tzOffsetMinutes: tz,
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
          tzOffsetMinutes: tz,
          timerVersion: nextVersion,
          updatedAt: now,
        });
      }
      await ctx.scheduler.runAt(endsAt, internal.pomodoro.completePhase, {
        userId,
        expectedVersion: nextVersion,
      });
      return;
    }

    if (!existing) return;

    if (action === "pause" && existing.status === "running") {
      const remainingMs = Math.max(1000, (existing.endsAt ?? now) - now);
      await ctx.db.patch(existing._id, {
        status: "paused",
        endsAt: undefined,
        remainingMs,
        timerVersion: nextVersion,
        updatedAt: now,
      });
      return;
    }

    if (action === "resume" && existing.status === "paused") {
      const fallbackMs =
        (existing.phase === "work" ? workMinutes : restMinutes) * 60_000;
      const endsAt = now + Math.max(1000, existing.remainingMs ?? fallbackMs);
      await ctx.db.patch(existing._id, {
        status: "running",
        endsAt,
        remainingMs: undefined,
        tzOffsetMinutes: tz,
        timerVersion: nextVersion,
        updatedAt: now,
      });
      await ctx.scheduler.runAt(endsAt, internal.pomodoro.completePhase, {
        userId,
        expectedVersion: nextVersion,
      });
      return;
    }

    if (action === "reset") {
      const targetPhase = phase ?? existing.phase;
      await ctx.db.patch(existing._id, {
        phase: targetPhase,
        status: "idle",
        endsAt: undefined,
        remainingMs:
          (targetPhase === "work" ? workMinutes : restMinutes) * 60_000,
        timerVersion: nextVersion,
        updatedAt: now,
      });
      return;
    }

    if (action === "skip") {
      const nextPhase = existing.phase === "work" ? "rest" : "work";
      await ctx.db.patch(existing._id, {
        phase: nextPhase,
        status: "idle",
        endsAt: undefined,
        remainingMs:
          (nextPhase === "work" ? workMinutes : restMinutes) * 60_000,
        tzOffsetMinutes: tz,
        timerVersion: nextVersion,
        updatedAt: now,
      });
    }
  },
});

// --- Reading Companion (Flashcards & Active-Tab AI Copilot) ----------------

const MAX_PAGE_TEXT_CHARS = 14_000;

export const resolveSessionUser = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    return await userIdFromToken(ctx, token);
  },
});

export const listFlashcardDecks = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) return [];
    const decks = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((d) => d.archivedAt === undefined);
    decks.sort((a, b) => a.name.localeCompare(b.name));
    return decks.map((d) => ({
      _id: d._id,
      name: d.name,
      description: d.description,
    }));
  },
});

export const createFlashcardDeck = mutation({
  args: {
    token: v.string(),
    name: v.string(),
  },
  handler: async (ctx, { token, name }) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const clean = name
      .split("::")
      .map((p) => p.trim())
      .filter(Boolean)
      .join("::");
    if (!clean) {
      throw appError("INVALID_INPUT", "Deck name cannot be empty.");
    }
    const existing = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user_name", (q) =>
          q.eq("userId", userId).eq("name", clean),
        )
        .collect()
    ).find((d) => d.archivedAt === undefined);
    if (existing) {
      return { _id: existing._id, name: existing.name, created: false };
    }
    const now = Date.now();
    const id = await ctx.db.insert("flashcardDecks", {
      userId,
      name: clean,
      desiredRetention: 0.9,
      learningSteps: ["1m", "10m"],
      relearningSteps: ["10m"],
      newPerDay: 20,
      reviewsPerDay: 200,
      maximumInterval: 36500,
      enableFuzz: true,
      buryNewSiblings: true,
      buryReviewSiblings: true,
      rolloverHour: 4,
      maxAnswerSeconds: 60,
      autoFailOnTimeout: false,
      createdAt: now,
      updatedAt: now,
    });
    return { _id: id, name: clean, created: true };
  },
});

export const createFlashcardFromHighlight = mutation({
  args: {
    token: v.string(),
    deckId: v.id("flashcardDecks"),
    kind: v.union(v.literal("basic"), v.literal("cloze")),
    front: v.string(),
    back: v.optional(v.string()),
    sourceHighlightId: v.optional(v.id("highlights")),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (
    ctx,
    { token, deckId, kind, front, back, sourceHighlightId, tags },
  ) => {
    const userId = await userIdFromToken(ctx, token);
    if (!userId) throw INVALID_SESSION();
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Flashcard deck not found.");
    }
    if (sourceHighlightId) {
      const h = await ctx.db.get(sourceHighlightId);
      if (!h || h.userId !== userId) {
        throw HIGHLIGHT_NOT_FOUND();
      }
    }
    const cleanFront = front.trim();
    const cleanBack = (back ?? "").trim();
    if (!cleanFront) {
      throw appError(
        "INVALID_INPUT",
        kind === "cloze"
          ? "Cloze text cannot be empty."
          : "Card front cannot be empty.",
      );
    }
    if (kind === "cloze" && !/\{\{c\d+::.+?\}\}/i.test(cleanFront)) {
      throw appError(
        "INVALID_INPUT",
        "Wrap the answer in {{c1::...}} for a cloze card.",
      );
    }
    const notetypeId = await ensureBuiltinNotetype(ctx, userId, kind);
    const fields = [cleanFront, cleanBack];
    const ords = kind === "cloze" ? extractClozeOrdinals([cleanFront]) : [0];
    const now = Date.now();
    const noteId = await ctx.db.insert("flashcardNotes", {
      userId,
      notetypeId,
      guid: generateGuid(),
      fields,
      tags: (tags ?? []).map((t) => t.trim()).filter(Boolean),
      sourceHighlightId,
      createdAt: now,
      updatedAt: now,
    });
    const cardIds: Id<"flashcards">[] = [];
    for (let i = 0; i < ords.length; i++) {
      const cid = await ctx.db.insert("flashcards", {
        userId,
        deckId,
        noteId,
        templateOrd: ords[i],
        state: "new",
        queue: "new",
        dueAt: now,
        newOrder: now + i,
        stability: 0,
        difficulty: 0,
        scheduledDays: 0,
        learningStep: 0,
        reps: 0,
        lapses: 0,
        easeFactor: 2500,
        createdAt: now,
        updatedAt: now,
      });
      cardIds.push(cid);
    }
    return { noteId, cardIds, deckName: deck.name };
  },
});

export const askPage = action({
  args: {
    token: v.string(),
    prompt: v.string(),
    pageUrl: v.optional(v.string()),
    pageTitle: v.optional(v.string()),
    pageText: v.optional(v.string()),
    highlights: v.optional(
      v.array(
        v.object({
          text: v.string(),
          note: v.optional(v.string()),
        }),
      ),
    ),
    history: v.optional(
      v.array(
        v.object({
          role: v.union(v.literal("user"), v.literal("assistant")),
          content: v.string(),
        }),
      ),
    ),
  },
  handler: async (
    ctx,
    { token, prompt, pageUrl, pageTitle, pageText, highlights, history },
  ): Promise<{ answer: string; model: string }> => {
    const userId = await ctx.runQuery(internal.ext.resolveSessionUser, {
      token,
    });
    if (!userId) throw INVALID_SESSION();

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      throw appError("INVALID_INPUT", "Enter a question first.");
    }

    const clippedPageText = (pageText ?? "")
      .trim()
      .slice(0, MAX_PAGE_TEXT_CHARS);
    const hlList = (highlights ?? []).slice(0, 40);
    const hlBlock = hlList
      .map(
        (h, i) =>
          `[H${i + 1}] "${h.text.trim().slice(0, 800)}"${h.note?.trim() ? `\nAnnotation: ${h.note.trim().slice(0, 400)}` : ""}`,
      )
      .join("\n\n");

    const sections: string[] = [];
    if (pageTitle || pageUrl) {
      sections.push(
        `Page: ${pageTitle?.trim() || "(untitled)"}${pageUrl ? `\nURL: ${pageUrl.trim()}` : ""}`,
      );
    }
    if (clippedPageText) {
      sections.push(`## Active Page Content\n${clippedPageText}`);
    }
    if (hlBlock) {
      sections.push(
        `## Highlights Saved On This Page (${hlList.length})\n${hlBlock}`,
      );
    }

    const systemInstruction = [
      "You are Marginalia Reading Companion, a sharp, concise AI assistant living beside the user's open browser tab.",
      "Help the user understand, synthesize, critique, or turn what they are currently reading into crisp notes or Anki flashcards.",
      "Prefer the active page content and saved highlights below. When referencing a saved highlight, cite [H1], [H2], etc. Do not invent facts that aren't in the page or general knowledge clearly marked as outside context.",
      "Keep answers tightly structured and scannable in a narrow sidebar (~360px wide): short paragraphs, concise bullets, clear headings. Avoid wide tables. Use clean GitHub-Flavored Markdown and readable Unicode math instead of raw LaTeX backslashes.",
      sections.length > 0
        ? `\n# Active Browser Context\n${sections.join("\n\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const priorTurns = normalizeHistory(history);
    return await runAiChat({
      ctx,
      userId,
      systemInstruction,
      messages: [...priorTurns, { role: "user", content: trimmedPrompt }],
      temperature: 0.3,
    });
  },
});
