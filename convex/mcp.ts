import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
const SERVER_VERSION = "1.2.0";
const WEBSITE_URL = "https://highlighter-web-gdqs.vercel.app";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Accept",
  "Access-Control-Expose-Headers":
    "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
};

type ToolAnnotations = {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};

type ToolDef = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
};

const READ_ONLY = (title: string): ToolAnnotations => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const WRITE_ADDITIVE = (
  title: string,
  idempotent = false,
): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: idempotent,
  openWorldHint: false,
});

const WRITE_DESTRUCTIVE = (
  title: string,
  idempotent = true,
): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: idempotent,
  openWorldHint: false,
});

const TOOLS: ToolDef[] = [
  // Highlights & YouTube clips
  {
    name: "list_highlights",
    title: "List Highlights",
    description:
      "List saved web highlights and YouTube clips with optional filters for search query, collection, tag, domain, color, sourceType (web|youtube), inbox (uncollected), or highlights with annotation notes.",
    annotations: READ_ONLY("List Highlights"),
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string" },
        collectionId: { type: "string" },
        tag: { type: "string" },
        domain: { type: "string" },
        color: { type: "string" },
        sourceType: { type: "string", enum: ["web", "youtube"] },
        onlyUncollected: { type: "boolean" },
        hasNote: { type: "boolean" },
        limit: { type: "number", description: "Max items (1-200, default 50)" },
      },
    },
  },
  {
    name: "get_highlight",
    title: "Get Highlight",
    description: "Fetch a single highlight or YouTube clip by ID.",
    annotations: READ_ONLY("Get Highlight"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "create_highlight",
    title: "Create Highlight",
    description:
      "Create a new web highlight or YouTube clip in the user's Marginalia library.",
    annotations: WRITE_ADDITIVE("Create Highlight"),
    inputSchema: {
      type: "object",
      required: ["url", "title", "text"],
      properties: {
        url: { type: "string" },
        title: { type: "string" },
        text: { type: "string" },
        color: {
          type: "string",
          description:
            "amber | rose | sage | sky | violet (or custom color ID)",
        },
        note: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        collectionId: { type: "string" },
        collectionIds: { type: "array", items: { type: "string" } },
        author: { type: "string" },
        sourceType: { type: "string", enum: ["web", "youtube"] },
        youtubeVideoId: { type: "string" },
        clipStart: { type: "number", description: "Seconds" },
        clipEnd: { type: "number", description: "Seconds" },
        youtubeChannelTitle: { type: "string" },
      },
    },
  },
  {
    name: "update_highlight",
    title: "Update Highlight",
    description:
      "Update any field of a highlight: title, url, text, author, annotation note, color, tags, or collection (pass null to move back to Inbox).",
    annotations: WRITE_ADDITIVE("Update Highlight", true),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        url: { type: "string" },
        text: { type: "string" },
        author: { type: "string" },
        color: { type: "string" },
        note: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        collectionId: { type: ["string", "null"] },
        collectionIds: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "delete_highlight",
    title: "Archive Highlight",
    description:
      "Move a highlight to Archive by ID (recoverable from Archive for 30 to 60 days before automatic deletion).",
    annotations: WRITE_DESTRUCTIVE("Archive Highlight"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "bulk_update_highlights",
    title: "Bulk Update Highlights",
    description:
      "Move multiple highlights to a collection (or null for Inbox), change color, or add/remove tags in one batch.",
    annotations: WRITE_ADDITIVE("Bulk Update Highlights", true),
    inputSchema: {
      type: "object",
      required: ["ids"],
      properties: {
        ids: { type: "array", items: { type: "string" } },
        color: { type: "string" },
        addTags: { type: "array", items: { type: "string" } },
        removeTags: { type: "array", items: { type: "string" } },
        collectionId: { type: ["string", "null"] },
      },
    },
  },
  {
    name: "bulk_delete_highlights",
    title: "Archive Multiple Highlights",
    description:
      "Move multiple highlights to Archive by ID (recoverable from Archive for 30 to 60 days before automatic deletion).",
    annotations: WRITE_DESTRUCTIVE("Archive Multiple Highlights"),
    inputSchema: {
      type: "object",
      required: ["ids"],
      properties: { ids: { type: "array", items: { type: "string" } } },
    },
  },

  // Tags & Domains
  {
    name: "list_tags",
    title: "List Tags",
    description: "List all tags across highlights with usage counts.",
    annotations: READ_ONLY("List Tags"),
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "rename_tag",
    title: "Rename Tag",
    description:
      "Rename or merge a tag across every highlight that uses it (case-insensitive match).",
    annotations: WRITE_ADDITIVE("Rename Tag", true),
    inputSchema: {
      type: "object",
      required: ["oldTag", "newTag"],
      properties: {
        oldTag: { type: "string" },
        newTag: { type: "string" },
      },
    },
  },
  {
    name: "list_domains",
    title: "List Domains",
    description: "List all saved source domains with highlight counts.",
    annotations: READ_ONLY("List Domains"),
    inputSchema: { type: "object", properties: {} },
  },

  // Notes & Whiteboards
  {
    name: "list_notes",
    title: "List Notes",
    description:
      "List notes and whiteboards with optional filters for search, collectionId, type (note|whiteboard), starred, and sort (created|updated).",
    annotations: READ_ONLY("List Notes"),
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string" },
        collectionId: { type: "string" },
        type: { type: "string", enum: ["note", "whiteboard"] },
        starred: { type: "boolean" },
        sort: { type: "string", enum: ["created", "updated"] },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "get_note",
    title: "Get Note",
    description: "Read a note's full text and metadata by ID.",
    annotations: READ_ONLY("Get Note"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "create_note",
    title: "Create Note or Whiteboard",
    description:
      "Create a rich-text note (Markdown supported: headings, tables, bullets, checklists, quotes, code, bold/italic, links) or a new whiteboard.",
    annotations: WRITE_ADDITIVE("Create Note or Whiteboard"),
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string" },
        text: {
          type: "string",
          description: "Markdown content for notes (ignored for whiteboards)",
        },
        type: { type: "string", enum: ["note", "whiteboard"] },
        starred: { type: "boolean" },
        collectionId: { type: "string" },
      },
    },
  },
  {
    name: "update_note",
    title: "Update Note",
    description:
      "Update a note's title, replace text (Markdown supported), appendText, toggle starred, or move to a collection (null to remove).",
    annotations: WRITE_ADDITIVE("Update Note", false),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        text: { type: "string", description: "Replace entire body (Markdown)" },
        appendText: {
          type: "string",
          description: "Append Markdown paragraph(s) to the end",
        },
        starred: { type: "boolean" },
        collectionId: { type: ["string", "null"] },
      },
    },
  },
  {
    name: "delete_note",
    title: "Archive Note or Whiteboard",
    description:
      "Move a note or whiteboard to Archive by ID (recoverable from Archive for 30 to 60 days before automatic deletion).",
    annotations: WRITE_DESTRUCTIVE("Archive Note or Whiteboard"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "bulk_delete_notes",
    title: "Archive Multiple Notes",
    description:
      "Move multiple notes or whiteboards to Archive by ID (recoverable from Archive for 30 to 60 days before automatic deletion).",
    annotations: WRITE_DESTRUCTIVE("Archive Multiple Notes"),
    inputSchema: {
      type: "object",
      required: ["ids"],
      properties: { ids: { type: "array", items: { type: "string" } } },
    },
  },
  {
    name: "get_whiteboard",
    title: "Inspect Whiteboard",
    description:
      "Inspect an Excalidraw whiteboard's existing shapes, IDs, labels, coordinates, and bounding box.",
    annotations: READ_ONLY("Inspect Whiteboard"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "draw_on_whiteboard",
    title: "Draw on Whiteboard",
    description:
      "Draw diagrams, flowcharts, mind maps, boxes, arrows, text, or sketches directly on an Excalidraw whiteboard (updates live if open in the dashboard).",
    annotations: WRITE_DESTRUCTIVE("Draw on Whiteboard", false),
    inputSchema: {
      type: "object",
      required: ["id", "shapes"],
      properties: {
        id: { type: "string", description: "Whiteboard ID" },
        mode: {
          type: "string",
          enum: ["append", "replace"],
          description:
            "append (default) keeps existing drawings; replace wipes first",
        },
        title: { type: "string", description: "Optional new title" },
        shapes: {
          type: "array",
          description:
            "Shapes to draw. Use id on boxes/ellipses/diamonds and fromId/toId on arrows to connect them cleanly!",
          items: {
            type: "object",
            required: ["type"],
            properties: {
              type: {
                type: "string",
                enum: [
                  "rectangle",
                  "ellipse",
                  "diamond",
                  "text",
                  "arrow",
                  "line",
                  "freedraw",
                ],
              },
              id: {
                type: "string",
                description: "Optional custom ID for linking arrows",
              },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number" },
              height: { type: "number" },
              text: { type: "string" },
              label: {
                type: "string",
                description: "Centered label inside shape or on arrow",
              },
              fontSize: { type: "number" },
              strokeColor: {
                type: "string",
                description: "Hex color, e.g. #1e1b18, #c2552d",
              },
              backgroundColor: {
                type: "string",
                description: "Hex fill, e.g. #fef3c7, #dbeafe, transparent",
              },
              fillStyle: {
                type: "string",
                enum: ["solid", "hachure", "cross-hatch"],
              },
              strokeStyle: {
                type: "string",
                enum: ["solid", "dashed", "dotted"],
              },
              from: {
                type: "array",
                items: { type: "number" },
                description: "[x, y] start",
              },
              to: {
                type: "array",
                items: { type: "number" },
                description: "[x, y] end",
              },
              fromId: {
                type: "string",
                description: "Shape ID to start arrow from",
              },
              toId: {
                type: "string",
                description: "Shape ID to point arrow to",
              },
              points: {
                type: "array",
                items: { type: "array", items: { type: "number" } },
                description: "Absolute [x, y] points for freedraw",
              },
            },
          },
        },
      },
    },
  },
  {
    name: "clear_whiteboard",
    title: "Clear Whiteboard",
    description: "Remove all drawn elements from a whiteboard canvas.",
    annotations: WRITE_DESTRUCTIVE("Clear Whiteboard"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },

  // Collections
  {
    name: "list_collections",
    title: "List Collections",
    description:
      "List all collections along with highlight and note counts for each.",
    annotations: READ_ONLY("List Collections"),
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_collection",
    title: "Create Collection",
    description: "Create a new collection.",
    annotations: WRITE_ADDITIVE("Create Collection"),
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: { name: { type: "string" } },
    },
  },
  {
    name: "rename_collection",
    title: "Rename Collection",
    description: "Rename an existing collection.",
    annotations: WRITE_ADDITIVE("Rename Collection", true),
    inputSchema: {
      type: "object",
      required: ["id", "name"],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
      },
    },
  },
  {
    name: "delete_collection",
    title: "Archive Collection",
    description:
      "Move a collection to Archive (ungroups its highlights and notes without deleting them; recoverable from Archive for 30 to 60 days).",
    annotations: WRITE_DESTRUCTIVE("Archive Collection"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },

  // To-do list (full CRUD + recurrence + reorder + clear completed)
  {
    name: "list_todos",
    title: "List Tasks",
    description:
      "List to-do items. Filter by status: open (default), completed, overdue, or all. Returns ISO due dates, recurrence, links, and overdue flags.",
    annotations: READ_ONLY("List Tasks"),
    inputSchema: {
      type: "object",
      properties: {
        includeDone: { type: "boolean" },
        status: {
          type: "string",
          enum: ["open", "completed", "overdue", "all"],
        },
      },
    },
  },
  {
    name: "create_todo",
    title: "Create Task",
    description:
      "Create a to-do item with optional link, linkTitle, due date/time (dueAtIso or Unix epoch ms dueAt), and recurrence (daily|weekly|monthly).",
    annotations: WRITE_ADDITIVE("Create Task"),
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
        link: { type: "string" },
        linkTitle: { type: "string" },
        dueAt: { type: "number", description: "Unix epoch ms" },
        dueAtIso: {
          type: "string",
          description: "ISO-8601 datetime, e.g. 2026-12-31T18:00:00Z",
        },
        recurrence: { type: "string", enum: ["daily", "weekly", "monthly"] },
      },
    },
  },
  {
    name: "update_todo",
    title: "Update Task",
    description:
      "Update any field on a to-do: text, done (completing a recurring task creates the next occurrence), link (or null), linkTitle (or null), dueAt/dueAtIso (or null), recurrence (or null).",
    annotations: WRITE_ADDITIVE("Update Task", false),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        text: { type: "string" },
        done: { type: "boolean" },
        link: { type: ["string", "null"] },
        linkTitle: { type: ["string", "null"] },
        dueAt: { type: ["number", "null"] },
        dueAtIso: { type: ["string", "null"] },
        recurrence: {
          type: ["string", "null"],
          enum: ["daily", "weekly", "monthly", null],
        },
      },
    },
  },
  {
    name: "delete_todo",
    title: "Archive Task",
    description:
      "Move a to-do item to Archive by ID (recoverable from Archive for 30 to 60 days before automatic deletion).",
    annotations: WRITE_DESTRUCTIVE("Archive Task"),
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "clear_completed_todos",
    title: "Archive Completed Tasks",
    description:
      "Move all completed to-do items to Archive at once (recoverable for 30 to 60 days).",
    annotations: WRITE_DESTRUCTIVE("Archive Completed Tasks"),
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "reorder_todos",
    title: "Reorder Tasks",
    description: "Reorder to-do items by passing their IDs in desired order.",
    annotations: WRITE_ADDITIVE("Reorder Tasks", true),
    inputSchema: {
      type: "object",
      required: ["orderedIds"],
      properties: {
        orderedIds: { type: "array", items: { type: "string" } },
      },
    },
  },

  // Anki-compatible Flashcards & FSRS-6
  {
    name: "list_flashcard_decks",
    title: "List Flashcard Decks",
    description:
      "List all flashcard decks with live New/Learning/Review counts, daily limits, sibling burying, and timer settings.",
    annotations: READ_ONLY("List Flashcard Decks"),
    inputSchema: {
      type: "object",
      properties: { tzOffsetMinutes: { type: "number" } },
    },
  },
  {
    name: "create_flashcard_deck",
    title: "Create Flashcard Deck",
    description:
      "Create a flashcard deck (supports '::' for nested subdecks such as 'German::Goethe A1'). Returns the existing deck if the name matches.",
    annotations: WRITE_ADDITIVE("Create Flashcard Deck", true),
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        description: { type: "string" },
      },
    },
  },
  {
    name: "update_flashcard_deck",
    title: "Update Flashcard Deck",
    description:
      "Update a deck's name, description, desiredRetention (0.7–0.99), newPerDay, reviewsPerDay, buryNewSiblings, buryReviewSiblings, maxAnswerSeconds, or autoFailOnTimeout.",
    annotations: WRITE_ADDITIVE("Update Flashcard Deck", true),
    inputSchema: {
      type: "object",
      required: ["deckId"],
      properties: {
        deckId: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        desiredRetention: { type: "number" },
        newPerDay: { type: "number" },
        reviewsPerDay: { type: "number" },
        buryNewSiblings: { type: "boolean" },
        buryReviewSiblings: { type: "boolean" },
        maxAnswerSeconds: { type: "number" },
        autoFailOnTimeout: { type: "boolean" },
      },
    },
  },
  {
    name: "delete_flashcard_deck",
    title: "Archive Flashcard Deck",
    description:
      "Move a flashcard deck to Archive while preserving its cards and review history for 30 to 60 days before automatic deletion.",
    annotations: WRITE_DESTRUCTIVE("Archive Flashcard Deck"),
    inputSchema: {
      type: "object",
      required: ["deckId"],
      properties: { deckId: { type: "string" } },
    },
  },
  {
    name: "list_flashcard_notetypes",
    title: "List Flashcard Note Types",
    description:
      "List all flashcard note types (Basic, Cloze, imported Anki models, and custom note types) with their field names and card templates.",
    annotations: READ_ONLY("List Flashcard Note Types"),
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_flashcard_notetype",
    title: "Create Flashcard Note Type",
    description:
      "Create a custom multi-field flashcard note type with one or more Front/Back card templates using {{field_name}} placeholders.",
    annotations: WRITE_ADDITIVE("Create Flashcard Note Type"),
    inputSchema: {
      type: "object",
      required: ["name", "fields", "templates"],
      properties: {
        name: { type: "string" },
        isCloze: { type: "boolean" },
        fields: { type: "array", items: { type: "string" } },
        css: { type: "string" },
        templates: {
          type: "array",
          items: {
            type: "object",
            required: ["name", "qfmt", "afmt"],
            properties: {
              name: { type: "string" },
              qfmt: { type: "string" },
              afmt: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "list_flashcards",
    title: "List Flashcards",
    description:
      "Browse and search flashcards with optional deckId, text/tag search, and state filter (new|learning|review|relearning|suspended).",
    annotations: READ_ONLY("List Flashcards"),
    inputSchema: {
      type: "object",
      properties: {
        deckId: { type: "string" },
        search: { type: "string" },
        state: {
          type: "string",
          enum: ["new", "learning", "review", "relearning", "suspended"],
        },
        limit: { type: "number", description: "1-200, default 50" },
      },
    },
  },
  {
    name: "create_flashcards_bulk",
    title: "Create Flashcards",
    description:
      "Create up to 100 flashcards in one call. Supports Basic, Basic (and reversed), Cloze, or any custom notetypeId with a fields array.",
    annotations: WRITE_ADDITIVE("Create Flashcards"),
    inputSchema: {
      type: "object",
      required: ["deckId", "cards"],
      properties: {
        deckId: { type: "string" },
        cards: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: {
                type: "string",
                enum: ["basic", "basic-reversed", "cloze"],
              },
              front: { type: "string" },
              back: { type: "string" },
              notetypeId: { type: "string" },
              fields: { type: "array", items: { type: "string" } },
              tags: { type: "array", items: { type: "string" } },
              sourceHighlightId: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "update_flashcard_note",
    title: "Update Flashcard Note",
    description:
      "Update a flashcard note's fields and/or tags without resetting FSRS scheduling.",
    annotations: WRITE_ADDITIVE("Update Flashcard Note", true),
    inputSchema: {
      type: "object",
      required: ["noteId"],
      properties: {
        noteId: { type: "string" },
        fields: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "delete_flashcard_notes",
    title: "Archive Flashcard Notes",
    description:
      "Move one or more flashcard notes (and their sibling cards) to Archive by noteIds (recoverable for 30 to 60 days before automatic deletion).",
    annotations: WRITE_DESTRUCTIVE("Archive Flashcard Notes"),
    inputSchema: {
      type: "object",
      required: ["noteIds"],
      properties: {
        noteIds: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "set_flashcard_actions",
    title: "Suspend, Bury, or Reset Flashcards",
    description:
      "Bulk suspend, unsuspend, bury, unbury, or reset flashcards to New by cardIds.",
    annotations: WRITE_DESTRUCTIVE("Suspend, Bury, or Reset Flashcards", true),
    inputSchema: {
      type: "object",
      required: ["cardIds", "action"],
      properties: {
        cardIds: { type: "array", items: { type: "string" } },
        action: {
          type: "string",
          enum: ["suspend", "unsuspend", "bury", "unbury", "reset"],
        },
        tzOffsetMinutes: { type: "number" },
      },
    },
  },
  {
    name: "set_flashcard_flag",
    title: "Set Flashcard Flag",
    description: "Set or clear a color flag (0–7) on a flashcard.",
    annotations: WRITE_ADDITIVE("Set Flashcard Flag", true),
    inputSchema: {
      type: "object",
      required: ["cardId", "flag"],
      properties: {
        cardId: { type: "string" },
        flag: { type: "number" },
      },
    },
  },
  {
    name: "get_flashcard_review_queue",
    title: "Get Flashcard Review Queue",
    description:
      "Get due and new flashcards in a deck along with computed FSRS-6 interval previews for Again, Hard, Good, and Easy.",
    annotations: READ_ONLY("Get Flashcard Review Queue"),
    inputSchema: {
      type: "object",
      required: ["deckId"],
      properties: {
        deckId: { type: "string" },
        limit: { type: "number" },
        tzOffsetMinutes: { type: "number" },
      },
    },
  },
  {
    name: "answer_flashcard",
    title: "Review Flashcard",
    description:
      "Submit an FSRS-6 review grade for a flashcard (1=Again, 2=Hard, 3=Good, 4=Easy).",
    annotations: WRITE_ADDITIVE("Review Flashcard", false),
    inputSchema: {
      type: "object",
      required: ["cardId", "rating"],
      properties: {
        cardId: { type: "string" },
        rating: { type: "number", enum: [1, 2, 3, 4] },
        durationMs: { type: "number" },
        tzOffsetMinutes: { type: "number" },
      },
    },
  },
  {
    name: "get_flashcard_stats",
    title: "Get Flashcard Statistics",
    description:
      "Get overall flashcard maturity stats (new/learning/young/mature), reviewed today count, and 30-day retention percentage.",
    annotations: READ_ONLY("Get Flashcard Statistics"),
    inputSchema: {
      type: "object",
      properties: { tzOffsetMinutes: { type: "number" } },
    },
  },

  // Settings, Plan & Export
  {
    name: "get_settings",
    title: "Get Settings",
    description:
      "Get account info, plan & usage stats, highlight colors, todoNotificationsEnabled, and active AI provider status (API keys are never exposed).",
    annotations: READ_ONLY("Get Settings"),
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "update_settings",
    title: "Update Settings",
    description:
      "Update user settings: todoNotificationsEnabled (boolean) and/or highlightColors.",
    annotations: WRITE_ADDITIVE("Update Settings", true),
    inputSchema: {
      type: "object",
      properties: {
        todoNotificationsEnabled: { type: "boolean" },
        highlightColors: { type: "array", items: { type: "object" } },
      },
    },
  },
  {
    name: "get_usage_and_plan",
    title: "Get Usage and Plan",
    description:
      "Check current plan (free/premium) and usage units (highlights, notes, whiteboards vs limit).",
    annotations: READ_ONLY("Get Usage and Plan"),
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "export_library",
    title: "Export Library",
    description:
      "Export highlights, notes, collections, and/or to-dos as structured JSON or Markdown.",
    annotations: READ_ONLY("Export Library"),
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["json", "markdown"] },
        include: {
          type: "array",
          items: { type: "string" },
          description: "Subset of: highlights, notes, collections, todos",
        },
      },
    },
  },

  // Search & Summary
  {
    name: "search_library",
    title: "Search Library",
    description:
      "Unified search across highlights, notes, collections, and to-dos.",
    annotations: READ_ONLY("Search Library"),
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "get_library_summary",
    title: "Get Library Summary",
    description:
      "Get library stats (including overdue/open/completed to-dos), top domains and tags, recent notes, and a batch of highlights.",
    annotations: READ_ONLY("Get Library Summary"),
    inputSchema: {
      type: "object",
      properties: {
        collectionId: { type: "string" },
        tag: { type: "string" },
        limit: { type: "number" },
      },
    },
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  status = 200,
): Response {
  return jsonResponse({ jsonrpc: "2.0", id, error: { code, message } }, status);
}

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("Authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim() || null;
  }
  return null;
}

export const mcpOptions = httpAction(async () => {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
});

/** Streamable HTTP session teardown (stateless server — acknowledge cleanly). */
export const mcpDelete = httpAction(async () => {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
});

function unauthorizedResponse(
  request: Request,
  id: string | number | null,
  message: string,
): Response {
  const origin = new URL(request.url).origin;
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      error: { code: -32001, message },
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer realm="marginalia", resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="mcp:tools"`,
        ...CORS_HEADERS,
      },
    },
  );
}

export const mcpInfo = httpAction(async (_ctx, request) => {
  const origin = new URL(request.url).origin;
  return jsonResponse({
    name: "marginalia-mcp",
    title: "Marginalia",
    version: SERVER_VERSION,
    websiteUrl: WEBSITE_URL,
    protocolVersion: DEFAULT_PROTOCOL_VERSION,
    supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    transport: "streamable-http",
    toolsCount: TOOLS.length,
    auth: "OAuth 2.0 (PKCE + DCR) or Authorization: Bearer <marg_mcp_token>",
    documentation: `${WEBSITE_URL}/mcp.html`,
    privacyPolicy: `${WEBSITE_URL}/privacy.html`,
    termsOfService: `${WEBSITE_URL}/terms.html`,
    oauth: {
      protectedResourceMetadata: `${origin}/.well-known/oauth-protected-resource`,
      authorizationServerMetadata: `${origin}/.well-known/oauth-authorization-server`,
    },
  });
});

export const mcpPost = httpAction(async (ctx, request) => {
  let payload: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  try {
    payload = await request.json();
  } catch {
    return rpcError(null, -32700, "Invalid JSON payload", 400);
  }

  const id = payload.id ?? null;
  const method = payload.method;

  if (!method) {
    return rpcError(id, -32600, "Missing JSON-RPC method", 400);
  }

  if (method === "notifications/initialized") {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }

  if (method === "ping") {
    return jsonResponse({ jsonrpc: "2.0", id, result: {} });
  }

  const token = extractBearerToken(request);
  if (!token) {
    return unauthorizedResponse(
      request,
      id,
      "Authorization required. Complete OAuth sign-in or pass a Bearer marg_mcp_ token.",
    );
  }

  const userId = await ctx.runMutation(internal.mcpTokens.resolveUserByToken, {
    token,
  });
  if (!userId) {
    return unauthorizedResponse(
      request,
      id,
      "Invalid, expired, or revoked token. Re-authorize or generate a new token in Settings → AI & MCP.",
    );
  }

  if (method === "initialize") {
    const requestedVersion =
      typeof payload.params?.protocolVersion === "string"
        ? payload.params.protocolVersion
        : DEFAULT_PROTOCOL_VERSION;
    const negotiatedVersion = (
      SUPPORTED_PROTOCOL_VERSIONS as readonly string[]
    ).includes(requestedVersion)
      ? requestedVersion
      : DEFAULT_PROTOCOL_VERSION;
    return jsonResponse({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: negotiatedVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: "marginalia-mcp",
          title: "Marginalia",
          version: SERVER_VERSION,
          websiteUrl: WEBSITE_URL,
        },
        instructions:
          "Marginalia is the user's personal web highlighter, YouTube clip library, rich-text notes & Excalidraw whiteboards workspace, task manager, and Anki-compatible FSRS-6 flashcard study tool. Deleted items move to Archive and remain recoverable for 30 to 60 days.",
      },
    });
  }

  if (method === "tools/list") {
    return jsonResponse({
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    });
  }

  if (method === "tools/call") {
    const toolName = String(payload.params?.name ?? "");
    const args =
      payload.params?.arguments && typeof payload.params.arguments === "object"
        ? (payload.params.arguments as Record<string, unknown>)
        : {};

    try {
      const result = await dispatchTool(ctx, userId, toolName, args);
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
        },
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Tool execution failed.";
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: message }],
        },
      });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
});

async function dispatchTool(
  ctx: Parameters<Parameters<typeof httpAction>[0]>[0],
  userId: Id<"users">,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (toolName) {
    // Highlights
    case "list_highlights":
      return await ctx.runQuery(internal.mcpInternal.listHighlights, {
        userId,
        search: asStr(args.search),
        collectionId: asId<"collections">(args.collectionId),
        tag: asStr(args.tag),
        domain: asStr(args.domain),
        color: asStr(args.color),
        sourceType: asSourceType(args.sourceType),
        onlyUncollected: asBool(args.onlyUncollected),
        hasNote: asBool(args.hasNote),
        limit: asNum(args.limit),
      });

    case "get_highlight":
      return await ctx.runQuery(internal.mcpInternal.getHighlight, {
        userId,
        id: requireId<"highlights">(args.id, "id"),
      });

    case "create_highlight":
      return await ctx.runMutation(internal.mcpInternal.createHighlight, {
        userId,
        url: requireStr(args.url, "url"),
        title: requireStr(args.title, "title"),
        text: requireStr(args.text, "text"),
        color: asStr(args.color),
        note: asStr(args.note),
        tags: asStrArray(args.tags),
        collectionId: asId<"collections">(args.collectionId),
        collectionIds: asIdArray<"collections">(args.collectionIds),
        author: asStr(args.author),
        sourceType: asSourceType(args.sourceType),
        youtubeVideoId: asStr(args.youtubeVideoId),
        clipStart: asNum(args.clipStart),
        clipEnd: asNum(args.clipEnd),
        youtubeChannelTitle: asStr(args.youtubeChannelTitle),
      });

    case "update_highlight":
      return await ctx.runMutation(internal.mcpInternal.updateHighlight, {
        userId,
        id: requireId<"highlights">(args.id, "id"),
        title: asStr(args.title),
        url: asStr(args.url),
        text: asStr(args.text),
        author: asStr(args.author),
        color: asStr(args.color),
        note: asStr(args.note),
        tags: asStrArray(args.tags),
        collectionId:
          args.collectionId === null
            ? null
            : asId<"collections">(args.collectionId),
        collectionIds: asIdArray<"collections">(args.collectionIds),
      });

    case "delete_highlight":
      return await ctx.runMutation(internal.mcpInternal.deleteHighlight, {
        userId,
        id: requireId<"highlights">(args.id, "id"),
      });

    case "bulk_update_highlights":
      return await ctx.runMutation(internal.mcpInternal.bulkUpdateHighlights, {
        userId,
        ids: requireIdArray<"highlights">(args.ids, "ids"),
        color: asStr(args.color),
        addTags: asStrArray(args.addTags),
        removeTags: asStrArray(args.removeTags),
        collectionId:
          args.collectionId === null
            ? null
            : asId<"collections">(args.collectionId),
      });

    case "bulk_delete_highlights":
      return await ctx.runMutation(internal.mcpInternal.bulkDeleteHighlights, {
        userId,
        ids: requireIdArray<"highlights">(args.ids, "ids"),
      });

    // Tags & Domains
    case "list_tags":
      return await ctx.runQuery(internal.mcpInternal.listTags, { userId });

    case "rename_tag":
      return await ctx.runMutation(internal.mcpInternal.renameTag, {
        userId,
        oldTag: requireStr(args.oldTag, "oldTag"),
        newTag: requireStr(args.newTag, "newTag"),
      });

    case "list_domains":
      return await ctx.runQuery(internal.mcpInternal.listDomains, { userId });

    // Notes & Whiteboards
    case "list_notes":
      return await ctx.runQuery(internal.mcpInternal.listNotes, {
        userId,
        search: asStr(args.search),
        collectionId: asId<"collections">(args.collectionId),
        type: asNoteType(args.type),
        starred: asBool(args.starred),
        sort: asSort(args.sort),
        limit: asNum(args.limit),
      });

    case "get_note":
      return await ctx.runQuery(internal.mcpInternal.getNote, {
        userId,
        id: requireId<"notes">(args.id, "id"),
      });

    case "create_note":
      return await ctx.runMutation(internal.mcpInternal.createNote, {
        userId,
        title: requireStr(args.title, "title"),
        text: asStr(args.text),
        type: asNoteType(args.type),
        starred: asBool(args.starred),
        collectionId: asId<"collections">(args.collectionId),
      });

    case "update_note":
      return await ctx.runMutation(internal.mcpInternal.updateNote, {
        userId,
        id: requireId<"notes">(args.id, "id"),
        title: asStr(args.title),
        text: asStr(args.text),
        appendText: asStr(args.appendText),
        starred: asBool(args.starred),
        collectionId:
          args.collectionId === null
            ? null
            : asId<"collections">(args.collectionId),
      });

    case "delete_note":
      return await ctx.runMutation(internal.mcpInternal.deleteNote, {
        userId,
        id: requireId<"notes">(args.id, "id"),
      });

    case "bulk_delete_notes":
      return await ctx.runMutation(internal.mcpInternal.bulkDeleteNotes, {
        userId,
        ids: requireIdArray<"notes">(args.ids, "ids"),
      });

    case "get_whiteboard":
      return await ctx.runQuery(internal.mcpInternal.getWhiteboard, {
        userId,
        id: requireId<"notes">(args.id, "id"),
      });

    case "draw_on_whiteboard":
      return await ctx.runMutation(internal.mcpInternal.drawOnWhiteboard, {
        userId,
        id: requireId<"notes">(args.id, "id"),
        shapes: Array.isArray(args.shapes) ? args.shapes : [],
        mode: args.mode === "replace" ? "replace" : "append",
        title: asStr(args.title),
      });

    case "clear_whiteboard":
      return await ctx.runMutation(internal.mcpInternal.clearWhiteboard, {
        userId,
        id: requireId<"notes">(args.id, "id"),
      });

    // Collections
    case "list_collections":
      return await ctx.runQuery(internal.mcpInternal.listCollections, {
        userId,
      });

    case "create_collection":
      return await ctx.runMutation(internal.mcpInternal.createCollection, {
        userId,
        name: requireStr(args.name, "name"),
      });

    case "rename_collection":
      return await ctx.runMutation(internal.mcpInternal.renameCollection, {
        userId,
        id: requireId<"collections">(args.id, "id"),
        name: requireStr(args.name, "name"),
      });

    case "delete_collection":
      return await ctx.runMutation(internal.mcpInternal.deleteCollection, {
        userId,
        id: requireId<"collections">(args.id, "id"),
      });

    // To-dos
    case "list_todos":
      return await ctx.runQuery(internal.mcpInternal.listTodos, {
        userId,
        includeDone: asBool(args.includeDone),
        status: asTodoStatus(args.status),
      });

    case "create_todo":
      return await ctx.runMutation(internal.mcpInternal.createTodo, {
        userId,
        text: requireStr(args.text, "text"),
        link: asStr(args.link),
        linkTitle: asStr(args.linkTitle),
        dueAt: asNum(args.dueAt),
        dueAtIso: asStr(args.dueAtIso),
        recurrence: asRecurrence(args.recurrence),
      });

    case "update_todo":
      return await ctx.runMutation(internal.mcpInternal.updateTodo, {
        userId,
        id: requireId<"todos">(args.id, "id"),
        text: asStr(args.text),
        done: asBool(args.done),
        link: args.link === null ? null : asStr(args.link),
        linkTitle: args.linkTitle === null ? null : asStr(args.linkTitle),
        dueAt: args.dueAt === null ? null : asNum(args.dueAt),
        dueAtIso: args.dueAtIso === null ? null : asStr(args.dueAtIso),
        recurrence:
          args.recurrence === null ? null : asRecurrence(args.recurrence),
      });

    case "delete_todo":
      return await ctx.runMutation(internal.mcpInternal.deleteTodo, {
        userId,
        id: requireId<"todos">(args.id, "id"),
      });

    case "clear_completed_todos":
      return await ctx.runMutation(internal.mcpInternal.clearCompletedTodos, {
        userId,
      });

    case "reorder_todos":
      return await ctx.runMutation(internal.mcpInternal.reorderTodos, {
        userId,
        orderedIds: requireIdArray<"todos">(args.orderedIds, "orderedIds"),
      });

    // Flashcards / Anki FSRS-6
    case "list_flashcard_decks":
      return await ctx.runQuery(internal.mcpFlashcards.listDecks, {
        userId,
        tzOffsetMinutes: asNum(args.tzOffsetMinutes),
      });

    case "create_flashcard_deck":
      return await ctx.runMutation(internal.mcpFlashcards.createDeck, {
        userId,
        name: requireStr(args.name, "name"),
        description: asStr(args.description),
      });

    case "update_flashcard_deck":
      return await ctx.runMutation(internal.mcpFlashcards.updateDeck, {
        userId,
        deckId: requireId<"flashcardDecks">(args.deckId, "deckId"),
        name: asStr(args.name),
        description: asStr(args.description),
        desiredRetention: asNum(args.desiredRetention),
        newPerDay: asNum(args.newPerDay),
        reviewsPerDay: asNum(args.reviewsPerDay),
        buryNewSiblings: asBool(args.buryNewSiblings),
        buryReviewSiblings: asBool(args.buryReviewSiblings),
        maxAnswerSeconds: asNum(args.maxAnswerSeconds),
        autoFailOnTimeout: asBool(args.autoFailOnTimeout),
      });

    case "delete_flashcard_deck":
      return await ctx.runMutation(internal.mcpFlashcards.deleteDeck, {
        userId,
        deckId: requireId<"flashcardDecks">(args.deckId, "deckId"),
      });

    case "list_flashcard_notetypes":
      return await ctx.runQuery(internal.mcpFlashcards.listNotetypes, {
        userId,
      });

    case "create_flashcard_notetype":
      return await ctx.runMutation(internal.mcpFlashcards.createNotetype, {
        userId,
        name: requireStr(args.name, "name"),
        isCloze: asBool(args.isCloze),
        fields: asStrArray(args.fields) ?? [],
        css: asStr(args.css),
        templates: Array.isArray(args.templates)
          ? (args.templates as {
              name: string;
              qfmt: string;
              afmt: string;
            }[])
          : [],
      });

    case "list_flashcards":
      return await ctx.runQuery(internal.mcpFlashcards.listCards, {
        userId,
        deckId: asId<"flashcardDecks">(args.deckId),
        search: asStr(args.search),
        state: asFlashcardState(args.state),
        limit: asNum(args.limit),
      });

    case "create_flashcards_bulk":
      return await ctx.runMutation(internal.mcpFlashcards.createCardsBulk, {
        userId,
        deckId: requireId<"flashcardDecks">(args.deckId, "deckId"),
        cards: Array.isArray(args.cards)
          ? args.cards.map((raw) => {
              const item = (raw ?? {}) as Record<string, unknown>;
              const kind: "basic" | "basic-reversed" | "cloze" | undefined =
                item.kind === "basic" ||
                item.kind === "basic-reversed" ||
                item.kind === "cloze"
                  ? item.kind
                  : undefined;
              return {
                kind,
                front: asStr(item.front),
                back: asStr(item.back),
                notetypeId: asId<"flashcardNotetypes">(item.notetypeId),
                fields: asStrArray(item.fields),
                tags: asStrArray(item.tags),
                sourceHighlightId: asId<"highlights">(item.sourceHighlightId),
              };
            })
          : [],
      });

    case "update_flashcard_note":
      return await ctx.runMutation(internal.mcpFlashcards.updateNote, {
        userId,
        noteId: requireId<"flashcardNotes">(args.noteId, "noteId"),
        fields: asStrArray(args.fields),
        tags: asStrArray(args.tags),
      });

    case "delete_flashcard_notes":
      return await ctx.runMutation(internal.mcpFlashcards.deleteNotes, {
        userId,
        noteIds: requireIdArray<"flashcardNotes">(args.noteIds, "noteIds"),
      });

    case "set_flashcard_actions":
      return await ctx.runMutation(internal.mcpFlashcards.setCardActions, {
        userId,
        cardIds: requireIdArray<"flashcards">(args.cardIds, "cardIds"),
        action: requireCardAction(args.action),
        tzOffsetMinutes: asNum(args.tzOffsetMinutes),
      });

    case "set_flashcard_flag":
      return await ctx.runMutation(internal.mcpFlashcards.setCardFlag, {
        userId,
        cardId: requireId<"flashcards">(args.cardId, "cardId"),
        flag: asNum(args.flag) ?? 0,
      });

    case "get_flashcard_review_queue":
      return await ctx.runQuery(internal.mcpFlashcards.getReviewQueue, {
        userId,
        deckId: requireId<"flashcardDecks">(args.deckId, "deckId"),
        limit: asNum(args.limit),
        tzOffsetMinutes: asNum(args.tzOffsetMinutes),
      });

    case "answer_flashcard": {
      const r = asNum(args.rating);
      if (r !== 1 && r !== 2 && r !== 3 && r !== 4) {
        throw new Error("rating must be 1, 2, 3, or 4.");
      }
      return await ctx.runMutation(internal.mcpFlashcards.answerCard, {
        userId,
        cardId: requireId<"flashcards">(args.cardId, "cardId"),
        rating: r,
        durationMs: asNum(args.durationMs),
        tzOffsetMinutes: asNum(args.tzOffsetMinutes),
      });
    }

    case "get_flashcard_stats":
      return await ctx.runQuery(internal.mcpFlashcards.getStats, {
        userId,
        tzOffsetMinutes: asNum(args.tzOffsetMinutes),
      });

    // Settings, Plan & Export
    case "get_settings":
      return await ctx.runQuery(internal.mcpInternal.getSettings, { userId });

    case "update_settings":
      return await ctx.runMutation(internal.mcpInternal.updateSettings, {
        userId,
        todoNotificationsEnabled: asBool(args.todoNotificationsEnabled),
        highlightColors: Array.isArray(args.highlightColors)
          ? args.highlightColors
          : undefined,
      });

    case "get_usage_and_plan":
      return await ctx.runQuery(internal.mcpInternal.getUsageAndPlan, {
        userId,
      });

    case "export_library":
      return await ctx.runQuery(internal.mcpInternal.exportLibrary, {
        userId,
        format: asExportFormat(args.format),
        include: asStrArray(args.include),
      });

    // Search & Summary
    case "search_library":
      return await ctx.runQuery(internal.mcpInternal.searchLibrary, {
        userId,
        query: requireStr(args.query, "query"),
        limit: asNum(args.limit),
      });

    case "get_library_summary":
      return await ctx.runQuery(internal.mcpInternal.getLibrarySummary, {
        userId,
        collectionId: asId<"collections">(args.collectionId),
        tag: asStr(args.tag),
        limit: asNum(args.limit),
      });

    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

function asStr(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
function requireStr(v: unknown, name: string): string {
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(`Missing required string argument: ${name}`);
  }
  return v;
}
function asBool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}
function asNum(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function asStrArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.filter((item): item is string => typeof item === "string");
}
type McpTable =
  | "highlights"
  | "notes"
  | "collections"
  | "todos"
  | "flashcardDecks"
  | "flashcardNotetypes"
  | "flashcardNotes"
  | "flashcards";
function asId<T extends McpTable>(v: unknown): Id<T> | undefined {
  return typeof v === "string" && v.trim() ? (v as Id<T>) : undefined;
}
function requireId<T extends McpTable>(v: unknown, name: string): Id<T> {
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(`Missing required ID argument: ${name}`);
  }
  return v as Id<T>;
}
function asIdArray<T extends McpTable>(v: unknown): Id<T>[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .filter(
      (item): item is string =>
        typeof item === "string" && item.trim().length > 0,
    )
    .map((item) => item as Id<T>);
}
function requireIdArray<T extends McpTable>(v: unknown, name: string): Id<T>[] {
  const arr = asIdArray<T>(v);
  if (!arr || arr.length === 0) {
    throw new Error(`Missing required non-empty ID array argument: ${name}`);
  }
  return arr;
}
function asFlashcardState(
  v: unknown,
): "new" | "learning" | "review" | "relearning" | "suspended" | undefined {
  return v === "new" ||
    v === "learning" ||
    v === "review" ||
    v === "relearning" ||
    v === "suspended"
    ? v
    : undefined;
}
function requireCardAction(
  v: unknown,
): "suspend" | "unsuspend" | "bury" | "unbury" | "reset" {
  if (
    v === "suspend" ||
    v === "unsuspend" ||
    v === "bury" ||
    v === "unbury" ||
    v === "reset"
  ) {
    return v;
  }
  throw new Error(
    "action must be one of: suspend, unsuspend, bury, unbury, reset",
  );
}
function asSourceType(v: unknown): "web" | "youtube" | undefined {
  return v === "web" || v === "youtube" ? v : undefined;
}
function asNoteType(v: unknown): "note" | "whiteboard" | undefined {
  return v === "note" || v === "whiteboard" ? v : undefined;
}
function asSort(v: unknown): "created" | "updated" | undefined {
  return v === "created" || v === "updated" ? v : undefined;
}
function asTodoStatus(
  v: unknown,
): "open" | "completed" | "overdue" | "all" | undefined {
  return v === "open" || v === "completed" || v === "overdue" || v === "all"
    ? v
    : undefined;
}
function asRecurrence(v: unknown): "daily" | "weekly" | "monthly" | undefined {
  return v === "daily" || v === "weekly" || v === "monthly" ? v : undefined;
}
function asExportFormat(v: unknown): "json" | "markdown" | undefined {
  return v === "json" || v === "markdown" ? v : undefined;
}
