import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import type { Id } from "./_generated/dataModel";
import { appError } from "./errors";
import {
  computeEndOfStudyDayMs,
  computeStudyDayKey,
  previewCardRatings,
  reviewCardWithFsrs,
  type CardQueueName,
  type CardStateName,
  type DeckScheduleConfig,
  type ReviewGrade,
} from "./fsrsEngine";

const LEARN_AHEAD_MS = 20 * 60 * 1000; // Anki default 20-minute learn-ahead limit
const MAX_MEDIA_BYTES = 15 * 1024 * 1024; // 15 MB per Anki media file

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again.",
  );

const DECK_NOT_FOUND = () =>
  appError("NOT_FOUND", "That flashcard deck could not be found.");

const CARD_NOT_FOUND = () =>
  appError("NOT_FOUND", "That flashcard could not be found.");

const ALLOWED_MEDIA_PREFIXES = ["image/", "audio/"];

function isAllowedFlashcardMediaMime(raw?: string): boolean {
  if (!raw) return false;
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  return ALLOWED_MEDIA_PREFIXES.some((prefix) => base.startsWith(prefix));
}

function deckConfigOf(
  deck: {
    desiredRetention: number;
    learningSteps: string[];
    relearningSteps: string[];
    maximumInterval: number;
    enableFuzz: boolean;
    rolloverHour: number;
    fsrsWeights?: number[];
  },
  tzOffsetMinutes: number,
): DeckScheduleConfig {
  return {
    desiredRetention: deck.desiredRetention,
    learningSteps: deck.learningSteps,
    relearningSteps: deck.relearningSteps,
    maximumInterval: deck.maximumInterval,
    enableFuzz: deck.enableFuzz,
    fsrsWeights: deck.fsrsWeights,
    tzOffsetMinutes,
    rolloverHour: deck.rolloverHour,
  };
}

function extractClozeOrdinals(fields: string[]): number[] {
  const nums = new Set<number>();
  const re = /\{\{c(\d+)::/gi;
  for (const field of fields) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(field)) !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 100) nums.add(n - 1);
    }
  }
  if (nums.size === 0) return [0];
  return Array.from(nums).sort((a, b) => a - b);
}

function effectiveQueue(
  card: {
    queue: CardQueueName;
    state: CardStateName;
    buriedUntilDayKey?: string;
  },
  todayKey: string,
): CardQueueName {
  if (card.queue === "buried" && card.buriedUntilDayKey !== todayKey) {
    // Auto-unbury when the study day rolls over (matches Anki behavior).
    if (card.state === "new") return "new";
    if (card.state === "review") return "review";
    return "learning";
  }
  return card.queue;
}

function generateGuid(): string {
  const chars =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 10; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export const listDecks = query({
  args: {
    tzOffsetMinutes: v.number(),
    nowMs: v.optional(v.number()),
    includeCardCounts: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { tzOffsetMinutes, nowMs, includeCardCounts = true },
  ) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const now = nowMs ?? Date.now();

    const decks = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((d) => d.archivedAt === undefined);

    // Lightweight picker mode (e.g. CardEditorModal): skip scanning thousands
    // of flashcards when caller only needs deck metadata.
    if (!includeCardCounts) {
      const light = decks.map((deck) => ({
        ...deck,
        totalCards: 0,
        newCount: 0,
        learningCount: 0,
        reviewCount: 0,
        newTotal: 0,
        newStudiedToday: 0,
        reviewStudiedToday: 0,
        suspendedCount: 0,
        buriedCount: 0,
        reviewedToday: 0,
        todayKey: computeStudyDayKey(now, tzOffsetMinutes, deck.rolloverHour),
      }));
      light.sort((a, b) => a.name.localeCompare(b.name));
      return light;
    }

    const results = await Promise.all(
      decks.map(async (deck) => {
        const todayKey = computeStudyDayKey(
          now,
          tzOffsetMinutes,
          deck.rolloverHour,
        );
        const dayEndMs = computeEndOfStudyDayMs(
          now,
          tzOffsetMinutes,
          deck.rolloverHour,
        );

        const [rawCards, todayLogs] = await Promise.all([
          ctx.db
            .query("flashcards")
            .withIndex("by_deck", (q) => q.eq("deckId", deck._id))
            .collect(),
          ctx.db
            .query("flashcardRevlogs")
            .withIndex("by_deck_day", (q) =>
              q.eq("deckId", deck._id).eq("studyDayKey", todayKey),
            )
            .collect(),
        ]);
        const cards = rawCards.filter((c) => c.archivedAt === undefined);

        const newStudiedToday = new Set(
          todayLogs.filter((l) => l.prevState === "new").map((l) => l.cardId),
        ).size;
        const reviewStudiedToday = new Set(
          todayLogs
            .filter((l) => l.prevState === "review")
            .map((l) => l.cardId),
        ).size;

        let newRaw = 0;
        let learningDue = 0;
        let reviewDue = 0;
        let suspendedCount = 0;
        let buriedCount = 0;

        for (const c of cards) {
          const q = effectiveQueue(c, todayKey);
          if (q === "suspended") {
            suspendedCount += 1;
          } else if (q === "buried") {
            buriedCount += 1;
          } else if (q === "new") {
            newRaw += 1;
          } else if (q === "learning") {
            if (c.dueAt < dayEndMs) learningDue += 1;
          } else if (q === "review") {
            if (c.dueAt < dayEndMs) reviewDue += 1;
          }
        }

        const newRemaining = Math.max(0, deck.newPerDay - newStudiedToday);
        const reviewRemaining = Math.max(
          0,
          deck.reviewsPerDay - reviewStudiedToday,
        );

        return {
          ...deck,
          totalCards: cards.length,
          newCount: Math.min(newRaw, newRemaining),
          learningCount: learningDue,
          reviewCount: Math.min(reviewDue, reviewRemaining),
          newTotal: newRaw,
          newStudiedToday,
          reviewStudiedToday,
          suspendedCount,
          buriedCount,
          reviewedToday: todayLogs.length,
          todayKey,
        };
      }),
    );

    results.sort((a, b) => a.name.localeCompare(b.name));
    return results;
  },
});

