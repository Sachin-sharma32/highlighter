import type { OfflineSearchHit } from "./desktop";

export type LocalAiProvider = "ollama" | "lmstudio";

export interface LocalAiPrefs {
  enabled: boolean;
  provider: LocalAiProvider;
  ollamaUrl: string;
  lmStudioUrl: string;
  model: string;
}

export const LOCAL_AI_PREFS_KEY = "marginalia.desktop.localAi.v1";
export const LOCAL_AI_PREFS_EVENT = "marginalia-local-ai-prefs-changed";

export const DEFAULT_LOCAL_AI_PREFS: LocalAiPrefs = {
  enabled: false,
  provider: "ollama",
  ollamaUrl: "http://127.0.0.1:11434",
  lmStudioUrl: "http://127.0.0.1:1234",
  model: "",
};

export function readLocalAiPrefs(): LocalAiPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_LOCAL_AI_PREFS };
  try {
    const raw = window.localStorage.getItem(LOCAL_AI_PREFS_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_AI_PREFS };
    const parsed = JSON.parse(raw) as Partial<LocalAiPrefs>;
    return {
      enabled: Boolean(parsed.enabled),
      provider: parsed.provider === "lmstudio" ? "lmstudio" : "ollama",
      ollamaUrl:
        typeof parsed.ollamaUrl === "string" && parsed.ollamaUrl.trim()
          ? parsed.ollamaUrl.trim()
          : DEFAULT_LOCAL_AI_PREFS.ollamaUrl,
      lmStudioUrl:
        typeof parsed.lmStudioUrl === "string" && parsed.lmStudioUrl.trim()
          ? parsed.lmStudioUrl.trim()
          : DEFAULT_LOCAL_AI_PREFS.lmStudioUrl,
      model: typeof parsed.model === "string" ? parsed.model.trim() : "",
    };
  } catch {
    return { ...DEFAULT_LOCAL_AI_PREFS };
  }
}

export function saveLocalAiPrefs(patch: Partial<LocalAiPrefs>): LocalAiPrefs {
  const next: LocalAiPrefs = {
    ...readLocalAiPrefs(),
    ...patch,
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCAL_AI_PREFS_KEY, JSON.stringify(next));
      window.dispatchEvent(
        new CustomEvent(LOCAL_AI_PREFS_EVENT, { detail: next }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function activeLocalAiBaseUrl(prefs: LocalAiPrefs): string {
  return prefs.provider === "lmstudio" ? prefs.lmStudioUrl : prefs.ollamaUrl;
}

export function isLocalAiReady(prefs: LocalAiPrefs): boolean {
  return Boolean(
    prefs.enabled &&
    prefs.model.trim().length > 0 &&
    activeLocalAiBaseUrl(prefs).trim().length > 0,
  );
}

const MAX_CONTEXT_CHARS = 12_000;

function truncateContext(text: string, limit = MAX_CONTEXT_CHARS): string {
  const clean = text.trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit)}\n\n[…truncated for local model context…]`;
}

export function buildLocalAiSystemPrompt(options: {
  attachedNote?: { title: string; markdown: string };
  attachedHighlight?: {
    title: string;
    text: string;
    url?: string;
    note?: string | null;
    transcript?: string | null;
  };
  mirrorHits?: OfflineSearchHit[];
}): { systemPrompt: string; contextNote: string } {
  const baseInstructions =
    "You are Marginalia, a concise, accurate personal reading and notes assistant running 100% locally on the user's PC. Ground your answer in the provided library context when relevant, and use clean Markdown formatting.";

  if (options.attachedNote) {
    const body = truncateContext(
      options.attachedNote.markdown || "(empty note)",
    );
    return {
      systemPrompt: `${baseInstructions}\n\nAttached Note: "${options.attachedNote.title || "Untitled note"}"\n---\n${body}`,
      contextNote: "Local · Attached note",
    };
  }

  if (options.attachedHighlight) {
    const h = options.attachedHighlight;
    const parts = [
      `Title: ${h.title}`,
      h.url ? `Source URL: ${h.url}` : "",
      `Highlighted text:\n${h.text}`,
      h.note ? `User annotation:\n${h.note}` : "",
      h.transcript ? `Clip transcript:\n${h.transcript}` : "",
    ].filter(Boolean);
    return {
      systemPrompt: `${baseInstructions}\n\nAttached Highlight:\n---\n${truncateContext(parts.join("\n\n"))}`,
      contextNote: "Local · Attached highlight",
    };
  }

  const hits = options.mirrorHits ?? [];
  if (hits.length > 0) {
    const blocks = hits.map((hit, idx) => {
      const label =
        hit.kind === "note"
          ? "Note"
          : hit.kind === "book_highlight"
            ? "Book Quote"
            : hit.kind === "todo"
              ? "Task"
              : "Highlight";
      const snippet = hit.body.trim().slice(0, 900);
      return `[${idx + 1}] (${label}) ${hit.title}${hit.subtitle ? ` — ${hit.subtitle}` : ""}\n${snippet}`;
    });
    return {
      systemPrompt: `${baseInstructions}\n\nRelevant items retrieved from the user's local Marginalia SQLite library:\n---\n${truncateContext(blocks.join("\n\n"))}`,
      contextNote: `Local SQLite RAG · ${hits.length} item${hits.length === 1 ? "" : "s"}`,
    };
  }

  return {
    systemPrompt: baseInstructions,
    contextNote: "Local AI · General",
  };
}

export function buildLocalMcpClientSnippet(
  endpointUrl: string,
  client: "antigravity" | "claude" | "cursor",
): string {
  if (client === "cursor") {
    return JSON.stringify(
      {
        mcpServers: {
          "marginalia-local": {
            url: endpointUrl,
          },
        },
      },
      null,
      2,
    );
  }
  if (client === "claude") {
    return JSON.stringify(
      {
        mcpServers: {
          "marginalia-local": {
            command: "npx",
            args: ["-y", "mcp-remote", endpointUrl],
          },
        },
      },
      null,
      2,
    );
  }
  return JSON.stringify(
    {
      mcpServers: {
        "marginalia-local": {
          serverUrl: endpointUrl,
        },
      },
    },
    null,
    2,
  );
}
