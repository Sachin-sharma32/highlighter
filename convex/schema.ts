import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

export default defineSchema({
  ...authTables,

  collections: defineTable({
    userId: v.id("users"),
    name: v.string(),
    archivedAt: v.optional(v.number()),
    archivedHighlightIds: v.optional(v.array(v.id("highlights"))),
    archivedNoteIds: v.optional(v.array(v.id("notes"))),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  settings: defineTable({
    userId: v.id("users"),
    highlightColors: v.any(),
    aiProvider: v.optional(
      v.union(
        v.literal("gemini"),
        v.literal("openai"),
        v.literal("anthropic"),
        v.literal("openrouter"),
        v.literal("groq"),
        v.literal("custom"),
      ),
    ),
    geminiApiKey: v.optional(v.string()),
    geminiModel: v.optional(v.string()),
    openaiApiKey: v.optional(v.string()),
    openaiModel: v.optional(v.string()),
    anthropicApiKey: v.optional(v.string()),
    anthropicModel: v.optional(v.string()),
    openrouterApiKey: v.optional(v.string()),
    openrouterModel: v.optional(v.string()),
    groqApiKey: v.optional(v.string()),
    groqModel: v.optional(v.string()),
    customAiBaseUrl: v.optional(v.string()),
    customAiApiKey: v.optional(v.string()),
    customAiModel: v.optional(v.string()),
    todoNotificationsEnabled: v.optional(v.boolean()),
    // Cloud TTS (free-tier BYOK + automatic Kokoro fallback)
    ttsEngine: v.optional(
      v.union(
        v.literal("auto"),
        v.literal("google"),
        v.literal("azure"),
        v.literal("kokoro"),
      ),
    ),
    googleTtsApiKey: v.optional(v.string()),
    googleTtsVoice: v.optional(v.string()),
    azureTtsApiKey: v.optional(v.string()),
    azureTtsRegion: v.optional(v.string()),
    azureTtsVoice: v.optional(v.string()),
    // Auto-delete retention period for archived items (defaults to 30 days).
    archiveRetentionDays: v.optional(v.union(v.literal(30), v.literal(60))),
    // Margin Bunny ("Keep in Mind") ambient nudge cadence & snooze state.
    bunnyCadence: v.optional(
      v.union(
        v.literal("off"),
        v.literal("break-only"),
        v.literal("gentle"),
        v.literal("playful"),
        v.literal("custom"),
      ),
    ),
    bunnyIntervalMinutes: v.optional(v.number()),
    bunnySnoozedUntil: v.optional(v.number()),
    // Shared cross-window / cross-device Margin Bunny schedule & ack state.
    bunnyNextPeekAt: v.optional(v.number()),
    bunnyLastPeekAt: v.optional(v.number()),
    bunnyLastAckAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  highlights: defineTable({
    userId: v.id("users"),
    url: v.string(),
    title: v.string(),
    author: v.optional(v.string()),
    text: v.string(),
    textContext: v.optional(v.string()),
    anchorPrefix: v.optional(v.string()),
    anchorSuffix: v.optional(v.string()),
    anchorStart: v.optional(v.number()),
    anchorEnd: v.optional(v.number()),
    color: v.string(),
    note: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    collectionIds: v.optional(v.array(v.id("collections"))),
    tags: v.array(v.string()),
    sourceType: v.optional(v.union(v.literal("web"), v.literal("youtube"))),
    youtubeVideoId: v.optional(v.string()),
    clipStart: v.optional(v.number()),
    clipEnd: v.optional(v.number()),
    youtubeChannelTitle: v.optional(v.string()),
    transcript: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_url", ["userId", "url"])
    .index("by_user_collection", ["userId", "collectionId"])
    .index("by_user_createdAt", ["userId", "createdAt"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  notes: defineTable({
    userId: v.id("users"),
    title: v.string(),
    // Legacy inline content; new/migrated notes store heavy JSON in `noteBodies`
    // and keep `content: ""` here so list/sidebar queries never read megabytes of I/O.
    content: v.string(),
    preview: v.optional(v.string()),
    type: v.optional(v.union(v.literal("note"), v.literal("whiteboard"))),
    collectionId: v.optional(v.id("collections")),
    starred: v.optional(v.boolean()),
    aiSummary: v.optional(
      v.object({
        text: v.string(),
        model: v.string(),
        updatedAt: v.number(),
      }),
    ),
    aiLayman: v.optional(
      v.object({
        text: v.string(),
        model: v.string(),
        updatedAt: v.number(),
      }),
    ),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"])
    .index("by_user_collection", ["userId", "collectionId"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  noteBodies: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    content: v.string(),
    updatedAt: v.number(),
  })
    .index("by_noteId", ["noteId"])
    .index("by_user", ["userId"]),

  noteVersions: defineTable({
    userId: v.id("users"),
    noteId: v.id("notes"),
    title: v.string(),
    content: v.string(),
    preview: v.string(),
    wordCount: v.number(),
    reason: v.union(
      v.literal("auto"),
      v.literal("manual"),
      v.literal("pre_restore"),
    ),
    createdAt: v.number(),
  })
    .index("by_noteId_createdAt", ["noteId", "createdAt"])
    .index("by_user", ["userId"]),

  usageCounters: defineTable({
    userId: v.id("users"),
    highlights: v.number(),
    notes: v.number(),
    whiteboards: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  todos: defineTable({
    userId: v.id("users"),
    text: v.string(),
    done: v.boolean(),
    link: v.optional(v.string()),
    linkTitle: v.optional(v.string()),
    // Target completion time (ms epoch). Drives the overdue indicator.
    dueAt: v.optional(v.number()),
    // When set, completing the todo spawns the next occurrence.
    recurrence: v.optional(
      v.union(v.literal("daily"), v.literal("weekly"), v.literal("monthly")),
    ),
    // When the todo was marked done (ms epoch); orders the Completed section.
    completedAt: v.optional(v.number()),
    // Tracks which dueAt timestamp already triggered a push notification so
    // rescheduling resets notifications automatically.
    notifiedDueAt: v.optional(v.number()),
    // Lower `order` sorts first; new todos go to the top with a smaller value.
    order: v.number(),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_order", ["userId", "order"])
    .index("by_done_dueAt", ["done", "dueAt"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  pairingCodes: defineTable({
    userId: v.id("users"),
    code: v.string(),
    token: v.optional(v.string()),
    expiresAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_user", ["userId"]),

  extensionSessions: defineTable({
    userId: v.id("users"),
    token: v.string(),
    tokenHash: v.optional(v.string()),
    tokenPrefix: v.optional(v.string()),
    deviceLabel: v.optional(v.string()),
    lastUsedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_tokenHash", ["tokenHash"])
    .index("by_user", ["userId"]),

  mcpTokens: defineTable({
    userId: v.id("users"),
    label: v.string(),
    tokenHash: v.string(),
    prefix: v.string(),
    tokenKind: v.optional(v.union(v.literal("pat"), v.literal("oauth_access"))),
    grantId: v.optional(v.string()),
    scope: v.optional(v.string()),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_grantId", ["grantId"])
    .index("by_user", ["userId"]),

  oauthClients: defineTable({
    clientId: v.string(),
    clientSecretHash: v.optional(v.string()),
    clientName: v.string(),
    redirectUris: v.array(v.string()),
    tokenEndpointAuthMethod: v.string(),
    createdAt: v.number(),
  }).index("by_clientId", ["clientId"]),

  oauthCodes: defineTable({
    codeHash: v.string(),
    userId: v.id("users"),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.optional(v.string()),
    codeChallengeMethod: v.optional(v.string()),
    scope: v.string(),
    expiresAt: v.number(),
    used: v.boolean(),
  }).index("by_codeHash", ["codeHash"]),

  oauthRefreshTokens: defineTable({
    tokenHash: v.string(),
    userId: v.id("users"),
    clientId: v.string(),
    clientName: v.string(),
    scope: v.string(),
    grantId: v.optional(v.string()),
    expiresAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_grantId", ["grantId"])
    .index("by_user", ["userId"]),

  noteImages: defineTable({
    storageId: v.id("_storage"),
    userId: v.id("users"),
    contentType: v.string(),
    bytes: v.number(),
    createdAt: v.number(),
  })
    .index("by_storageId", ["storageId"])
    .index("by_user", ["userId"]),

  pushSubscriptions: defineTable({
    userId: v.id("users"),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    userAgent: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_endpoint", ["endpoint"]),

  embeddings: defineTable({
    userId: v.id("users"),
    itemType: v.union(
      v.literal("highlight"),
      v.literal("note"),
      v.literal("bookHighlight"),
    ),
    itemId: v.string(),
    textHash: v.string(),
    model: v.string(),
    embedding: v.array(v.float64()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_item", ["userId", "itemType", "itemId"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 768,
      filterFields: ["userId"],
    }),

  aiUsage: defineTable({
    userId: v.id("users"),
    bucket: v.union(v.literal("chat"), v.literal("embeddings")),
    provider: v.string(),
    dayKey: v.string(),
    requestsToday: v.number(),
    lastRequestAt: v.number(),
    lastSuccessAt: v.optional(v.number()),
    lastErrorStatus: v.optional(v.number()),
    lastErrorMessage: v.optional(v.string()),
    lastErrorAt: v.optional(v.number()),
  })
    .index("by_user_bucket", ["userId", "bucket"])
    .index("by_user_bucket_provider", ["userId", "bucket", "provider"]),

  subscriptions: defineTable({
    userId: v.id("users"),
    plan: v.union(v.literal("free"), v.literal("premium")),
    status: v.union(
      v.literal("active"),
      v.literal("pending"),
      v.literal("cancelled"),
      v.literal("expired"),
    ),
    razorpayOrderId: v.optional(v.string()),
    razorpayPaymentId: v.optional(v.string()),
    razorpaySignature: v.optional(v.string()),
    activatedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    amountInPaise: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
  })
    .index("by_user", ["userId"])
    .index("by_orderId", ["razorpayOrderId"])
    .index("by_paymentId", ["razorpayPaymentId"]),

  paymentOrders: defineTable({
    userId: v.id("users"),
    orderId: v.string(),
    paymentId: v.optional(v.string()),
    amountInPaise: v.number(),
    status: v.union(
      v.literal("pending"),
      v.literal("paid"),
      v.literal("failed"),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orderId", ["orderId"])
    .index("by_paymentId", ["paymentId"])
    .index("by_user", ["userId"]),

  pomodoroState: defineTable({
    userId: v.id("users"),
    phase: v.union(v.literal("work"), v.literal("rest")),
    status: v.union(
      v.literal("idle"),
      v.literal("running"),
      v.literal("paused"),
    ),
    workMinutes: v.number(),
    restMinutes: v.number(),
    // Duration captured when the current work phase started.
    activeWorkMinutes: v.optional(v.number()),
    // Optional focus attachment (task, note, or book title + link).
    focusLabel: v.optional(v.string()),
    focusUrl: v.optional(v.string()),
    // Epoch ms when the currently running phase ends.
    endsAt: v.optional(v.number()),
    // Remaining ms stored when paused.
    remainingMs: v.optional(v.number()),
    // User's local UTC offset in minutes (e.g. +330 for IST) for accurate daily buckets.
    tzOffsetMinutes: v.number(),
    // Monotonic version to safely ignore stale scheduled completion callbacks.
    timerVersion: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  pomodoroSessions: defineTable({
    userId: v.id("users"),
    // Local calendar date key YYYY-MM-DD based on the user's tzOffsetMinutes.
    dateKey: v.string(),
    durationMinutes: v.number(),
    focusLabel: v.optional(v.string()),
    focusUrl: v.optional(v.string()),
    startedAt: v.number(),
    completedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_date", ["userId", "dateKey"])
    .index("by_user_completedAt", ["userId", "completedAt"]),

  books: defineTable({
    userId: v.id("users"),
    title: v.string(),
    author: v.optional(v.string()),
    format: v.union(v.literal("epub"), v.literal("txt"), v.literal("md")),
    chapterCount: v.number(),
    totalChars: v.number(),
    highlightCount: v.optional(v.number()),
    currentChapter: v.number(),
    currentScrollPct: v.number(),
    toc: v.optional(
      v.array(
        v.object({
          index: v.number(),
          title: v.string(),
        }),
      ),
    ),
    // Saved audiobook/TTS position so refresh/exit shows Paused/Resume and
    // resumes at the exact sentence & page instead of restarting from start.
    ttsChapter: v.optional(v.number()),
    ttsParagraph: v.optional(v.number()),
    ttsChunk: v.optional(v.number()),
    ttsUpdatedAt: v.optional(v.number()),
    // Manual exact-word bookmark ribbon (separate from auto page tracking).
    bookmark: v.optional(
      v.object({
        chapterIndex: v.number(),
        chapterTitle: v.string(),
        wordText: v.string(),
        snippet: v.string(),
        startOffset: v.number(),
        endOffset: v.number(),
        pageHint: v.optional(v.number()),
        updatedAt: v.number(),
      }),
    ),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_updatedAt", ["userId", "updatedAt"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  bookChapters: defineTable({
    userId: v.id("users"),
    bookId: v.id("books"),
    index: v.number(),
    title: v.string(),
    html: v.string(),
    plainText: v.string(),
  })
    .index("by_book", ["bookId"])
    .index("by_book_index", ["bookId", "index"]),

  // Dedicated per-book highlights — intentionally separate from web `highlights`.
  bookHighlights: defineTable({
    userId: v.id("users"),
    bookId: v.id("books"),
    chapterIndex: v.number(),
    chapterTitle: v.string(),
    text: v.string(),
    startOffset: v.number(),
    endOffset: v.number(),
    color: v.string(),
    note: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_book", ["bookId"])
    .index("by_book_chapter", ["bookId", "chapterIndex"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  // Monthly character counters for hard free-tier TTS caps (Google 900k / Azure 450k).
  ttsUsage: defineTable({
    userId: v.id("users"),
    provider: v.union(v.literal("google"), v.literal("azure")),
    monthKey: v.string(), // YYYY-MM (UTC)
    source: v.union(v.literal("byok"), v.literal("platform")),
    charsUsed: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_provider_month", ["userId", "provider", "monthKey"])
    .index("by_user_provider_month_source", [
      "userId",
      "provider",
      "monthKey",
      "source",
    ])
    .index("by_provider_month_source", ["provider", "monthKey", "source"]),

  // ── Native Anki-compatible Flashcards & FSRS-6 Scheduler ──────────────────
  flashcardDecks: defineTable({
    userId: v.id("users"),
    name: v.string(), // Hierarchical Anki path using "::", e.g. "Japanese::Core"
    description: v.optional(v.string()),
    ankiDeckId: v.optional(v.string()),
    desiredRetention: v.number(), // e.g. 0.9
    learningSteps: v.array(v.string()), // e.g. ["1m", "10m"]
    relearningSteps: v.array(v.string()), // e.g. ["10m"]
    newPerDay: v.number(), // e.g. 20
    reviewsPerDay: v.number(), // e.g. 200
    maximumInterval: v.number(), // e.g. 36500
    enableFuzz: v.boolean(),
    buryNewSiblings: v.boolean(),
    buryReviewSiblings: v.boolean(),
    rolloverHour: v.number(), // e.g. 4 (4:00 AM local day rollover)
    maxAnswerSeconds: v.optional(v.number()), // Elapsed timer cap per card (default 60s, 0 = hide)
    autoFailOnTimeout: v.optional(v.boolean()), // Auto-mark Again & advance when timer expires
    fsrsWeights: v.optional(v.array(v.number())), // Optional 21-param FSRS-6 weights
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_name", ["userId", "name"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  flashcardNotetypes: defineTable({
    userId: v.id("users"),
    name: v.string(),
    ankiModelId: v.optional(v.string()),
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
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_ankiId", ["userId", "ankiModelId"]),

  flashcardNotes: defineTable({
    userId: v.id("users"),
    notetypeId: v.id("flashcardNotetypes"),
    guid: v.string(),
    fields: v.array(v.string()),
    tags: v.array(v.string()),
    sourceHighlightId: v.optional(v.id("highlights")),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_guid", ["userId", "guid"])
    .index("by_notetype", ["notetypeId"])
    .index("by_user_archivedAt", ["userId", "archivedAt"])
    .index("by_archivedAt", ["archivedAt"]),

  flashcards: defineTable({
    userId: v.id("users"),
    deckId: v.id("flashcardDecks"),
    noteId: v.id("flashcardNotes"),
    templateOrd: v.number(), // 0 for Basic, 0/1 for Reversed, clozeIndex-1 for Cloze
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
    buriedUntilDayKey: v.optional(v.string()),
    dueAt: v.number(),
    newOrder: v.number(),
    stability: v.number(),
    difficulty: v.number(),
    scheduledDays: v.number(),
    learningStep: v.number(),
    reps: v.number(),
    lapses: v.number(),
    easeFactor: v.optional(v.number()), // Preserved SM-2 factor (e.g. 2500)
    lastReviewAt: v.optional(v.number()),
    ankiCardId: v.optional(v.string()),
    flags: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_deck", ["deckId"])
    .index("by_deck_queue_dueAt", ["deckId", "queue", "dueAt"])
    .index("by_note", ["noteId"]),

  flashcardRevlogs: defineTable({
    userId: v.id("users"),
    cardId: v.id("flashcards"),
    deckId: v.id("flashcardDecks"),
    rating: v.number(), // 1=Again, 2=Hard, 3=Good, 4=Easy
    prevState: v.union(
      v.literal("new"),
      v.literal("learning"),
      v.literal("review"),
      v.literal("relearning"),
    ),
    prevQueue: v.union(
      v.literal("new"),
      v.literal("learning"),
      v.literal("review"),
      v.literal("suspended"),
      v.literal("buried"),
    ),
    prevDueAt: v.number(),
    prevStability: v.number(),
    prevDifficulty: v.number(),
    prevScheduledDays: v.number(),
    prevLearningStep: v.number(),
    prevReps: v.number(),
    prevLapses: v.number(),
    prevLastReviewAt: v.optional(v.number()),
    newState: v.union(
      v.literal("new"),
      v.literal("learning"),
      v.literal("review"),
      v.literal("relearning"),
    ),
    newDueAt: v.number(),
    newScheduledDays: v.number(),
    elapsedDays: v.number(),
    durationMs: v.number(),
    studyDayKey: v.string(),
    reviewedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_reviewedAt", ["userId", "reviewedAt"])
    .index("by_deck_day", ["deckId", "studyDayKey"])
    .index("by_card", ["cardId"]),

  flashcardMedia: defineTable({
    userId: v.id("users"),
    filename: v.string(),
    storageId: v.id("_storage"),
    contentType: v.string(),
    bytes: v.number(),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_filename", ["userId", "filename"]),

  bunnyReminders: defineTable({
    userId: v.id("users"),
    text: v.string(),
    enabled: v.boolean(),
    order: v.number(),
    createdAt: v.number(),
    lastShownAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_order", ["userId", "order"]),
});