export const getReviewQueue = query({
  args: {
    deckId: v.id("flashcardDecks"),
    includeSubdecks: v.optional(v.boolean()),
    tzOffsetMinutes: v.number(),
    nowMs: v.number(),
    avoidNoteId: v.optional(v.id("flashcardNotes")),
  },
  handler: async (
    ctx,
    { deckId, includeSubdecks = true, tzOffsetMinutes, nowMs, avoidNoteId },
  ) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const rootDeck = await ctx.db.get(deckId);
    if (
      !rootDeck ||
      rootDeck.userId !== userId ||
      rootDeck.archivedAt !== undefined
    ) {
      return null;
    }

    const allDecks = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((d) => d.archivedAt === undefined);

    const targetDecks = includeSubdecks
      ? allDecks.filter(
          (d) =>
            d._id === rootDeck._id || d.name.startsWith(`${rootDeck.name}::`),
        )
      : [rootDeck];

    const deckMap = new Map(targetDecks.map((d) => [d._id, d]));
    const todayKey = computeStudyDayKey(
      nowMs,
      tzOffsetMinutes,
      rootDeck.rolloverHour,
    );
    const dayEndMs = computeEndOfStudyDayMs(
      nowMs,
      tzOffsetMinutes,
      rootDeck.rolloverHour,
    );

    const cardBuckets = await Promise.all(
      targetDecks.map(async (d) => {
        const logs = await ctx.db
          .query("flashcardRevlogs")
          .withIndex("by_deck_day", (q) =>
            q.eq("deckId", d._id).eq("studyDayKey", todayKey),
          )
          .collect();
        const newUsed = new Set(
          logs.filter((l) => l.prevState === "new").map((l) => l.cardId),
        ).size;
        const reviewUsed = new Set(
          logs.filter((l) => l.prevState === "review").map((l) => l.cardId),
        ).size;
        const newLimitLeft = Math.max(0, d.newPerDay - newUsed);
        const reviewLimitLeft = Math.max(0, d.reviewsPerDay - reviewUsed);

        // Use the `by_deck_queue_dueAt` composite index so reviewing a card
        // never scans thousands of future-due, suspended, or excess new cards.
        const [learningRows, reviewRows, newRows, buriedRows] =
          await Promise.all([
            ctx.db
              .query("flashcards")
              .withIndex("by_deck_queue_dueAt", (q) =>
                q
                  .eq("deckId", d._id)
                  .eq("queue", "learning")
                  .lt("dueAt", dayEndMs),
              )
              .collect(),
            reviewLimitLeft > 0
              ? ctx.db
                  .query("flashcards")
                  .withIndex("by_deck_queue_dueAt", (q) =>
                    q
                      .eq("deckId", d._id)
                      .eq("queue", "review")
                      .lt("dueAt", dayEndMs),
                  )
                  .take(reviewLimitLeft + 25)
              : Promise.resolve([]),
            newLimitLeft > 0
              ? ctx.db
                  .query("flashcards")
                  .withIndex("by_deck_queue_dueAt", (q) =>
                    q.eq("deckId", d._id).eq("queue", "new"),
                  )
                  .take(Math.max(newLimitLeft * 2 + 20, 80))
              : Promise.resolve([]),
            ctx.db
              .query("flashcards")
              .withIndex("by_deck_queue_dueAt", (q) =>
                q.eq("deckId", d._id).eq("queue", "buried"),
              )
              .collect(),
          ]);

        const cards = [
          ...learningRows,
          ...reviewRows,
          ...newRows,
          ...buriedRows,
        ].filter((c) => c.archivedAt === undefined);
        return {
          deck: d,
          cards,
          newUsed,
          reviewUsed,
          newLimitLeft,
          reviewLimitLeft,
          reviewedToday: logs.length,
        };
      }),
    );

    const learningDueNow: (typeof cardBuckets)[number]["cards"] = [];
    const learningAhead: (typeof cardBuckets)[number]["cards"] = [];
    const reviewCandidates: (typeof cardBuckets)[number]["cards"] = [];
    const newCandidates: (typeof cardBuckets)[number]["cards"] = [];

    let learningCount = 0;
    let nextLearnDueAt: number | null = null;
    let reviewedToday = 0;
    let totalNewUsed = 0;
    let totalReviewUsed = 0;

    for (const bucket of cardBuckets) {
      reviewedToday += bucket.reviewedToday;
      totalNewUsed += bucket.newUsed;
      totalReviewUsed += bucket.reviewUsed;
      const bucketNew: typeof bucket.cards = [];
      const bucketReview: typeof bucket.cards = [];

      for (const c of bucket.cards) {
        const q = effectiveQueue(c, todayKey);
        if (q === "suspended" || q === "buried") continue;
        if (q === "learning") {
          if (c.dueAt <= nowMs) {
            learningDueNow.push(c);
            learningCount += 1;
          } else if (c.dueAt < dayEndMs) {
            learningCount += 1;
            if (nextLearnDueAt === null || c.dueAt < nextLearnDueAt) {
              nextLearnDueAt = c.dueAt;
            }
            if (c.dueAt <= nowMs + LEARN_AHEAD_MS) {
              learningAhead.push(c);
            }
          }
        } else if (q === "review" && c.dueAt < dayEndMs) {
          bucketReview.push(c);
        } else if (q === "new") {
          bucketNew.push(c);
        }
      }

      bucketReview.sort((a, b) => a.dueAt - b.dueAt);
      const allowedReviews = bucketReview.slice(0, bucket.reviewLimitLeft);
      reviewCandidates.push(...allowedReviews);

      bucketNew.sort(
        (a, b) => a.newOrder - b.newOrder || a.createdAt - b.createdAt,
      );
      const allowedNew = bucketNew.slice(0, bucket.newLimitLeft);
      newCandidates.push(...allowedNew);
    }

    learningDueNow.sort((a, b) => a.dueAt - b.dueAt);
    learningAhead.sort((a, b) => a.dueAt - b.dueAt);
    reviewCandidates.sort((a, b) => a.dueAt - b.dueAt);
    newCandidates.sort(
      (a, b) => a.newOrder - b.newOrder || a.createdAt - b.createdAt,
    );

    // Anki v3 parent deck limit: studying a parent deck caps combined child
    // subdeck queues at the parent deck's remaining daily limits.
    const rootReviewCap = Math.max(0, rootDeck.reviewsPerDay - totalReviewUsed);
    const rootNewCap = Math.max(0, rootDeck.newPerDay - totalNewUsed);
    const effectiveReviews =
      targetDecks.length > 1
        ? reviewCandidates.slice(0, rootReviewCap)
        : reviewCandidates;
    const effectiveNew =
      targetDecks.length > 1
        ? newCandidates.slice(0, rootNewCap)
        : newCandidates;
    const reviewCount = effectiveReviews.length;
    const newCount = effectiveNew.length;

    // Check if user has a revlog entry to undo.
    const latestRevlog = await ctx.db
      .query("flashcardRevlogs")
      .withIndex("by_user_reviewedAt", (q) => q.eq("userId", userId))
      .order("desc")
      .first();

    // Anki v3 queue priority: learning due now -> reviews -> new -> learn-ahead (within 20m)
    // Even if sibling burying is disabled, avoid showing two cards from the exact same note back-to-back.
    const pickAvoidingSibling = <T extends { noteId: Id<"flashcardNotes"> }>(
      list: T[],
    ): T | undefined => {
      if (list.length === 0) return undefined;
      if (!avoidNoteId) return list[0];
      return list.find((c) => c.noteId !== avoidNoteId) ?? list[0];
    };
    const nextCard =
      pickAvoidingSibling(learningDueNow) ??
      pickAvoidingSibling(effectiveReviews) ??
      pickAvoidingSibling(effectiveNew) ??
      pickAvoidingSibling(learningAhead) ??
      null;

    if (!nextCard) {
      return {
        deck: rootDeck,
        counts: { newCount, learningCount, reviewCount, reviewedToday },
        nextLearnDueAt,
        canUndo: Boolean(latestRevlog),
        current: null,
      };
    }

    const [note, cardDeck] = await Promise.all([
      ctx.db.get(nextCard.noteId),
      Promise.resolve(deckMap.get(nextCard.deckId) ?? rootDeck),
    ]);
    if (!note) {
      return {
        deck: rootDeck,
        counts: { newCount, learningCount, reviewCount, reviewedToday },
        nextLearnDueAt,
        canUndo: Boolean(latestRevlog),
        current: null,
      };
    }
    const notetype = await ctx.db.get(note.notetypeId);
    if (!notetype) {
      return {
        deck: rootDeck,
        counts: { newCount, learningCount, reviewCount, reviewedToday },
        nextLearnDueAt,
        canUndo: Boolean(latestRevlog),
        current: null,
      };
    }

    const scheduleState = effectiveQueue(nextCard, todayKey);
    const previews = previewCardRatings(
      {
        cardId: nextCard._id,
        state:
          scheduleState === "new"
            ? "new"
            : scheduleState === "review"
              ? "review"
              : nextCard.state === "relearning"
                ? "relearning"
                : "learning",
        dueAt: nextCard.dueAt,
        stability: nextCard.stability,
        difficulty: nextCard.difficulty,
        scheduledDays: nextCard.scheduledDays,
        learningStep: nextCard.learningStep,
        reps: nextCard.reps,
        lapses: nextCard.lapses,
        lastReviewAt: nextCard.lastReviewAt,
      },
      deckConfigOf(cardDeck, tzOffsetMinutes),
      nowMs,
    );

    return {
      deck: rootDeck,
      counts: { newCount, learningCount, reviewCount, reviewedToday },
      nextLearnDueAt,
      canUndo: Boolean(latestRevlog),
      current: {
        card: nextCard,
        cardDeckName: cardDeck.name,
        note,
        notetype,
        previews: {
          1: previews[1].intervalLabel,
          2: previews[2].intervalLabel,
          3: previews[3].intervalLabel,
          4: previews[4].intervalLabel,
        },
      },
    };
  },
});

