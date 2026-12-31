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
  {
    name: "list_highlights",
    description:
      "List saved web highlights and YouTube clips with optional filters for search query, collection, tag, domain, inbox (uncollected), or highlights with notes.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Text search filter" },
        collectionId: {
          type: "string",
          description: "Filter by collection ID",
        },
        tag: { type: "string", description: "Filter by tag name" },
        domain: { type: "string", description: "Filter by hostname substring" },
        onlyUncollected: {
          type: "boolean",
          description: "If true, return only Inbox (uncollected) highlights",
        },
        hasNote: {
          type: "boolean",
          description:
            "If true, return only highlights with an annotation note",
        },
        limit: { type: "number", description: "Max items (1-200, default 50)" },
      },
    },
  },
  {
    name: "get_highlight",
    description: "Fetch a single highlight by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "create_highlight",
    description: "Create a new highlight in the user's Marginalia library.",
    inputSchema: {
      type: "object",
      required: ["url", "title", "text"],
      properties: {
        url: { type: "string" },
        title: { type: "string" },
        text: { type: "string" },
        color: {
          type: "string",
          description: "amber | rose | sage | sky | violet",
        },
        note: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        collectionId: { type: "string" },
        author: { type: "string" },
      },
    },
  },
  {
    name: "update_highlight",
    description:
      "Update a highlight's annotation note, color, tags, or collection assignment (pass null to move back to Inbox).",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        color: { type: "string" },
        note: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        collectionId: { type: ["string", "null"] },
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
    name: "list_notes",
    description:
      "List the user's notes and whiteboards sorted by last updated time.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string" },
        collectionId: { type: "string" },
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
      "Create a new note in Marginalia (great for saving summaries, syntheses, or drafts). Plain text is automatically stored as valid rich-text editor paragraphs.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string" },
        text: { type: "string", description: "Note body text" },
        collectionId: { type: "string" },
      },
    },
  },
  {
    name: "update_note",
    description:
      "Update a note's title, replace its body text, append new text, star/unstar it, or move it to a collection.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        text: { type: "string", description: "Replaces the note body" },
        appendText: {
          type: "string",
          description: "Appends text to the end of the note body",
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
    name: "list_collections",
    description: "List all collections.",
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
    name: "delete_collection",
    description:
      "Delete a collection (items inside move back to Inbox without being deleted).",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
  {
    name: "list_todos",
    description: "List the user's floating to-do items.",
    inputSchema: {
      type: "object",
      properties: {
        includeDone: {
          type: "boolean",
          description: "Include completed tasks (default false)",
        },
      },
    },
  },
  {
    name: "create_todo",
    description: "Create a new to-do item.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
        link: { type: "string" },
        dueAt: { type: "number", description: "Unix epoch ms" },
      },
    },
  },
  {
    name: "update_todo",
    description: "Update a to-do item's text, completion status, or due date.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        text: { type: "string" },
        done: { type: "boolean" },
        dueAt: { type: ["number", "null"] },
      },
    },
  },
  {
    name: "delete_todo",
    description: "Delete a to-do item by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  },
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
      "Get library stats, top domains/tags, and a batch of highlights formatted for summarization or thematic synthesis.",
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
    return auth.slice(7).trim();
  }
  const url = new URL(request.url);
  return url.searchParams.get("token")?.trim() || null;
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
    version: "1.0.0",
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

  // Require a valid Bearer token (OAuth 2.0 access token OR personal marg_mcp_... token)
  // so clients like Google Gemini / Claude / ChatGPT discover OAuth 2.0 immediately.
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
          version: "1.0.0",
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
    case "list_highlights":
      return await ctx.runQuery(internal.mcpInternal.listHighlights, {
        userId,
        search: asStr(args.search),
        collectionId: asId<"collections">(args.collectionId),
        tag: asStr(args.tag),
        domain: asStr(args.domain),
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
        author: asStr(args.author),
      });

    case "update_highlight":
      return await ctx.runMutation(internal.mcpInternal.updateHighlight, {
        userId,
        id: requireId<"highlights">(args.id, "id"),
        color: asStr(args.color),
        note: asStr(args.note),
        tags: asStrArray(args.tags),
        collectionId:
          args.collectionId === null
            ? null
            : asId<"collections">(args.collectionId),
      });

    case "delete_highlight":
      return await ctx.runMutation(internal.mcpInternal.deleteHighlight, {
        userId,
        id: requireId<"highlights">(args.id, "id"),
      });

    case "list_notes":
      return await ctx.runQuery(internal.mcpInternal.listNotes, {
        userId,
        search: asStr(args.search),
        collectionId: asId<"collections">(args.collectionId),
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

    case "list_collections":
      return await ctx.runQuery(internal.mcpInternal.listCollections, {
        userId,
      });

    case "create_collection":
      return await ctx.runMutation(internal.mcpInternal.createCollection, {
        userId,
        name: requireStr(args.name, "name"),
      });

    case "delete_collection":
      return await ctx.runMutation(internal.mcpInternal.deleteCollection, {
        userId,
        id: requireId<"collections">(args.id, "id"),
      });

    case "list_todos":
      return await ctx.runQuery(internal.mcpInternal.listTodos, {
        userId,
        includeDone: asBool(args.includeDone),
      });

    case "create_todo":
      return await ctx.runMutation(internal.mcpInternal.createTodo, {
        userId,
        text: requireStr(args.text, "text"),
        link: asStr(args.link),
        dueAt: asNum(args.dueAt),
      });

    case "update_todo":
      return await ctx.runMutation(internal.mcpInternal.updateTodo, {
        userId,
        id: requireId<"todos">(args.id, "id"),
        text: asStr(args.text),
        done: asBool(args.done),
        dueAt: args.dueAt === null ? null : asNum(args.dueAt),
      });

    case "delete_todo":
      return await ctx.runMutation(internal.mcpInternal.deleteTodo, {
        userId,
        id: requireId<"todos">(args.id, "id"),
      });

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
function asId<T extends "highlights" | "notes" | "collections" | "todos">(
  v: unknown,
): Id<T> | undefined {
  return typeof v === "string" && v.trim() ? (v as Id<T>) : undefined;
}
function requireId<T extends "highlights" | "notes" | "collections" | "todos">(
  v: unknown,
  name: string,
): Id<T> {
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(`Missing required ID argument: ${name}`);
  }
  return v as Id<T>;
}
