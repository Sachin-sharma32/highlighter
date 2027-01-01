import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const PROTOCOL_VERSION = "2025-03-26";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
};

type ToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const TOOLS: ToolDef[] = [
  // Highlights & YouTube clips
  {
    name: "list_highlights",
    description:
      "List saved web highlights and YouTube clips with optional filters for search query, collection, tag, domain, color, sourceType (web|youtube), inbox (uncollected), or highlights with annotation notes.",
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
    description: "Fetch a single highlight or YouTube clip by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "create_highlight",
    description:
      "Create a new web highlight or YouTube clip in the user's Marginalia library.",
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
    description:
      "Update any field of a highlight: title, url, text, author, annotation note, color, tags, or collection (pass null to move back to Inbox).",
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
    description: "Permanently delete a highlight by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "bulk_update_highlights",
    description:
      "Move multiple highlights to a collection (or null for Inbox), change color, or add/remove tags in one batch.",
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
    description: "Permanently delete multiple highlights by ID.",
    inputSchema: {
      type: "object",
      required: ["ids"],
      properties: { ids: { type: "array", items: { type: "string" } } },
    },
  },

  // Tags & Domains
  {
    name: "list_tags",
    description: "List all tags across highlights with usage counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "rename_tag",
    description:
      "Rename or merge a tag across every highlight that uses it (case-insensitive match).",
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
    description: "List all saved source domains with highlight counts.",
    inputSchema: { type: "object", properties: {} },
  },

  // Notes & Whiteboards
  {
    name: "list_notes",
    description:
      "List notes and whiteboards with optional filters for search, collectionId, type (note|whiteboard), starred, and sort (created|updated).",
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
    description: "Read a note's full text and metadata by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "create_note",
    description:
      "Create a rich-text note (Markdown supported: headings, tables, bullets, checklists, quotes, code, bold/italic, links) or a new whiteboard.",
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
    description:
      "Update a note's title, replace text (Markdown supported), appendText, toggle starred, or move to a collection (null to remove).",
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
    description: "Permanently delete a note or whiteboard by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "bulk_delete_notes",
    description: "Permanently delete multiple notes or whiteboards by ID.",
    inputSchema: {
      type: "object",
      required: ["ids"],
      properties: { ids: { type: "array", items: { type: "string" } } },
    },
  },
  {
    name: "get_whiteboard",
    description:
      "Inspect an Excalidraw whiteboard's existing shapes, IDs, labels, coordinates, and bounding box so you can place new elements cleanly without overlapping.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "draw_on_whiteboard",
    description:
      "Draw diagrams, flowcharts, mind maps, boxes, arrows, text, or sketches directly on an Excalidraw whiteboard (updates live if open in the dashboard!). Create a whiteboard first with create_note(type='whiteboard') if needed.",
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
    description: "Remove all drawn elements from a whiteboard canvas.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },

  // Collections
  {
    name: "list_collections",
    description:
      "List all collections along with highlight and note counts for each.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_collection",
    description: "Create a new collection.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: { name: { type: "string" } },
    },
  },
  {
    name: "rename_collection",
    description: "Rename an existing collection.",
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
    description:
      "Delete a collection (moves its highlights back to Inbox and unlinks its notes).",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },

  // To-do list (full CRUD + recurrence + reorder + clear completed)
  {
    name: "list_todos",
    description:
      "List to-do items. Filter by status: open (default), completed, overdue, or all. Returns ISO due dates, recurrence, links, and overdue flags.",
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
    description:
      "Create a to-do item with optional link, linkTitle, due date/time (dueAtIso or Unix epoch ms dueAt), and recurrence (daily|weekly|monthly).",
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
    description:
      "Update any field on a to-do: text, done (completing a recurring task automatically creates the next occurrence!), link (or null), linkTitle (or null), dueAt/dueAtIso (or null), recurrence (or null).",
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
    description: "Permanently delete a to-do item by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "clear_completed_todos",
    description: "Delete all completed to-do items at once.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "reorder_todos",
    description: "Reorder to-do items by passing their IDs in desired order.",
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
    description:
      "List all flashcard decks with live New/Learning/Review counts, daily limits, sibling burying, and timer settings.",
    inputSchema: {
      type: "object",
      properties: { tzOffsetMinutes: { type: "number" } },
    },
  },
  {
    name: "create_flashcard_deck",
    description:
      "Create a flashcard deck (use '::' for nested subdecks like 'German::Goethe A1'). Returns existing deck if name already matches.",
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
    description:
      "Update a deck's name, description, desiredRetention (0.7–0.99), newPerDay, reviewsPerDay, buryNewSiblings, buryReviewSiblings, maxAnswerSeconds, or autoFailOnTimeout.",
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
    description:
      "Delete a flashcard deck and all cards/revlogs inside it (plus orphaned notes).",
    inputSchema: {
      type: "object",
      required: ["deckId"],
      properties: { deckId: { type: "string" } },
    },
  },
  {
    name: "list_flashcard_notetypes",
    description:
      "List all note types (Basic, Cloze, imported Anki models like Goethe Vocab List, and custom user note types) with their field names and card templates.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_flashcard_notetype",
    description:
      "Create a custom multi-field note type (e.g. fields: ['de_word', 'de_sentence', 'en_word', 'en_sentence', 'de_audio']) with one or more Front/Back card templates (use {{field_name}} placeholders).",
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
    description:
      "Browse/search flashcards with optional deckId, text/tag search, and state filter (new|learning|review|relearning|suspended).",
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
    description:
      "Create up to 100 flashcards in one call — ideal for turning a collection, note, highlight, or whiteboard into spaced-repetition cards. Supports Basic, Basic (and reversed), Cloze, or any custom notetypeId + fields array.",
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
    description:
      "Update a flashcard note's fields and/or tags without resetting FSRS scheduling.",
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
    description:
      "Permanently delete one or more flashcard notes (and all sibling cards/revlogs) by noteIds.",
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
    description:
      "Bulk suspend, unsuspend, bury, unbury, or reset flashcards to New by cardIds.",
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
    description: "Set or clear a color flag (0–7) on a flashcard.",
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
    description:
      "Get due/new flashcards in a deck along with computed FSRS-6 interval previews for Again/Hard/Good/Easy.",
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
    description:
      "Submit an FSRS-6 review grade for a flashcard (1=Again, 2=Hard, 3=Good, 4=Easy).",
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
    description:
      "Get overall flashcard maturity stats (new/learning/young/mature), reviewed today count, and 30-day retention percentage.",
    inputSchema: {
      type: "object",
      properties: { tzOffsetMinutes: { type: "number" } },
    },
  },

  // Settings, Plan & Export
  {
    name: "get_settings",
    description:
      "Get account info, plan & usage stats, highlight colors, todoNotificationsEnabled, and active AI provider status (API keys never exposed).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "update_settings",
    description:
      "Update user settings: todoNotificationsEnabled (boolean) and/or highlightColors.",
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
    description:
      "Check current plan (free/premium) and usage units (highlights, notes, whiteboards vs limit).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "export_library",
    description:
      "Export highlights, notes, collections, and/or to-dos as structured JSON or Markdown.",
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
    description:
      "Unified search across highlights, notes, collections, and to-dos.",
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
    description:
      "Get full library stats (including overdue/open/completed to-dos), top domains/tags, recent notes, and a batch of highlights formatted for summarization.",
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
    version: "1.1.0",
    protocolVersion: PROTOCOL_VERSION,
    transport: "streamable-http",
    toolsCount: TOOLS.length,
    auth: "OAuth 2.0 (PKCE + DCR) or Authorization: Bearer <marg_mcp_token>",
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
        : PROTOCOL_VERSION;
    return jsonResponse({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: "marginalia-mcp",
          version: "1.1.0",
        },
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