export const answerCard = mutation({
  args: {
    cardId: v.id("flashcards"),
    rating: v.union(v.literal(1), v.literal(2), v.literal(3), v.literal(4)),
    durationMs: v.number(),
    tzOffsetMinutes: v.number(),
  },
  handler: async (ctx, { cardId, rating, durationMs, tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const card = await ctx.db.get(cardId);
    if (!card || card.userId !== userId || card.archivedAt !== undefined) {
      throw CARD_NOT_FOUND();
    }

    const deck = await ctx.db.get(card.deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      throw DECK_NOT_FOUND();
    }

    const nowMs = Date.now();
    const todayKey = computeStudyDayKey(
      nowMs,
      tzOffsetMinutes,
      deck.rolloverHour,
    );

    const outcome = reviewCardWithFsrs(
      {
        cardId: card._id,
        state: card.state,
        dueAt: card.dueAt,
        stability: card.stability,
        difficulty: card.difficulty,
        scheduledDays: card.scheduledDays,
        learningStep: card.learningStep,
        reps: card.reps,
        lapses: card.lapses,
        lastReviewAt: card.lastReviewAt,
      },
      deckConfigOf(deck, tzOffsetMinutes),
      rating as ReviewGrade,
      nowMs,
    );

    // Log full previous snapshot so Undo (Z) restores the exact prior state.
    // Use effectiveQueue so an auto-unburied sibling from a prior day doesn't
    // revert to stale "buried" queue on Undo.
    const priorQueue = effectiveQueue(card, todayKey);
    await ctx.db.insert("flashcardRevlogs", {
      userId,
      cardId: card._id,
      deckId: card.deckId,
      rating,
      prevState: card.state,
      prevQueue: priorQueue,
      prevDueAt: card.dueAt,
      prevStability: card.stability,
      prevDifficulty: card.difficulty,
      prevScheduledDays: card.scheduledDays,
      prevLearningStep: card.learningStep,
      prevReps: card.reps,
      prevLapses: card.lapses,
      prevLastReviewAt: card.lastReviewAt,
      newState: outcome.state,
      newDueAt: outcome.dueAt,
      newScheduledDays: outcome.scheduledDays,
      elapsedDays: outcome.elapsedDays,
      durationMs: Math.max(0, Math.min(600_000, Math.round(durationMs))),
      studyDayKey: todayKey,
      reviewedAt: nowMs,
    });

    await ctx.db.patch(card._id, {
      state: outcome.state,
      queue: outcome.queue,
      buriedUntilDayKey: undefined,
      dueAt: outcome.dueAt,
      stability: outcome.stability,
      difficulty: outcome.difficulty,
      scheduledDays: outcome.scheduledDays,
      learningStep: outcome.learningStep,
      reps: outcome.reps,
      lapses: outcome.lapses,
      lastReviewAt: outcome.lastReviewAt,
      updatedAt: nowMs,
    });

    // Sibling burying (matching Anki's default new/review sibling burying).
    if (deck.buryNewSiblings || deck.buryReviewSiblings) {
      const siblings = await ctx.db
        .query("flashcards")
        .withIndex("by_note", (q) => q.eq("noteId", card.noteId))
        .collect();
      for (const sib of siblings) {
        if (sib._id === card._id || sib.archivedAt !== undefined) continue;
        const sibQ = effectiveQueue(sib, todayKey);
        if (
          (sibQ === "new" && deck.buryNewSiblings) ||
          (sibQ === "review" && deck.buryReviewSiblings)
        ) {
          await ctx.db.patch(sib._id, {
            queue: "buried",
            buriedUntilDayKey: todayKey,
            updatedAt: nowMs,
          });
        }
      }
    }

    return {
      intervalLabel: outcome.intervalLabel,
      nextDueAt: outcome.dueAt,
      newState: outcome.state,
    };
  },
});

export const undoLastReview = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const latest = await ctx.db
      .query("flashcardRevlogs")
      .withIndex("by_user_reviewedAt", (q) => q.eq("userId", userId))
      .order("desc")
      .first();
    if (!latest) return { ok: false as const };

    const card = await ctx.db.get(latest.cardId);
    if (card && card.userId === userId) {
      const nowMs = Date.now();
      await ctx.db.patch(card._id, {
        state: latest.prevState,
        queue: latest.prevQueue,
        dueAt: latest.prevDueAt,
        stability: latest.prevStability,
        difficulty: latest.prevDifficulty,
        scheduledDays: latest.prevScheduledDays,
        learningStep: latest.prevLearningStep,
        reps: latest.prevReps,
        lapses: latest.prevLapses,
        lastReviewAt: latest.prevLastReviewAt,
        buriedUntilDayKey: undefined,
        updatedAt: nowMs,
      });

      // Unbury siblings that were buried on the same study day.
      const siblings = await ctx.db
        .query("flashcards")
        .withIndex("by_note", (q) => q.eq("noteId", card.noteId))
        .collect();
      for (const sib of siblings) {
        if (
          sib._id !== card._id &&
          sib.queue === "buried" &&
          sib.buriedUntilDayKey === latest.studyDayKey
        ) {
          await ctx.db.patch(sib._id, {
            queue:
              sib.state === "new"
                ? "new"
                : sib.state === "review"
                  ? "review"
                  : "learning",
            buriedUntilDayKey: undefined,
            updatedAt: nowMs,
          });
        }
      }
    }

    await ctx.db.delete(latest._id);
    return { ok: true as const, cardId: latest.cardId };
  },
});

