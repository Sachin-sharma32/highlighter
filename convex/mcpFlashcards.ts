import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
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

const LEARN_AHEAD_MS = 20 * 60 * 1000;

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

function effectiveQueue(
  card: {
    queue: CardQueueName;
    state: CardStateName;
    buriedUntilDayKey?: string;
  },
  todayKey: string,
): CardQueueName {
  if (card.queue === "buried" && card.buriedUntilDayKey !== todayKey) {
    if (card.state === "new") return "new";
    if (card.state === "review") return "review";
    return "learning";
  }
  return card.queue;
}

export function extractClozeOrdinals(fields: string[]): number[] {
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

export function generateGuid(): string {
  const chars =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 10; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export async function ensureBuiltinNotetype(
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

/* ===========================
   DECKS
   =========================== */

export const listDecks = internalQuery({
  args: { userId: v.id("users"), tzOffsetMinutes: v.optional(v.number()) },
  handler: async (ctx, { userId, tzOffsetMinutes = 0 }) => {
    const now = Date.now();
    const decks = (
      await ctx.db
        .query("flashcardDecks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((d) => d.archivedAt === undefined);

    const out = await Promise.all(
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
        let learningCount = 0;
        let reviewRaw = 0;
        let suspendedCount = 0;
        for (const c of cards) {
          const q = effectiveQueue(c, todayKey);
          if (q === "suspended") suspendedCount += 1;
          else if (q === "new") newRaw += 1;
          else if (q === "learning" && c.dueAt < dayEndMs) learningCount += 1;
          else if (q === "review" && c.dueAt < dayEndMs) reviewRaw += 1;
        }
        return {
          id: deck._id,
          name: deck.name,
          description: deck.description,
          totalCards: cards.length,
          newCount: Math.min(
            newRaw,
            Math.max(0, deck.newPerDay - newStudiedToday),
          ),
          learningCount,
          reviewCount: Math.min(
            reviewRaw,
            Math.max(0, deck.reviewsPerDay - reviewStudiedToday),
          ),
          suspendedCount,
          desiredRetention: deck.desiredRetention,
          newPerDay: deck.newPerDay,
          reviewsPerDay: deck.reviewsPerDay,
          learningSteps: deck.learningSteps,
          relearningSteps: deck.relearningSteps,
          maximumInterval: deck.maximumInterval,
          buryNewSiblings: deck.buryNewSiblings,
          buryReviewSiblings: deck.buryReviewSiblings,
          maxAnswerSeconds: deck.maxAnswerSeconds ?? 60,
          autoFailOnTimeout: deck.autoFailOnTimeout ?? false,
        };
      }),
    );
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  },
});

export const createDeck = internalMutation({
  args: {
    userId: v.id("users"),
    name: v.string(),
    description: v.optional(v.string()),
  },
  handler: async (ctx, { userId, name, description }) => {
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
    if (existing)
      return { id: existing._id, name: existing.name, created: false };

    const now = Date.now();
    const id = await ctx.db.insert("flashcardDecks", {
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
      maxAnswerSeconds: 60,
      autoFailOnTimeout: false,
      createdAt: now,
      updatedAt: now,
    });
    return { id, name: clean, created: true };
  },
});

export const updateDeck = internalMutation({
  args: {
    userId: v.id("users"),
    deckId: v.id("flashcardDecks"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    desiredRetention: v.optional(v.number()),
    newPerDay: v.optional(v.number()),
    reviewsPerDay: v.optional(v.number()),
    buryNewSiblings: v.optional(v.boolean()),
    buryReviewSiblings: v.optional(v.boolean()),
    maxAnswerSeconds: v.optional(v.number()),
    autoFailOnTimeout: v.optional(v.boolean()),
  },
  handler: async (ctx, { userId, deckId, ...args }) => {
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId) {
      throw appError("NOT_FOUND", "Flashcard deck not found.");
    }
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
    if (args.description !== undefined)
      patch.description = args.description.trim() || undefined;
    if (args.desiredRetention !== undefined)
      patch.desiredRetention = Math.max(
        0.7,
        Math.min(0.99, args.desiredRetention),
      );
    if (args.newPerDay !== undefined)
      patch.newPerDay = Math.max(0, Math.min(9999, Math.floor(args.newPerDay)));
    if (args.reviewsPerDay !== undefined)
      patch.reviewsPerDay = Math.max(
        0,
        Math.min(9999, Math.floor(args.reviewsPerDay)),
      );
    if (args.buryNewSiblings !== undefined)
      patch.buryNewSiblings = args.buryNewSiblings;
    if (args.buryReviewSiblings !== undefined)
      patch.buryReviewSiblings = args.buryReviewSiblings;
    if (args.maxAnswerSeconds !== undefined)
      patch.maxAnswerSeconds = Math.max(
        0,
        Math.min(600, Math.floor(args.maxAnswerSeconds)),
      );
    if (args.autoFailOnTimeout !== undefined)
      patch.autoFailOnTimeout = args.autoFailOnTimeout;

    await ctx.db.patch(deckId, patch);
    return { ok: true, id: deckId };
  },
});

export const deleteDeck = internalMutation({
  args: { userId: v.id("users"), deckId: v.id("flashcardDecks") },
  handler: async (ctx, { userId, deckId }) => {
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Flashcard deck not found.");
    }
    const cards = (
      await ctx.db
        .query("flashcards")
        .withIndex("by_deck", (q) => q.eq("deckId", deckId))
        .collect()
    ).filter((c) => c.archivedAt === undefined);
    await ctx.db.patch(deckId, { archivedAt: Date.now() });
    return { ok: true, deletedCards: cards.length };
  },
});

/* ===========================
   NOTE TYPES
   =========================== */

export const listNotetypes = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const list = await ctx.db
      .query("flashcardNotetypes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return list
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((nt) => ({
        id: nt._id,
        name: nt.name,
        isCloze: nt.isCloze,
        fields: nt.fields,
        templates: nt.templates,
      }));
  },
});

