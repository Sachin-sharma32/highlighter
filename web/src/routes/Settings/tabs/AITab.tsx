import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  Sparkles,
  Trash2,
  Bot,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { friendlyErrorMessage } from "@/lib/errors";

type McpTokenSummary = {
  _id: Id<"mcpTokens">;
  label: string;
  prefix: string;
  createdAt: number;
  lastUsedAt?: number;
};

type SnippetClient = "gemini" | "cursor" | "claude" | "curl";

const GEMINI_MODELS = [
  { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash (fast & recommended)" },
  { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro (deep synthesis)" },
  { value: "gemini-2.0-flash", label: "Gemini 2.0 Flash" },
];

const MCP_TOOL_GROUPS = [
  {
    group: "Highlights",
    tools:
      "list_highlights, get_highlight, create_highlight, update_highlight, delete_highlight",
  },
  {
    group: "Notes",
    tools: "list_notes, get_note, create_note, update_note, delete_note",
  },
  {
    group: "Collections",
    tools: "list_collections, create_collection, delete_collection",
  },
  {
    group: "To-dos",
    tools: "list_todos, create_todo, update_todo, delete_todo",
  },
  {
    group: "Search & AI",
    tools: "search_library, get_library_summary",
  },
];

function getMcpEndpointUrl(): string {
  const convexUrl =
    (import.meta.env.VITE_CONVEX_URL as string | undefined) ?? "";
  if (convexUrl.includes(".convex.cloud")) {
    return `${convexUrl.replace(".convex.cloud", ".convex.site").replace(/\/+$/, "")}/mcp`;
  }
  return "https://blessed-finch-705.convex.site/mcp";
}

function formatDate(ts?: number): string {
  if (!ts) return "Never used";
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function buildSnippet(
  client: SnippetClient,
  endpoint: string,
  token: string,
): string {
  const authToken = token || "YOUR_MARG_MCP_TOKEN";
  if (client === "gemini") {
    return JSON.stringify(
      {
        mcpServers: {
          marginalia: {
            httpUrl: endpoint,
            headers: {
              Authorization: `Bearer ${authToken}`,
            },
          },
        },
      },
      null,
      2,
    );
  }
  if (client === "cursor") {
    return JSON.stringify(
      {
        mcpServers: {
          marginalia: {
            url: endpoint,
            headers: {
              Authorization: `Bearer ${authToken}`,
            },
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
          marginalia: {
            command: "npx",
            args: [
              "-y",
              "mcp-remote",
              endpoint,
              "--header",
              `Authorization: Bearer ${authToken}`,
            ],
          },
        },
      },
      null,
      2,
    );
  }
  return `curl -X POST "${endpoint}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${authToken}" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
}

export function AITab() {
  const aiConfig = useQuery(api.settings.getAiConfig);
  const saveAiConfig = useMutation(api.settings.saveAiConfig);
  const tokens = (useQuery(api.mcpTokens.list) ?? []) as McpTokenSummary[];
  const createToken = useMutation(api.mcpTokens.create);
  const revokeToken = useMutation(api.mcpTokens.revoke);

  const [apiKeyInput, setApiKeyInput] = useState("");
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [savingAi, setSavingAi] = useState(false);

  const [tokenLabel, setTokenLabel] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [snippetClient, setSnippetClient] = useState<SnippetClient>("gemini");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const endpoint = getMcpEndpointUrl();
  const activeModel = selectedModel ?? aiConfig?.model ?? "gemini-2.5-flash";

  async function copyText(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success("Copied to clipboard");
      setTimeout(
        () => setCopiedId((prev) => (prev === id ? null : prev)),
        1500,
      );
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }

  async function handleSaveAi() {
    setSavingAi(true);
    try {
      await saveAiConfig({
        ...(apiKeyInput.trim() ? { geminiApiKey: apiKeyInput.trim() } : {}),
        geminiModel: activeModel,
      });
      setApiKeyInput("");
      toast.success("AI settings saved");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save AI settings."));
    } finally {
      setSavingAi(false);
    }
  }

  async function handleClearKey() {
    try {
      await saveAiConfig({ geminiApiKey: null });
      toast.success("Gemini API key removed");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not remove API key."));
    }
  }

  async function handleCreateToken() {
    setCreatingToken(true);
    try {
      const result = await createToken({
        label: tokenLabel.trim() || "Gemini CLI",
      });
      setFreshToken(result.token);
      setTokenLabel("");
      toast.success("MCP token created — copy it now");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not create MCP token."));
    } finally {
      setCreatingToken(false);
    }
  }

  async function handleRevoke(id: Id<"mcpTokens">) {
    try {
      await revokeToken({ id });
      toast.success("MCP token revoked");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not revoke token."));
    }
  }

  const snippet = buildSnippet(snippetClient, endpoint, freshToken ?? "");

  return (
    <div className="space-y-8 pb-12">
      <div>
        <h1 className="mb-2 font-display text-3xl font-semibold">AI & MCP</h1>
        <p className="text-sm leading-6 text-ink-3">
          Connect Gemini, Cursor, Claude Desktop, or any MCP-compatible
          assistant to read, search, create, and summarize your Marginalia
          library.
        </p>
      </div>

      {/* MCP Server Section */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-4 flex items-center gap-2">
          <Bot size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            MCP Server
          </h2>
          <span className="ml-auto rounded-full border border-rule bg-paper px-2 py-0.5 font-mono text-[10px] text-ink-3">
            19 tools · Streamable HTTP
          </span>
        </div>

        <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
          Endpoint URL
        </label>
        <div className="mb-5 flex items-center gap-2">
          <Input
            readOnly
            value={endpoint}
            className="flex-1 bg-paper font-mono text-xs text-ink"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void copyText(endpoint, "endpoint")}
            className="h-9 shrink-0 gap-1.5 text-xs"
          >
            {copiedId === "endpoint" ? <Check size={13} /> : <Copy size={13} />}
            Copy
          </Button>
        </div>

        {/* Token creation */}
        <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
          Personal MCP Tokens
        </label>
        <div className="mb-3 flex gap-2">
          <Input
            value={tokenLabel}
            onChange={(e) => setTokenLabel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void handleCreateToken()}
            placeholder="Label (e.g. Gemini CLI, Cursor)"
            className="flex-1 bg-paper text-xs"
          />
          <Button
            type="button"
            size="sm"
            disabled={creatingToken}
            onClick={() => void handleCreateToken()}
            className="h-9 shrink-0 gap-1.5 text-xs"
          >
            <Plus size={13} />
            {creatingToken ? "Creating…" : "New token"}
          </Button>
        </div>

        {freshToken && (
          <div className="mb-4 rounded-lg border border-accent bg-accent-tint p-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink">
                Copy your new token now — it won’t be shown again.
              </span>
              <button
                type="button"
                onClick={() => void copyText(freshToken, "fresh")}
                className="inline-flex items-center gap-1 rounded border border-rule-2 bg-paper px-2 py-1 font-mono text-[10px] text-ink hover:bg-paper-2"
              >
                {copiedId === "fresh" ? (
                  <Check size={11} />
                ) : (
                  <Copy size={11} />
                )}
                Copy token
              </button>
            </div>
            <code className="block break-all rounded bg-paper px-2.5 py-1.5 font-mono text-[11px] text-ink">
              {freshToken}
            </code>
          </div>
        )}

        {tokens.length === 0 ? (
          <p className="mb-5 text-xs text-ink-4">
            No active MCP tokens yet. Generate one above to connect your AI
            assistant.
          </p>
        ) : (
          <div className="mb-5 divide-y divide-rule rounded-lg border border-rule bg-paper">
            {tokens.map((t) => (
              <div
                key={t._id}
                className="flex items-center gap-3 px-3 py-2.5 text-xs"
              >
                <KeyRound size={13} className="shrink-0 text-ink-4" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-ink">{t.label}</div>
                  <div className="font-mono text-[10px] text-ink-4">
                    {t.prefix} · Last used: {formatDate(t.lastUsedAt)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevoke(t._id)}
                  title="Revoke token"
                  className="flex h-7 w-7 items-center justify-center rounded text-ink-4 transition-colors hover:bg-paper-2 hover:text-red-500"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Client config snippets */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1 rounded-lg border border-rule bg-paper p-0.5">
            {(
              [
                ["gemini", "Gemini CLI"],
                ["cursor", "Cursor"],
                ["claude", "Claude Desktop"],
                ["curl", "curl"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSnippetClient(key)}
                className={`rounded-md px-2.5 py-1 font-mono text-[10px] transition-colors ${
                  snippetClient === key
                    ? "bg-paper-2 font-medium text-ink"
                    : "text-ink-4 hover:text-ink-2"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void copyText(snippet, "snippet")}
            className="h-7 gap-1 px-2 text-[11px]"
          >
            {copiedId === "snippet" ? <Check size={11} /> : <Copy size={11} />}
            Copy config
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-lg border border-rule bg-paper p-3 font-mono text-[11px] leading-relaxed text-ink-2">
          {snippet}
        </pre>

        {/* Tools list */}
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          {MCP_TOOL_GROUPS.map(({ group, tools: toolList }) => (
            <div
              key={group}
              className="rounded-lg border border-rule bg-paper px-3 py-2"
            >
              <div className="mb-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-ink-4">
                {group}
              </div>
              <div className="font-mono text-[10.5px] leading-relaxed text-ink-2">
                {toolList}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* In-app AI (Gemini) Section */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            Ask Marginalia (Gemini API)
          </h2>
        </div>
        <p className="mb-4 text-xs leading-relaxed text-ink-3">
          Bring your own Gemini API key to ask questions across your library,
          summarize highlights, and save AI answers directly as notes.
        </p>

        <div className="space-y-3">
          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Gemini API Key
            </label>
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  aiConfig?.hasKey
                    ? `Saved (${aiConfig.keyPreview}) — enter new key to replace`
                    : "AIza…"
                }
                className="flex-1 bg-paper font-mono text-xs"
              />
              {aiConfig?.hasKey && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleClearKey()}
                  className="h-9 shrink-0 text-xs text-red-600 hover:text-red-700"
                >
                  Remove
                </Button>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Model
            </label>
            <select
              value={activeModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-paper px-3 text-xs text-ink outline-none focus:ring-1 focus:ring-ring"
            >
              {GEMINI_MODELS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end pt-1">
            <Button
              type="button"
              size="sm"
              disabled={savingAi}
              onClick={() => void handleSaveAi()}
              className="h-8 px-4 text-xs"
            >
              {savingAi ? "Saving…" : "Save AI settings"}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