export const setCardAction = mutation({
  args: {
    cardId: v.id("flashcards"),
    action: v.union(
      v.literal("suspend"),
      v.literal("unsuspend"),
      v.literal("bury"),
      v.literal("unbury"),
      v.literal("reset"),
    ),
    tzOffsetMinutes: v.number(),
  },
  handler: async (ctx, { cardId, action, tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const card = await ctx.db.get(cardId);
    if (!card || card.userId !== userId) throw CARD_NOT_FOUND();
    const deck = await ctx.db.get(card.deckId);
    const nowMs = Date.now();
    const todayKey = computeStudyDayKey(
      nowMs,
      tzOffsetMinutes,
      deck?.rolloverHour ?? 4,
    );

    if (action === "suspend") {
      await ctx.db.patch(cardId, { queue: "suspended", updatedAt: nowMs });
    } else if (action === "bury") {
      await ctx.db.patch(cardId, {
        queue: "buried",
        buriedUntilDayKey: todayKey,
        updatedAt: nowMs,
      });
    } else if (action === "unsuspend" || action === "unbury") {
      await ctx.db.patch(cardId, {
        queue:
          card.state === "new"
            ? "new"
            : card.state === "review"
              ? "review"
              : "learning",
        buriedUntilDayKey: undefined,
        updatedAt: nowMs,
      });
    } else if (action === "reset") {
      await ctx.db.patch(cardId, {
        state: "new",
        queue: "new",
        buriedUntilDayKey: undefined,
        dueAt: nowMs,
        stability: 0,
        difficulty: 0,
        scheduledDays: 0,
        learningStep: 0,
        reps: 0,
        lapses: 0,
        lastReviewAt: undefined,
        updatedAt: nowMs,
      });
    }
  },
});

export const setCardFlag = mutation({
  args: {
    cardId: v.id("flashcards"),
    flag: v.number(), // 0..7
  },
  handler: async (ctx, { cardId, flag }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const card = await ctx.db.get(cardId);
    if (!card || card.userId !== userId) throw CARD_NOT_FOUND();
    const safeFlag = Math.max(0, Math.min(7, Math.floor(flag)));
    await ctx.db.patch(cardId, {
      flags: safeFlag || undefined,
      updatedAt: Date.now(),
    });
  },
});

export const createDeck = mutation({
  args: {
    name: v.string(),
    description: v.optional(v.string()),
  },
  handler: async (ctx, { name, description }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const clean = name
      .split("::")
      .map((p) => p.trim())
      .filter(Boolean)
      .join("::");
    if (!clean) throw appError("INVALID_INPUT", "Deck name cannot be empty.");

    const existing = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user_name", (q) =>
          q.eq("userId", userId).eq("name", clean),
        )
        .collect()
    ).find((d) => d.archivedAt === undefined);
    if (existing) return existing._id;

    const now = Date.now();
    return await ctx.db.insert("flashcardDecks", {
      userId,
      name: clean,
      description: description?.trim() || undefined,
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
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateDeckOptions = mutation({
  args: {
    deckId: v.id("flashcardDecks"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    desiredRetention: v.optional(v.number()),
    learningSteps: v.optional(v.array(v.string())),
    relearningSteps: v.optional(v.array(v.string())),
    newPerDay: v.optional(v.number()),
    reviewsPerDay: v.optional(v.number()),
    maximumInterval: v.optional(v.number()),
    enableFuzz: v.optional(v.boolean()),
    buryNewSiblings: v.optional(v.boolean()),
    buryReviewSiblings: v.optional(v.boolean()),
    rolloverHour: v.optional(v.number()),
    maxAnswerSeconds: v.optional(v.number()),
    autoFailOnTimeout: v.optional(v.boolean()),
  },
  handler: async (ctx, { deckId, ...args }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId) throw DECK_NOT_FOUND();

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.name !== undefined) {
      const clean = args.name
        .split("::")
        .map((p) => p.trim())
        .filter(Boolean)
        .join("::");
      if (!clean) throw appError("INVALID_INPUT", "Deck name cannot be empty.");
      patch.name = clean;
    }
    if (args.description !== undefined) {
      patch.description = args.description.trim() || undefined;
    }
    if (
      args.desiredRetention !== undefined &&
      Number.isFinite(args.desiredRetention)
    ) {
      patch.desiredRetention = Math.max(
        0.7,
        Math.min(0.99, args.desiredRetention),
      );
    }
    if (args.learningSteps !== undefined) {
      patch.learningSteps = args.learningSteps
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^\d+(?:\.\d+)?[mhd]$/.test(s));
    }
    if (args.relearningSteps !== undefined) {
      patch.relearningSteps = args.relearningSteps
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^\d+(?:\.\d+)?[mhd]$/.test(s));
    }
    if (args.newPerDay !== undefined && Number.isFinite(args.newPerDay)) {
      patch.newPerDay = Math.max(0, Math.min(9999, Math.floor(args.newPerDay)));
    }
    if (
      args.reviewsPerDay !== undefined &&
      Number.isFinite(args.reviewsPerDay)
    ) {
      patch.reviewsPerDay = Math.max(
        0,
        Math.min(9999, Math.floor(args.reviewsPerDay)),
      );
    }
    if (
      args.maximumInterval !== undefined &&
      Number.isFinite(args.maximumInterval)
    ) {
      patch.maximumInterval = Math.max(
        1,
        Math.min(36500, Math.floor(args.maximumInterval)),
      );
    }
    if (args.enableFuzz !== undefined) patch.enableFuzz = args.enableFuzz;
    if (args.buryNewSiblings !== undefined)
      patch.buryNewSiblings = args.buryNewSiblings;
    if (args.buryReviewSiblings !== undefined)
      patch.buryReviewSiblings = args.buryReviewSiblings;
    if (args.rolloverHour !== undefined && Number.isFinite(args.rolloverHour)) {
      patch.rolloverHour = Math.max(
        0,
        Math.min(23, Math.floor(args.rolloverHour)),
      );
    }
    if (
      args.maxAnswerSeconds !== undefined &&
      Number.isFinite(args.maxAnswerSeconds)
    ) {
      patch.maxAnswerSeconds = Math.max(
        0,
        Math.min(600, Math.floor(args.maxAnswerSeconds)),
      );
    }
    if (args.autoFailOnTimeout !== undefined) {
      patch.autoFailOnTimeout = args.autoFailOnTimeout;
    }
    await ctx.db.patch(deckId, patch);
  },
});

export const deleteDeck = mutation({
  args: { deckId: v.id("flashcardDecks") },
  handler: async (ctx, { deckId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      throw DECK_NOT_FOUND();
    }

    // Soft-archive the deck so its cards and FSRS review history remain restorable.
    await ctx.db.patch(deckId, { archivedAt: Date.now() });
  },
});

export const deleteDeckChildrenBatch = internalMutation({
  args: {
    userId: v.id("users"),
    deckId: v.id("flashcardDecks"),
  },
  handler: async (ctx, { userId, deckId }) => {
    const cards = await ctx.db
      .query("flashcards")
      .withIndex("by_deck", (q) => q.eq("deckId", deckId))
      .take(100);

    const noteIds = new Set<Id<"flashcardNotes">>();
    for (const card of cards) {
      noteIds.add(card.noteId);
      const revlogs = await ctx.db
        .query("flashcardRevlogs")
        .withIndex("by_card", (q) => q.eq("cardId", card._id))
        .take(200);
      for (const rl of revlogs) await ctx.db.delete(rl._id);
      await ctx.db.delete(card._id);
    }

    for (const noteId of noteIds) {
      const remaining = await ctx.db
        .query("flashcards")
        .withIndex("by_note", (q) => q.eq("noteId", noteId))
        .first();
      if (!remaining) {
        const note = await ctx.db.get(noteId);
        if (note && note.userId === userId) {
          await ctx.db.delete(noteId);
        }
      }
    }

    if (cards.length === 100) {
      await ctx.scheduler.runAfter(
        0,
        internal.flashcards.deleteDeckChildrenBatch,
        { userId, deckId },
      );
    }
  },
});

async function ensureBuiltinNotetype(
  ctx: {
    db: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  },
  userId: Id<"users">,
  kind: "basic" | "basic-reversed" | "cloze",
): Promise<Id<"flashcardNotetypes">> {
  const name =
    kind === "cloze"
      ? "Marginalia Cloze"
      : kind === "basic-reversed"
        ? "Marginalia Basic (and reversed)"
        : "Marginalia Basic";
  const markerId = `marginalia:${kind}`;
  const existing = await ctx.db
    .query("flashcardNotetypes")
    .withIndex(
      "by_user_ankiId",
      (
        q: any, // eslint-disable-line @typescript-eslint/no-explicit-any
      ) => q.eq("userId", userId).eq("ankiModelId", markerId),
    )
    .first();
  if (existing) return existing._id;

  const baseCss = `.card {
  font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
  font-size: 20px;
  line-height: 1.55;
  text-align: center;
  color: #1e1b18;
  background-color: transparent;
  padding: 12px 4px;
}
.nightMode .card { color: #f3efe9; }
.cloze { font-weight: 700; color: #2563eb; }
.nightMode .cloze { color: #60a5fa; }
.extra { margin-top: 16px; font-size: 15px; opacity: 0.78; }
hr#answer { border: none; border-top: 1px solid rgba(128,128,128,0.28); margin: 18px 0; }`;

  const templates =
    kind === "cloze"
      ? [
          {
            name: "Cloze",
            ord: 0,
            qfmt: "{{cloze:Text}}",
            afmt: "{{cloze:Text}}<br>{{#Back Extra}}<div class='extra'>{{Back Extra}}</div>{{/Back Extra}}",
          },
        ]
      : kind === "basic-reversed"
        ? [
            {
              name: "Card 1",
              ord: 0,
              qfmt: "{{Front}}",
              afmt: "{{FrontSide}}<hr id=answer>{{Back}}",
            },
            {
              name: "Card 2",
              ord: 1,
              qfmt: "{{Back}}",
              afmt: "{{FrontSide}}<hr id=answer>{{Front}}",
            },
          ]
        : [
            {
              name: "Card 1",
              ord: 0,
              qfmt: "{{Front}}",
              afmt: "{{FrontSide}}<hr id=answer>{{Back}}",
            },
          ];

  return await ctx.db.insert("flashcardNotetypes", {
    userId,
    name,
    ankiModelId: markerId,
    isCloze: kind === "cloze",
    fields: kind === "cloze" ? ["Text", "Back Extra"] : ["Front", "Back"],
    css: baseCss,
    templates,
    createdAt: Date.now(),
  });
}

export const listNotetypes = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const list = await ctx.db
      .query("flashcardNotetypes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  },
});

export const createNotetype = mutation({
  args: {
    name: v.string(),
    isCloze: v.boolean(),
    fields: v.array(v.string()),
    css: v.optional(v.string()),
    templates: v.array(
      v.object({
        name: v.string(),
        qfmt: v.string(),
        afmt: v.string(),
      }),
    ),
  },
  handler: async (ctx, { name, isCloze, fields, css, templates }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const cleanName = name.trim();
    if (!cleanName) {
      throw appError("INVALID_INPUT", "Note type name cannot be empty.");
    }
    const cleanFields = fields.map((f) => f.trim()).filter(Boolean);
    if (cleanFields.length === 0) {
      throw appError("INVALID_INPUT", "Add at least one field.");
    }
    const cleanTemplates = templates
      .map((t, idx) => ({
        name: t.name.trim() || `Card ${idx + 1}`,
        ord: idx,
        qfmt: t.qfmt.trim() || `{{${cleanFields[0]}}}`,
        afmt:
          t.afmt.trim() ||
          `{{FrontSide}}<hr id=answer>{{${cleanFields[1] ?? cleanFields[0]}}}`,
      }))
      .slice(0, 12);
    if (cleanTemplates.length === 0) {
      throw appError("INVALID_INPUT", "Add at least one card template.");
    }

    const defaultCss = `.card {
  font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
  font-size: 20px;
  line-height: 1.55;
  text-align: center;
  color: #1e1b18;
  background-color: transparent;
  padding: 12px 4px;
}
.nightMode .card { color: #f3efe9; }
.cloze { font-weight: 700; color: #2563eb; }
.nightMode .cloze { color: #60a5fa; }
hr#answer { border: none; border-top: 1px solid rgba(128,128,128,0.28); margin: 18px 0; }`;

    return await ctx.db.insert("flashcardNotetypes", {
      userId,
      name: cleanName,
      isCloze,
      fields: cleanFields,
      css: css?.trim() ? css : defaultCss,
      templates: cleanTemplates,
      createdAt: Date.now(),
    });
  },
});

export const updateNotetype = mutation({
  args: {
    notetypeId: v.id("flashcardNotetypes"),
    name: v.optional(v.string()),
    isCloze: v.optional(v.boolean()),
    fields: v.optional(v.array(v.string())),
    css: v.optional(v.string()),
    templates: v.optional(
      v.array(
        v.object({
          name: v.string(),
          qfmt: v.string(),
          afmt: v.string(),
          ord: v.optional(v.number()),
        }),
      ),
    ),
  },
  handler: async (
    ctx,
    { notetypeId, name, isCloze, fields, css, templates },
  ) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const existing = await ctx.db.get(notetypeId);
    if (!existing || existing.userId !== userId) {
      throw appError("NOT_FOUND", "Note type not found.");
    }
    const patch: Record<string, unknown> = {};
    if (name !== undefined) {
      const clean = name.trim();
      if (!clean) {
        throw appError("INVALID_INPUT", "Note type name cannot be empty.");
      }
      patch.name = clean;
    }
    if (isCloze !== undefined) patch.isCloze = isCloze;
    if (fields !== undefined) {
      const cleanFields = fields.map((f) => f.trim()).filter(Boolean);
      if (cleanFields.length === 0) {
        throw appError("INVALID_INPUT", "At least one field is required.");
      }
      patch.fields = cleanFields;
    }
    if (css !== undefined) patch.css = css;
    if (templates !== undefined) {
      const cleanTemplates = templates.slice(0, 12).map((t, idx) => ({
        name: t.name.trim() || `Card ${idx + 1}`,
        ord: t.ord ?? idx,
        qfmt: t.qfmt,
        afmt: t.afmt,
      }));
      if (cleanTemplates.length === 0) {
        throw appError("INVALID_INPUT", "At least one template is required.");
      }
      patch.templates = cleanTemplates;
    }
    await ctx.db.patch(notetypeId, patch);
  },
});