export const createNotetype = internalMutation({
  args: {
    userId: v.id("users"),
    name: v.string(),
    isCloze: v.optional(v.boolean()),
    fields: v.array(v.string()),
    css: v.optional(v.string()),
    templates: v.array(
      v.object({ name: v.string(), qfmt: v.string(), afmt: v.string() }),
    ),
  },
  handler: async (
    ctx,
    { userId, name, isCloze = false, fields, css, templates },
  ) => {
    const cleanName = name.trim();
    const cleanFields = fields.map((f) => f.trim()).filter(Boolean);
    if (!cleanName || cleanFields.length === 0 || templates.length === 0) {
      throw appError(
        "INVALID_INPUT",
        "Name, fields, and templates are required.",
      );
    }
    const id = await ctx.db.insert("flashcardNotetypes", {
      userId,
      name: cleanName,
      isCloze,
      fields: cleanFields,
      css:
        css ??
        `.card { font-family: -apple-system, sans-serif; font-size: 20px; text-align: center; background: transparent; }`,
      templates: templates.slice(0, 12).map((t, idx) => ({
        name: t.name.trim() || `Card ${idx + 1}`,
        ord: idx,
        qfmt: t.qfmt,
        afmt: t.afmt,
      })),
      createdAt: Date.now(),
    });
    return { id, name: cleanName };
  },
});

/* ===========================
   CARDS & NOTES
   =========================== */