export const deleteNotetype = mutation({
  args: { notetypeId: v.id("flashcardNotetypes") },
  handler: async (ctx, { notetypeId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const existing = await ctx.db.get(notetypeId);
    if (!existing || existing.userId !== userId) {
      throw appError("NOT_FOUND", "Note type not found.");
    }
    const inUse = await ctx.db
      .query("flashcardNotes")
      .withIndex("by_notetype", (q) => q.eq("notetypeId", notetypeId))
      .first();
    if (inUse) {
      throw appError(
        "INVALID_INPUT",
        "This note type is still used by existing cards. Delete those cards first.",
      );
    }
    await ctx.db.delete(notetypeId);
  },
});

export const createCard = mutation({
  args: {
    deckId: v.id("flashcardDecks"),
    kind: v.union(
      v.literal("basic"),
      v.literal("basic-reversed"),
      v.literal("cloze"),
    ),
    front: v.string(),
    back: v.string(),
    notetypeId: v.optional(v.id("flashcardNotetypes")),
    fields: v.optional(v.array(v.string())),
    tags: v.optional(v.array(v.string())),
    sourceHighlightId: v.optional(v.id("highlights")),
  },
  handler: async (
    ctx,
    { deckId, kind, front, back, notetypeId, fields, tags, sourceHighlightId },
  ) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId) throw DECK_NOT_FOUND();

    let resolvedNotetypeId: Id<"flashcardNotetypes">;
    let noteFields: string[];
    let ords: number[];

    if (notetypeId) {
      const customNt = await ctx.db.get(notetypeId);
      if (!customNt || customNt.userId !== userId) {
        throw appError("NOT_FOUND", "Selected note type not found.");
      }
      resolvedNotetypeId = customNt._id;
      const incoming = fields ?? [front, back];
      noteFields = customNt.fields.map((_f, idx) => incoming[idx] ?? "");
      if (!noteFields.some((v) => v.trim().length > 0)) {
        throw appError(
          "INVALID_INPUT",
          "At least one field must have content.",
        );
      }
      ords = customNt.isCloze
        ? extractClozeOrdinals(noteFields)
        : customNt.templates.length > 0
          ? customNt.templates.map((t) => t.ord)
          : [0];
    } else {
      const cleanFront = front.trim();
      if (!cleanFront) {
        throw appError("INVALID_INPUT", "Card front text cannot be empty.");
      }
      resolvedNotetypeId = await ensureBuiltinNotetype(ctx, userId, kind);
      noteFields = [cleanFront, back.trim()];
      ords =
        kind === "cloze"
          ? extractClozeOrdinals([cleanFront])
          : kind === "basic-reversed"
            ? [0, 1]
            : [0];
    }

    const now = Date.now();
    const noteId = await ctx.db.insert("flashcardNotes", {
      userId,
      notetypeId: resolvedNotetypeId,
      guid: generateGuid(),
      fields: noteFields,
      tags: (tags ?? []).map((t) => t.trim()).filter(Boolean),
      sourceHighlightId,
      createdAt: now,
      updatedAt: now,
    });

    const cardIds: Id<"flashcards">[] = [];
    for (const ord of ords) {
      const cardId = await ctx.db.insert("flashcards", {
        userId,
        deckId,
        noteId,
        templateOrd: ord,
        state: "new",
        queue: "new",
        dueAt: now,
        newOrder: now + ord,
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
      cardIds.push(cardId);
    }

    return { noteId, cardIds };
  },
});

export const updateCardNote = mutation({
  args: {
    noteId: v.id("flashcardNotes"),
    fields: v.array(v.string()),
    tags: v.array(v.string()),
  },
  handler: async (ctx, { noteId, fields, tags }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(noteId);
    if (!note || note.userId !== userId) {
      throw appError("NOT_FOUND", "Flashcard note not found.");
    }
    const now = Date.now();
    await ctx.db.patch(noteId, {
      fields,
      tags: tags.map((t) => t.trim()).filter(Boolean),
      updatedAt: now,
    });

    // If a cloze note gained a new {{c2::...}} marker, generate the missing card.
    const notetype = await ctx.db.get(note.notetypeId);
    if (notetype?.isCloze) {
      const existing = await ctx.db
        .query("flashcards")
        .withIndex("by_note", (q) => q.eq("noteId", noteId))
        .collect();
      const existingOrds = new Set(existing.map((c) => c.templateOrd));
      const deckId = existing[0]?.deckId;
      if (deckId) {
        for (const ord of extractClozeOrdinals(fields)) {
          if (!existingOrds.has(ord)) {
            await ctx.db.insert("flashcards", {
              userId,
              deckId,
              noteId,
              templateOrd: ord,
              state: "new",
              queue: "new",
              dueAt: now,
              newOrder: now + ord,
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
          }
        }
      }
    }
  },
});

export const deleteCardNote = mutation({
  args: { noteId: v.id("flashcardNotes") },
  handler: async (ctx, { noteId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const note = await ctx.db.get(noteId);
    if (!note || note.userId !== userId || note.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Flashcard note not found.");
    }
    const now = Date.now();
    const cards = await ctx.db
      .query("flashcards")
      .withIndex("by_note", (q) => q.eq("noteId", noteId))
      .collect();
    for (const c of cards) {
      await ctx.db.patch(c._id, { archivedAt: now });
    }
    await ctx.db.patch(noteId, { archivedAt: now });
  },
});

export const deleteCardNotesBulk = mutation({
  args: { noteIds: v.array(v.id("flashcardNotes")) },
  handler: async (ctx, { noteIds }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const unique = Array.from(new Set(noteIds)).slice(0, 150);
    const now = Date.now();
    let deletedNotes = 0;
    let deletedCards = 0;
    for (const noteId of unique) {
      const note = await ctx.db.get(noteId);
      if (!note || note.userId !== userId || note.archivedAt !== undefined) {
        continue;
      }
      const cards = await ctx.db
        .query("flashcards")
        .withIndex("by_note", (q) => q.eq("noteId", noteId))
        .collect();
      for (const c of cards) {
        await ctx.db.patch(c._id, { archivedAt: now });
        deletedCards += 1;
      }
      await ctx.db.patch(noteId, { archivedAt: now });
      deletedNotes += 1;
    }
    return { deletedNotes, deletedCards };
  },
});

export const setCardActionsBulk = mutation({
  args: {
    cardIds: v.array(v.id("flashcards")),
    action: v.union(
      v.literal("suspend"),
      v.literal("unsuspend"),
      v.literal("bury"),
      v.literal("unbury"),
      v.literal("reset"),
    ),
    tzOffsetMinutes: v.number(),
  },
  handler: async (ctx, { cardIds, action, tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const nowMs = Date.now();
    const deckRolloverCache = new Map<string, number>();
    let updated = 0;
    for (const cardId of Array.from(new Set(cardIds)).slice(0, 300)) {
      const card = await ctx.db.get(cardId);
      if (!card || card.userId !== userId) continue;
      if (action === "suspend") {
        await ctx.db.patch(cardId, { queue: "suspended", updatedAt: nowMs });
      } else if (action === "bury") {
        let rolloverHour = deckRolloverCache.get(card.deckId);
        if (rolloverHour === undefined) {
          const d = await ctx.db.get(card.deckId);
          rolloverHour = d?.rolloverHour ?? 4;
          deckRolloverCache.set(card.deckId, rolloverHour);
        }
        const todayKey = computeStudyDayKey(
          nowMs,
          tzOffsetMinutes,
          rolloverHour,
        );
        await ctx.db.patch(cardId, {
          queue: "buried",
          buriedUntilDayKey: todayKey,
          updatedAt: nowMs,
        });
      } else if (action === "unsuspend" || action === "unbury") {
        await ctx.db.patch(cardId, {
          queue:
            card.state === "new"
              ? "new"
              : card.state === "review"
                ? "review"
                : "learning",
          buriedUntilDayKey: undefined,
          updatedAt: nowMs,
        });
      } else if (action === "reset") {
        await ctx.db.patch(cardId, {
          state: "new",
          queue: "new",
          buriedUntilDayKey: undefined,
          dueAt: nowMs,
          stability: 0,
          difficulty: 0,
          scheduledDays: 0,
          learningStep: 0,
          reps: 0,
          lapses: 0,
          lastReviewAt: undefined,
          updatedAt: nowMs,
        });
      }
      updated += 1;
    }
    return { updated };
  },
});

export const listCardsForDeck = query({
  args: {
    deckId: v.id("flashcardDecks"),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: async (ctx, { deckId, search, limit = 150, offset = 0 }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { items: [], totalCount: 0, hasMore: false };
    }
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      return { items: [], totalCount: 0, hasMore: false };
    }

    const pageSize = Math.min(500, Math.max(10, Math.floor(limit)));
    const safeOffset = Math.max(0, Math.floor(offset));

    // Read all non-archived cards for the deck so search and browsing work
    // across the entire deck (even well beyond 500 cards).
    const allCards = (
      await ctx.db
        .query("flashcards")
        .withIndex("by_deck", (q) => q.eq("deckId", deckId))
        .collect()
    ).filter((c) => c.archivedAt === undefined);

    const noteCache = new Map<
      string,
      { fields: string[]; tags: string[]; notetypeId: Id<"flashcardNotetypes"> }
    >();
    const ntCache = new Map<
      string,
      {
        name: string;
        fields: string[];
        isCloze: boolean;
        templates: { name: string; ord: number; qfmt: string; afmt: string }[];
      }
    >();

    const hydrateCard = async (card: (typeof allCards)[number]) => {
      let note = noteCache.get(card.noteId);
      if (!note) {
        const doc = await ctx.db.get(card.noteId);
        if (!doc || doc.archivedAt !== undefined) return null;
        note = {
          fields: doc.fields,
          tags: doc.tags,
          notetypeId: doc.notetypeId,
        };
        noteCache.set(card.noteId, note);
      }
      let nt = ntCache.get(note.notetypeId);
      if (!nt) {
        const ntDoc = await ctx.db.get(note.notetypeId);
        if (!ntDoc) return null;
        nt = {
          name: ntDoc.name,
          fields: ntDoc.fields,
          isCloze: ntDoc.isCloze,
          templates: ntDoc.templates,
        };
        ntCache.set(note.notetypeId, nt);
      }

      const tmpl = nt.isCloze
        ? nt.templates[0]
        : (nt.templates.find((t) => t.ord === card.templateOrd) ??
          nt.templates[0]);

      return {
        card,
        noteId: card.noteId,
        fields: note.fields,
        fieldNames: nt.fields,
        notetypeName: nt.name,
        isCloze: nt.isCloze,
        templateName: tmpl?.name ?? `Card ${card.templateOrd + 1}`,
        qfmt: tmpl?.qfmt ?? "",
        tags: note.tags,
      };
    };

    const needle = search?.trim().toLowerCase() ?? "";
    const items = [];

    if (!needle) {
      const slice = allCards.slice(safeOffset, safeOffset + pageSize);
      for (const card of slice) {
        const hydrated = await hydrateCard(card);
        if (hydrated) items.push(hydrated);
      }
      return {
        items,
        totalCount: allCards.length,
        hasMore: safeOffset + pageSize < allCards.length,
      };
    }

    // With a search term, scan across the full deck until we have enough
    // matches for the requested window + 1 to know if more exist.
    let matched = 0;
    let hasMore = false;
    for (const card of allCards) {
      const hydrated = await hydrateCard(card);
      if (!hydrated) continue;
      const hay =
        `${hydrated.fields.join(" ")} ${hydrated.tags.join(" ")}`.toLowerCase();
      if (!hay.includes(needle)) continue;
      if (matched >= safeOffset) {
        if (items.length < pageSize) {
          items.push(hydrated);
        } else {
          hasMore = true;
          break;
        }
      }
      matched += 1;
    }

    return {
      items,
      totalCount: allCards.length,
      hasMore,
    };
  },
});

// ── Media storage (images + audio inside Convex File Storage) ──────────────

export const generateMediaUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    return await ctx.storage.generateUploadUrl();
  },
});

export const generateMediaUploadUrlsBatch = mutation({
  args: { count: v.number() },
  handler: async (ctx, { count }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const safeCount = Math.max(1, Math.min(30, Math.floor(count)));
    const urls: string[] = [];
    for (let i = 0; i < safeCount; i++) {
      urls.push(await ctx.storage.generateUploadUrl());
    }
    return urls;
  },
});

export const registerMediaBatch = mutation({
  args: {
    items: v.array(
      v.object({
        filename: v.string(),
        storageId: v.id("_storage"),
        contentType: v.string(),
      }),
    ),
  },
  handler: async (ctx, { items }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const now = Date.now();
    let registered = 0;
    let failed = 0;

    for (const item of items.slice(0, 60)) {
      const cleanName = normalizeMediaName(item.filename);
      if (!cleanName) {
        await ctx.storage.delete(item.storageId);
        failed += 1;
        continue;
      }
      const meta = await ctx.db.system.get(item.storageId);
      if (!meta) {
        failed += 1;
        continue;
      }
      const effectiveType = item.contentType || meta.contentType || "";
      if (
        !isAllowedFlashcardMediaMime(effectiveType) ||
        meta.size > MAX_MEDIA_BYTES
      ) {
        await ctx.storage.delete(item.storageId);
        failed += 1;
        continue;
      }
      const existing = await ctx.db
        .query("flashcardMedia")
        .withIndex("by_user_filename", (q) =>
          q.eq("userId", userId).eq("filename", cleanName),
        )
        .first();
      if (existing) {
        if (existing.storageId !== item.storageId) {
          await ctx.storage.delete(item.storageId);
        }
        registered += 1;
        continue;
      }
      await ctx.db.insert("flashcardMedia", {
        userId,
        filename: cleanName,
        storageId: item.storageId,
        contentType: effectiveType,
        bytes: meta.size,
        createdAt: now,
      });
      registered += 1;
    }

    return { registered, failed };
  },
});

function normalizeMediaName(raw: string): string {
  return raw.trim().normalize("NFC");
}

function escapeMediaNameForLookup(raw: string): string {
  return normalizeMediaName(raw).toLowerCase();
}

export const registerMedia = mutation({
  args: {
    filename: v.string(),
    storageId: v.id("_storage"),
    contentType: v.string(),
  },
  handler: async (ctx, { filename, storageId, contentType }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();

    const cleanName = normalizeMediaName(filename);
    if (!cleanName) throw appError("INVALID_INPUT", "Invalid media filename.");

    const meta = await ctx.db.system.get(storageId);
    if (!meta) throw appError("NOT_FOUND", "Uploaded media file not found.");
    const effectiveType = contentType || meta.contentType || "";
    if (!isAllowedFlashcardMediaMime(effectiveType)) {
      await ctx.storage.delete(storageId);
      throw appError(
        "INVALID_INPUT",
        "Only image and audio media files are supported in flashcard decks.",
      );
    }
    if (meta.size > MAX_MEDIA_BYTES) {
      await ctx.storage.delete(storageId);
      throw appError("INVALID_INPUT", "Media file exceeds 15 MB limit.");
    }

    const existing = await ctx.db
      .query("flashcardMedia")
      .withIndex("by_user_filename", (q) =>
        q.eq("userId", userId).eq("filename", cleanName),
      )
      .first();
    if (existing) {
      if (existing.storageId !== storageId) {
        await ctx.storage.delete(storageId);
      }
      return existing._id;
    }

    return await ctx.db.insert("flashcardMedia", {
      userId,
      filename: cleanName,
      storageId,
      contentType: effectiveType,
      bytes: meta.size,
      createdAt: Date.now(),
    });
  },
});

export const getExistingMediaNames = query({
  args: { filenames: v.array(v.string()) },
  handler: async (ctx, { filenames }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const existing: string[] = [];
    for (const rawName of filenames.slice(0, 500)) {
      const name = normalizeMediaName(rawName);
      if (!name) continue;
      const row = await ctx.db
        .query("flashcardMedia")
        .withIndex("by_user_filename", (q) =>
          q.eq("userId", userId).eq("filename", name),
        )
        .first();
      if (row) existing.push(name);
    }
    return existing;
  },
});

export const resolveMediaUrls = query({
  args: { filenames: v.array(v.string()) },
  handler: async (ctx, { filenames }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return {};
    const out: Record<string, string> = {};
    const unique = Array.from(
      new Set(filenames.map((n) => n.trim()).filter(Boolean)),
    ).slice(0, 100);
    let lowerCache: Map<string, { storageId: Id<"_storage"> }> | null = null;

    for (const rawName of unique) {
      const nfcName = normalizeMediaName(rawName);
      let row: { storageId: Id<"_storage"> } | null = await ctx.db
        .query("flashcardMedia")
        .withIndex("by_user_filename", (q) =>
          q.eq("userId", userId).eq("filename", nfcName),
        )
        .first();
      // Fallback for Windows/macOS case or NFD/NFC differences (common in German decks).
      if (!row) {
        if (!lowerCache) {
          const allRows = await ctx.db
            .query("flashcardMedia")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .collect();
          lowerCache = new Map(
            allRows.map((m) => [escapeMediaNameForLookup(m.filename), m]),
          );
        }
        row = lowerCache.get(escapeMediaNameForLookup(rawName)) ?? null;
      }
      if (row) {
        const url = await ctx.storage.getUrl(row.storageId);
        if (url) {
          out[rawName] = url;
          out[nfcName] = url;
        }
      }
    }
    return out;
  },
});

// ── Chunked .apkg import mutations ──────────────────────────────────────────

export const importDecks = mutation({
  args: {
    decks: v.array(
      v.object({
        ankiDeckId: v.string(),
        name: v.string(),
        description: v.optional(v.string()),
        desiredRetention: v.optional(v.number()),
        learningSteps: v.optional(v.array(v.string())),
        relearningSteps: v.optional(v.array(v.string())),
        newPerDay: v.optional(v.number()),
        reviewsPerDay: v.optional(v.number()),
        maximumInterval: v.optional(v.number()),
        buryNewSiblings: v.optional(v.boolean()),
        buryReviewSiblings: v.optional(v.boolean()),
        fsrsWeights: v.optional(v.array(v.number())),
      }),
    ),
  },
  handler: async (ctx, { decks }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const mapping: Record<string, Id<"flashcardDecks">> = {};
    const now = Date.now();

    for (const d of decks) {
      const cleanName = d.name
        .split("::")
        .map((p) => p.trim())
        .filter(Boolean)
        .join("::");
      if (!cleanName) continue;
      const existing = (
        await ctx.db
          .query("flashcardDecks")
          .withIndex("by_user_name", (q) =>
            q.eq("userId", userId).eq("name", cleanName),
          )
          .collect()
      ).find((deckRow) => deckRow.archivedAt === undefined);
      if (existing) {
        mapping[d.ankiDeckId] = existing._id;
        continue;
      }
      const id = await ctx.db.insert("flashcardDecks", {
        userId,
        name: cleanName,
        description: d.description?.trim() || undefined,
        ankiDeckId: d.ankiDeckId,
        desiredRetention:
          d.desiredRetention !== undefined &&
          Number.isFinite(d.desiredRetention)
            ? Math.max(0.7, Math.min(0.99, d.desiredRetention))
            : 0.9,
        learningSteps:
          d.learningSteps && d.learningSteps.length > 0
            ? d.learningSteps
            : ["1m", "10m"],
        relearningSteps:
          d.relearningSteps && d.relearningSteps.length > 0
            ? d.relearningSteps
            : ["10m"],
        newPerDay:
          d.newPerDay !== undefined && Number.isFinite(d.newPerDay)
            ? Math.max(0, Math.min(9999, Math.floor(d.newPerDay)))
            : 20,
        reviewsPerDay:
          d.reviewsPerDay !== undefined && Number.isFinite(d.reviewsPerDay)
            ? Math.max(0, Math.min(9999, Math.floor(d.reviewsPerDay)))
            : 200,
        maximumInterval:
          d.maximumInterval !== undefined && Number.isFinite(d.maximumInterval)
            ? Math.max(1, Math.min(36500, Math.floor(d.maximumInterval)))
            : 36500,
        enableFuzz: true,
        buryNewSiblings: d.buryNewSiblings ?? true,
        buryReviewSiblings: d.buryReviewSiblings ?? true,
        rolloverHour: 4,
        fsrsWeights:
          d.fsrsWeights && d.fsrsWeights.length === 21
            ? d.fsrsWeights
            : undefined,
        createdAt: now,
        updatedAt: now,
      });
      mapping[d.ankiDeckId] = id;
    }

    return mapping;
  },
});

export const importNotetypes = mutation({
  args: {
    notetypes: v.array(
      v.object({
        ankiModelId: v.string(),
        name: v.string(),
        isCloze: v.boolean(),
        fields: v.array(v.string()),
        css: v.string(),
        templates: v.array(
          v.object({
            name: v.string(),
            qfmt: v.string(),
            afmt: v.string(),
            ord: v.number(),
          }),
        ),
      }),
    ),
  },
  handler: async (ctx, { notetypes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const mapping: Record<string, Id<"flashcardNotetypes">> = {};
    const now = Date.now();

    for (const nt of notetypes) {
      const existing = await ctx.db
        .query("flashcardNotetypes")
        .withIndex("by_user_ankiId", (q) =>
          q.eq("userId", userId).eq("ankiModelId", nt.ankiModelId),
        )
        .first();
      if (existing) {
        mapping[nt.ankiModelId] = existing._id;
        continue;
      }
      const id = await ctx.db.insert("flashcardNotetypes", {
        userId,
        name: nt.name || "Imported Note",
        ankiModelId: nt.ankiModelId,
        isCloze: nt.isCloze,
        fields: nt.fields.length > 0 ? nt.fields : ["Front", "Back"],
        css: nt.css ?? "",
        templates:
          nt.templates.length > 0
            ? nt.templates
            : [
                {
                  name: "Card 1",
                  ord: 0,
                  qfmt: "{{Front}}",
                  afmt: "{{FrontSide}}<hr id=answer>{{Back}}",
                },
              ],
        createdAt: now,
      });
      mapping[nt.ankiModelId] = id;
    }

    return mapping;
  },
});

export const importNoteCardsBatch = mutation({
  args: {
    notes: v.array(
      v.object({
        ankiNoteId: v.string(),
        guid: v.string(),
        notetypeId: v.id("flashcardNotetypes"),
        fields: v.array(v.string()),
        tags: v.array(v.string()),
      }),
    ),
    cards: v.array(
      v.object({
        ankiCardId: v.string(),
        ankiNoteId: v.string(),
        deckId: v.id("flashcardDecks"),
        templateOrd: v.number(),
        state: v.union(
          v.literal("new"),
          v.literal("learning"),
          v.literal("review"),
          v.literal("relearning"),
        ),
        queue: v.union(
          v.literal("new"),
          v.literal("learning"),
          v.literal("review"),
          v.literal("suspended"),
          v.literal("buried"),
        ),
        dueAt: v.number(),
        newOrder: v.number(),
        stability: v.number(),
        difficulty: v.number(),
        scheduledDays: v.number(),
        learningStep: v.number(),
        reps: v.number(),
        lapses: v.number(),
        easeFactor: v.optional(v.number()),
        lastReviewAt: v.optional(v.number()),
        flags: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { notes, cards }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const now = Date.now();
    const noteIdMap = new Map<string, Id<"flashcardNotes">>();
    let notesImported = 0;
    let notesSkipped = 0;
    let cardsImported = 0;

    // Verify ownership of referenced notetypes and decks up front.
    const checkedNotetypes = new Set<string>();
    const checkedDecks = new Set<string>();
    for (const n of notes) {
      if (!checkedNotetypes.has(n.notetypeId)) {
        const doc = await ctx.db.get(n.notetypeId);
        if (!doc || doc.userId !== userId) {
          throw appError("NOT_FOUND", "Referenced note type not found.");
        }
        checkedNotetypes.add(n.notetypeId);
      }
    }
    for (const c of cards) {
      if (!checkedDecks.has(c.deckId)) {
        const doc = await ctx.db.get(c.deckId);
        if (!doc || doc.userId !== userId) throw DECK_NOT_FOUND();
        checkedDecks.add(c.deckId);
      }
    }

    for (const n of notes) {
      const existing = (
        await ctx.db
          .query("flashcardNotes")
          .withIndex("by_user_guid", (q) =>
            q.eq("userId", userId).eq("guid", n.guid),
          )
          .collect()
      ).find((doc) => doc.archivedAt === undefined);
      if (existing) {
        noteIdMap.set(n.ankiNoteId, existing._id);
        notesSkipped += 1;
        continue;
      }
      const id = await ctx.db.insert("flashcardNotes", {
        userId,
        notetypeId: n.notetypeId,
        guid: n.guid,
        fields: n.fields,
        tags: n.tags,
        createdAt: now,
        updatedAt: now,
      });
      noteIdMap.set(n.ankiNoteId, id);
      notesImported += 1;
    }

    for (const c of cards) {
      const noteId = noteIdMap.get(c.ankiNoteId);
      if (!noteId) continue;

      const existingCards = await ctx.db
        .query("flashcards")
        .withIndex("by_note", (q) => q.eq("noteId", noteId))
        .collect();
      if (
        existingCards.some(
          (ec) =>
            ec.archivedAt === undefined && ec.templateOrd === c.templateOrd,
        )
      ) {
        continue;
      }

      await ctx.db.insert("flashcards", {
        userId,
        deckId: c.deckId,
        noteId,
        templateOrd: c.templateOrd,
        state: c.state,
        queue: c.queue,
        dueAt: Number.isFinite(c.dueAt) ? c.dueAt : now,
        newOrder: Number.isFinite(c.newOrder) ? c.newOrder : 0,
        stability: Number.isFinite(c.stability) ? Math.max(0, c.stability) : 0,
        difficulty: Number.isFinite(c.difficulty)
          ? Math.max(0, Math.min(10, c.difficulty))
          : 0,
        scheduledDays: Number.isFinite(c.scheduledDays)
          ? Math.max(0, c.scheduledDays)
          : 0,
        learningStep: Math.max(0, Math.floor(c.learningStep)),
        reps: Math.max(0, Math.floor(c.reps)),
        lapses: Math.max(0, Math.floor(c.lapses)),
        easeFactor: c.easeFactor,
        lastReviewAt: c.lastReviewAt,
        ankiCardId: c.ankiCardId,
        flags: c.flags,
        createdAt: now,
        updatedAt: now,
      });
      cardsImported += 1;
    }

    return { notesImported, notesSkipped, cardsImported };
  },
});

/**
 * Paginated .apkg export pipeline: safe for decks with 10,000+ cards and
 * 100,000+ revlogs without ever hitting Convex's 8,192 array return limit.
 */
export const getExportMetadata = query({
  args: {
    deckId: v.optional(v.id("flashcardDecks")),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, { deckId, tzOffsetMinutes = 0 }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const allDecks = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((d) => d.archivedAt === undefined);

    const targetDecks = deckId
      ? (() => {
          const root = allDecks.find((d) => d._id === deckId);
          if (!root) return [];
          return allDecks.filter(
            (d) => d._id === root._id || d.name.startsWith(`${root.name}::`),
          );
        })()
      : allDecks;
    if (targetDecks.length === 0) return null;

    const notetypes = await ctx.db
      .query("flashcardNotetypes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const now = Date.now();
    const todayKeyByDeck: Record<string, string> = {};
    for (const d of targetDecks) {
      todayKeyByDeck[d._id] = computeStudyDayKey(
        now,
        tzOffsetMinutes,
        d.rolloverHour,
      );
    }

    return {
      decks: targetDecks,
      notetypes,
      todayKeyByDeck,
    };
  },
});

export const getExportCardsPage = query({
  args: {
    deckId: v.id("flashcardDecks"),
    todayKey: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { deckId, todayKey, paginationOpts }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { cards: [], notes: [], isDone: true, continueCursor: "" };
    }
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      return { cards: [], notes: [], isDone: true, continueCursor: "" };
    }

    const page = await ctx.db
      .query("flashcards")
      .withIndex("by_deck", (q) => q.eq("deckId", deckId))
      .paginate(paginationOpts);

    const effectiveDayKey =
      todayKey ?? computeStudyDayKey(Date.now(), 0, deck.rolloverHour);
    const activeCards = page.page
      .filter((c) => c.archivedAt === undefined)
      .map((c) => ({
        ...c,
        queue: effectiveQueue(c, effectiveDayKey),
      }));

    const seenNotes = new Set<Id<"flashcardNotes">>();
    const notes = [];
    for (const c of activeCards) {
      if (seenNotes.has(c.noteId)) continue;
      seenNotes.add(c.noteId);
      const n = await ctx.db.get(c.noteId);
      if (n && n.userId === userId && n.archivedAt === undefined) {
        notes.push(n);
      }
    }

    return {
      cards: activeCards,
      notes,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const getExportRevlogsPage = query({
  args: {
    deckId: v.id("flashcardDecks"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { deckId, paginationOpts }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { revlogs: [], isDone: true, continueCursor: "" };
    }
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      return { revlogs: [], isDone: true, continueCursor: "" };
    }

    const page = await ctx.db
      .query("flashcardRevlogs")
      .withIndex("by_deck_day", (q) => q.eq("deckId", deckId))
      .paginate(paginationOpts);

    return {
      revlogs: page.page.map((r) => ({
        cardId: r.cardId,
        rating: r.rating,
        prevState: r.prevState,
        prevScheduledDays: r.prevScheduledDays,
        newScheduledDays: r.newScheduledDays,
        durationMs: r.durationMs,
        reviewedAt: r.reviewedAt,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const getExportBundle = query({
  args: { deckId: v.optional(v.id("flashcardDecks")) },
  handler: async (ctx, { deckId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const allDecks = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((d) => d.archivedAt === undefined);

    const targetDecks = deckId
      ? (() => {
          const root = allDecks.find((d) => d._id === deckId);
          if (!root) return [];
          return allDecks.filter(
            (d) => d._id === root._id || d.name.startsWith(`${root.name}::`),
          );
        })()
      : allDecks;
    if (targetDecks.length === 0) return null;

    const targetDeckIds = new Set(targetDecks.map((d) => d._id));
    const now = Date.now();
    const cards: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const d of targetDecks) {
      const todayKey = computeStudyDayKey(now, 0, d.rolloverHour);
      const deckCards = (
        await ctx.db
          .query("flashcards")
          .withIndex("by_deck", (q) => q.eq("deckId", d._id))
          .collect()
      )
        .filter((c) => c.archivedAt === undefined)
        .map((c) => ({
          ...c,
          queue: effectiveQueue(c, todayKey),
        }));
      cards.push(...deckCards);
    }

    const noteIds = new Set(cards.map((c) => c.noteId as Id<"flashcardNotes">));
    const notes = [];
    const notetypeIds = new Set<Id<"flashcardNotetypes">>();
    for (const nid of noteIds) {
      const n = await ctx.db.get(nid);
      if (n && n.userId === userId) {
        notes.push(n);
        notetypeIds.add(n.notetypeId);
      }
    }

    const notetypes = [];
    for (const ntid of notetypeIds) {
      const nt = await ctx.db.get(ntid);
      if (nt && nt.userId === userId) notetypes.push(nt);
    }

    // Include media filenames referenced in exported notes, CSS, and templates.
    const rawText = [
      ...notes.flatMap((n) => n.fields),
      ...notetypes.flatMap((nt) => [
        nt.css,
        ...nt.templates.flatMap((t) => [t.qfmt, t.afmt]),
      ]),
    ]
      .join(" ")
      .normalize("NFC")
      .toLowerCase();
    const mediaRows = await ctx.db
      .query("flashcardMedia")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const usedMedia = [];
    for (const m of mediaRows) {
      const needle = m.filename.normalize("NFC").toLowerCase();
      let encoded: string;
      try {
        encoded = encodeURIComponent(m.filename).toLowerCase();
      } catch {
        encoded = needle;
      }
      if (rawText.includes(needle) || rawText.includes(encoded)) {
        const url = await ctx.storage.getUrl(m.storageId);
        if (url) usedMedia.push({ filename: m.filename, url });
      }
    }

    const revlogs = (
      await ctx.db
        .query("flashcardRevlogs")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((r) => targetDeckIds.has(r.deckId));

    return {
      decks: targetDecks,
      notetypes,
      notes,
      cards,
      revlogs,
      media: usedMedia,
    };
  },
});

export const getStats = query({
  args: { tzOffsetMinutes: v.number() },
  handler: async (ctx, { tzOffsetMinutes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const now = Date.now();
    const todayKey = computeStudyDayKey(now, tzOffsetMinutes, 4);

    const [rawDecks, rawCards, revlogs] = await Promise.all([
      ctx.db
        .query("flashcardDecks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("flashcards")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("flashcardRevlogs")
        .withIndex("by_user_reviewedAt", (q) =>
          q.eq("userId", userId).gte("reviewedAt", now - 30 * 86_400_000),
        )
        .collect(),
    ]);
    const activeDeckIds = new Set(
      rawDecks.filter((d) => d.archivedAt === undefined).map((d) => d._id),
    );
    const cards = rawCards.filter(
      (c) => c.archivedAt === undefined && activeDeckIds.has(c.deckId),
    );

    let newCards = 0;
    let learningCards = 0;
    let youngCards = 0;
    let matureCards = 0;
    for (const c of cards) {
      if (c.state === "new") newCards += 1;
      else if (c.state === "learning" || c.state === "relearning")
        learningCards += 1;
      else if (c.scheduledDays >= 21) matureCards += 1;
      else youngCards += 1;
    }

    const byDay = new Map<string, number>();
    let todayCount = 0;
    let passCount = 0;
    for (const rl of revlogs) {
      byDay.set(rl.studyDayKey, (byDay.get(rl.studyDayKey) ?? 0) + 1);
      if (rl.studyDayKey === todayKey) todayCount += 1;
      if (rl.rating >= 2) passCount += 1;
    }

    // Compute last 14 days activity bars
    const days: { dateKey: string; count: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const key = computeStudyDayKey(now - i * 86_400_000, tzOffsetMinutes, 4);
      days.push({ dateKey: key, count: byDay.get(key) ?? 0 });
    }

    return {
      totalCards: cards.length,
      newCards,
      learningCards,
      youngCards,
      matureCards,
      todayCount,
      retentionPct:
        revlogs.length > 0
          ? Math.round((passCount / revlogs.length) * 100)
          : null,
      days,
    };
  },
});