export const listCards = internalQuery({
  args: {
    userId: v.id("users"),
    deckId: v.optional(v.id("flashcardDecks")),
    search: v.optional(v.string()),
    state: v.optional(
      v.union(
        v.literal("new"),
        v.literal("learning"),
        v.literal("review"),
        v.literal("relearning"),
        v.literal("suspended"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, deckId, search, state, limit = 50 }) => {
    const cap = Math.max(1, Math.min(200, Math.floor(limit)));
    const cards = deckId
      ? await ctx.db
          .query("flashcards")
          .withIndex("by_deck", (q) => q.eq("deckId", deckId))
          .take(500)
      : await ctx.db
          .query("flashcards")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .take(500);

    const owned = cards.filter(
      (c) => c.userId === userId && c.archivedAt === undefined,
    );
    const needle = search?.trim().toLowerCase() ?? "";
    const out = [];

    for (const c of owned) {
      if (state === "suspended" && c.queue !== "suspended") continue;
      if (state && state !== "suspended" && c.state !== state) continue;
      const note = await ctx.db.get(c.noteId);
      if (!note) continue;
      if (needle) {
        const hay =
          `${note.fields.join(" ")} ${note.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      const nt = await ctx.db.get(note.notetypeId);
      out.push({
        cardId: c._id,
        noteId: note._id,
        deckId: c.deckId,
        notetypeName: nt?.name ?? "Unknown",
        fieldNames: nt?.fields ?? [],
        fields: note.fields,
        tags: note.tags,
        templateOrd: c.templateOrd,
        state: c.state,
        queue: c.queue,
        dueAt: c.dueAt,
        scheduledDays: c.scheduledDays,
        stability: c.stability,
        difficulty: c.difficulty,
        reps: c.reps,
        lapses: c.lapses,
        flags: c.flags ?? 0,
        sourceHighlightId: note.sourceHighlightId,
      });
      if (out.length >= cap) break;
    }

    return out;
  },
});

export const createCardsBulk = internalMutation({
  args: {
    userId: v.id("users"),
    deckId: v.id("flashcardDecks"),
    cards: v.array(
      v.object({
        kind: v.optional(
          v.union(
            v.literal("basic"),
            v.literal("basic-reversed"),
            v.literal("cloze"),
          ),
        ),
        front: v.optional(v.string()),
        back: v.optional(v.string()),
        notetypeId: v.optional(v.id("flashcardNotetypes")),
        fields: v.optional(v.array(v.string())),
        tags: v.optional(v.array(v.string())),
        sourceHighlightId: v.optional(v.id("highlights")),
      }),
    ),
  },
  handler: async (ctx, { userId, deckId, cards }) => {
    const deck = await ctx.db.get(deckId);
    if (!deck || deck.userId !== userId) {
      throw appError("NOT_FOUND", "Flashcard deck not found.");
    }
    const now = Date.now();
    const created: {
      noteId: Id<"flashcardNotes">;
      cardIds: Id<"flashcards">[];
    }[] = [];

    for (const item of cards.slice(0, 100)) {
      let notetypeId: Id<"flashcardNotetypes">;
      let fields: string[];
      let ords: number[];

      if (item.notetypeId) {
        const nt = await ctx.db.get(item.notetypeId);
        if (!nt || nt.userId !== userId) {
          throw appError("NOT_FOUND", "Note type not found.");
        }
        notetypeId = nt._id;
        const raw = item.fields ?? [item.front ?? "", item.back ?? ""];
        fields = nt.fields.map((_f, idx) => raw[idx] ?? "");
        ords = nt.isCloze
          ? extractClozeOrdinals(fields)
          : nt.templates.length > 0
            ? nt.templates.map((t) => t.ord)
            : [0];
      } else {
        const kind = item.kind ?? "basic";
        const front = (item.front ?? item.fields?.[0] ?? "").trim();
        const back = (item.back ?? item.fields?.[1] ?? "").trim();
        if (!front) continue;
        notetypeId = await ensureBuiltinNotetype(ctx, userId, kind);
        fields = [front, back];
        ords =
          kind === "cloze"
            ? extractClozeOrdinals([front])
            : kind === "basic-reversed"
              ? [0, 1]
              : [0];
      }

      const noteId = await ctx.db.insert("flashcardNotes", {
        userId,
        notetypeId,
        guid: generateGuid(),
        fields,
        tags: (item.tags ?? []).map((t) => t.trim()).filter(Boolean),
        sourceHighlightId: item.sourceHighlightId,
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
          newOrder: now + created.length * 10 + i,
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
      created.push({ noteId, cardIds });
    }

    return {
      notesCreated: created.length,
      cardsCreated: created.reduce((s, n) => s + n.cardIds.length, 0),
      items: created,
    };
  },
});

export const updateNote = internalMutation({
  args: {
    userId: v.id("users"),
    noteId: v.id("flashcardNotes"),
    fields: v.optional(v.array(v.string())),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { userId, noteId, fields, tags }) => {
    const note = await ctx.db.get(noteId);
    if (!note || note.userId !== userId) {
      throw appError("NOT_FOUND", "Flashcard note not found.");
    }
    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (fields !== undefined) patch.fields = fields;
    if (tags !== undefined)
      patch.tags = tags.map((t) => t.trim()).filter(Boolean);
    await ctx.db.patch(noteId, patch);
    return { ok: true, noteId };
  },
});

export const deleteNotes = internalMutation({
  args: {
    userId: v.id("users"),
    noteIds: v.array(v.id("flashcardNotes")),
  },
  handler: async (ctx, { userId, noteIds }) => {
    const now = Date.now();
    let deletedNotes = 0;
    let deletedCards = 0;
    for (const noteId of Array.from(new Set(noteIds)).slice(0, 150)) {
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

export const setCardActions = internalMutation({
  args: {
    userId: v.id("users"),
    cardIds: v.array(v.id("flashcards")),
    action: v.union(
      v.literal("suspend"),
      v.literal("unsuspend"),
      v.literal("bury"),
      v.literal("unbury"),
      v.literal("reset"),
    ),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, { userId, cardIds, action, tzOffsetMinutes = 0 }) => {
    const nowMs = Date.now();
    const todayKey = computeStudyDayKey(nowMs, tzOffsetMinutes, 4);
    let updated = 0;
    for (const cardId of Array.from(new Set(cardIds)).slice(0, 200)) {
      const card = await ctx.db.get(cardId);
      if (!card || card.userId !== userId) continue;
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
      updated += 1;
    }
    return { updated };
  },
});

export const setCardFlag = internalMutation({
  args: {
    userId: v.id("users"),
    cardId: v.id("flashcards"),
    flag: v.number(),
  },
  handler: async (ctx, { userId, cardId, flag }) => {
    const card = await ctx.db.get(cardId);
    if (!card || card.userId !== userId) {
      throw appError("NOT_FOUND", "Flashcard not found.");
    }
    const safeFlag = Math.max(0, Math.min(7, Math.floor(flag)));
    await ctx.db.patch(cardId, {
      flags: safeFlag || undefined,
      updatedAt: Date.now(),
    });
    return { ok: true, flag: safeFlag };
  },
});

/* ===========================
   REVIEW QUEUE & STATS
   =========================== */

export const getReviewQueue = internalQuery({
  args: {
    userId: v.id("users"),
    deckId: v.id("flashcardDecks"),
    limit: v.optional(v.number()),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (ctx, { userId, deckId, limit = 10, tzOffsetMinutes = 0 }) => {
    const rootDeck = await ctx.db.get(deckId);
    if (
      !rootDeck ||
      rootDeck.userId !== userId ||
      rootDeck.archivedAt !== undefined
    ) {
      throw appError("NOT_FOUND", "Flashcard deck not found.");
    }
    const nowMs = Date.now();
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
    const [rawCards, todayLogs] = await Promise.all([
      ctx.db
        .query("flashcards")
        .withIndex("by_deck", (q) => q.eq("deckId", deckId))
        .collect(),
      ctx.db
        .query("flashcardRevlogs")
        .withIndex("by_deck_day", (q) =>
          q.eq("deckId", deckId).eq("studyDayKey", todayKey),
        )
        .collect(),
    ]);
    const cards = rawCards.filter((c) => c.archivedAt === undefined);
    const newUsed = new Set(
      todayLogs.filter((l) => l.prevState === "new").map((l) => l.cardId),
    ).size;
    const reviewUsed = new Set(
      todayLogs.filter((l) => l.prevState === "review").map((l) => l.cardId),
    ).size;
    const newLimitLeft = Math.max(0, rootDeck.newPerDay - newUsed);
    const reviewLimitLeft = Math.max(0, rootDeck.reviewsPerDay - reviewUsed);

    const learningDueNow: typeof cards = [];
    const learningAhead: typeof cards = [];
    const reviewDue: typeof cards = [];
    const newDue: typeof cards = [];

    for (const c of cards) {
      const q = effectiveQueue(c, todayKey);
      if (q === "suspended" || q === "buried") continue;
      if (q === "learning") {
        if (c.dueAt <= nowMs) learningDueNow.push(c);
        else if (c.dueAt < dayEndMs && c.dueAt <= nowMs + LEARN_AHEAD_MS) {
          learningAhead.push(c);
        }
      } else if (q === "review" && c.dueAt < dayEndMs) {
        reviewDue.push(c);
      } else if (q === "new") {
        newDue.push(c);
      }
    }

    learningDueNow.sort((a, b) => a.dueAt - b.dueAt);
    learningAhead.sort((a, b) => a.dueAt - b.dueAt);
    reviewDue.sort((a, b) => a.dueAt - b.dueAt);
    newDue.sort((a, b) => a.newOrder - b.newOrder || a.createdAt - b.createdAt);

    const due = [
      ...learningDueNow,
      ...reviewDue.slice(0, reviewLimitLeft),
      ...newDue.slice(0, newLimitLeft),
      ...learningAhead,
    ];
    const cap = Math.max(1, Math.min(50, Math.floor(limit)));
    const items = [];
    for (const c of due.slice(0, cap)) {
      const note = await ctx.db.get(c.noteId);
      if (!note) continue;
      const nt = await ctx.db.get(note.notetypeId);
      const previews = previewCardRatings(
        {
          cardId: c._id,
          state: c.state,
          dueAt: c.dueAt,
          stability: c.stability,
          difficulty: c.difficulty,
          scheduledDays: c.scheduledDays,
          learningStep: c.learningStep,
          reps: c.reps,
          lapses: c.lapses,
          lastReviewAt: c.lastReviewAt,
        },
        deckConfigOf(rootDeck, tzOffsetMinutes),
        nowMs,
      );
      items.push({
        cardId: c._id,
        noteId: note._id,
        state: c.state,
        fieldNames: nt?.fields ?? [],
        fields: note.fields,
        tags: note.tags,
        previews: {
          1: previews[1].intervalLabel,
          2: previews[2].intervalLabel,
          3: previews[3].intervalLabel,
          4: previews[4].intervalLabel,
        },
      });
    }
    return { deckName: rootDeck.name, totalDue: due.length, items };
  },
});

export const answerCard = internalMutation({
  args: {
    userId: v.id("users"),
    cardId: v.id("flashcards"),
    rating: v.union(v.literal(1), v.literal(2), v.literal(3), v.literal(4)),
    durationMs: v.optional(v.number()),
    tzOffsetMinutes: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { userId, cardId, rating, durationMs = 3000, tzOffsetMinutes = 0 },
  ) => {
    const card = await ctx.db.get(cardId);
    if (!card || card.userId !== userId || card.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Flashcard not found.");
    }
    const deck = await ctx.db.get(card.deckId);
    if (!deck || deck.userId !== userId || deck.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Flashcard deck not found.");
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
      cardId,
      newState: outcome.state,
      nextDueAt: outcome.dueAt,
      intervalLabel: outcome.intervalLabel,
    };
  },
});

export const getStats = internalQuery({
  args: { userId: v.id("users"), tzOffsetMinutes: v.optional(v.number()) },
  handler: async (ctx, { userId, tzOffsetMinutes = 0 }) => {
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
    const todayCount = revlogs.filter((r) => r.studyDayKey === todayKey).length;
    const passCount = revlogs.filter((r) => r.rating >= 2).length;
    return {
      totalCards: cards.length,
      newCards,
      learningCards,
      youngCards,
      matureCards,
      reviewedToday: todayCount,
      retentionPct30d:
        revlogs.length > 0
          ? Math.round((passCount / revlogs.length) * 100)
          : null,
    };
  },
});
