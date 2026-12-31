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
  Info,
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

type SnippetClient = "gemini" | "chatgpt" | "claude" | "cursor" | "curl";
type AiProvider = "gemini" | "openai" | "anthropic";

const PROVIDER_META: Record<
  AiProvider,
  {
    label: string;
    placeholder: string;
    models: Array<{ value: string; label: string }>;
  }
> = {
  gemini: {
    label: "Google Gemini",
    placeholder: "AIza…",
    models: [
      { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash (fast)" },
      { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro (deep synthesis)" },
      { value: "gemini-2.0-flash", label: "Gemini 2.0 Flash" },
    ],
  },
  openai: {
    label: "OpenAI",
    placeholder: "sk-…",
    models: [
      { value: "gpt-4.1-mini", label: "GPT-4.1 mini (fast)" },
      { value: "gpt-4.1", label: "GPT-4.1 (strongest)" },
      { value: "gpt-4o-mini", label: "GPT-4o mini" },
    ],
  },
  anthropic: {
    label: "Anthropic Claude",
    placeholder: "sk-ant-…",
    models: [
      { value: "claude-sonnet-4-20250514", label: "Claude Sonnet 4" },
      { value: "claude-3-5-haiku-latest", label: "Claude 3.5 Haiku (fast)" },
    ],
  },
};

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
  if (client === "chatgpt") {
    return [
      "In ChatGPT (Plus / Pro / Team):",
      "1. Open Settings → Connectors (or Developer Mode → Create app / MCP).",
      `2. Server URL: ${endpoint}?token=${authToken}`,
      "   (Or use header: Authorization: Bearer " + authToken + ")",
      "3. Authentication: None (token is in URL) or Bearer token header.",
      "4. Save — ChatGPT can now read, search, create, and summarize your Marginalia library using your existing ChatGPT subscription!",
    ].join("\n");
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

  const [selectedProvider, setSelectedProvider] = useState<AiProvider | null>(
    null,
  );
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [savingAi, setSavingAi] = useState(false);

  const [tokenLabel, setTokenLabel] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [snippetClient, setSnippetClient] = useState<SnippetClient>("gemini");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const endpoint = getMcpEndpointUrl();
  const activeProvider: AiProvider =
    selectedProvider ?? (aiConfig?.provider as AiProvider) ?? "gemini";
  const providerInfo = PROVIDER_META[activeProvider];
  const providerSaved = aiConfig?.providers?.[activeProvider];
  const activeModel =
    selectedModel ?? providerSaved?.model ?? providerInfo.models[0].value;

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
      const payload: Record<string, unknown> = { provider: activeProvider };
      if (activeProvider === "gemini") {
        if (apiKeyInput.trim()) payload.geminiApiKey = apiKeyInput.trim();
        payload.geminiModel = activeModel;
      } else if (activeProvider === "openai") {
        if (apiKeyInput.trim()) payload.openaiApiKey = apiKeyInput.trim();
        payload.openaiModel = activeModel;
      } else {
        if (apiKeyInput.trim()) payload.anthropicApiKey = apiKeyInput.trim();
        payload.anthropicModel = activeModel;
      }
      await saveAiConfig(payload as Parameters<typeof saveAiConfig>[0]);
      setApiKeyInput("");
      toast.success(`${providerInfo.label} settings saved`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save AI settings."));
    } finally {
      setSavingAi(false);
    }
  }

  async function handleClearKey() {
    try {
      if (activeProvider === "gemini")
        await saveAiConfig({ geminiApiKey: null });
      else if (activeProvider === "openai")
        await saveAiConfig({ openaiApiKey: null });
      else await saveAiConfig({ anthropicApiKey: null });
      toast.success(`${providerInfo.label} API key removed`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not remove API key."));
    }
  }

  async function handleCreateToken() {
    setCreatingToken(true);
    try {
      const result = await createToken({
        label: tokenLabel.trim() || "Gemini / ChatGPT / Claude",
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
          Use your existing <strong>Gemini</strong>, <strong>ChatGPT</strong>,
          or <strong>Claude</strong> subscription via MCP — or optionally add an
          API key for in-app <strong>Ask Marginalia</strong>.
        </p>
      </div>

      {/* Honest explanation about subscriptions vs API keys */}
      <div className="flex items-start gap-3 rounded-lg border border-rule bg-paper-2 p-4 text-xs leading-relaxed text-ink-3">
        <Info size={15} className="mt-0.5 shrink-0 text-accent-2" />
        <div>
          <strong className="text-ink">
            Want to use your existing subscription (no extra API bill)?
          </strong>{" "}
          Google, OpenAI, and Anthropic do not let third-party web apps sign in
          with consumer subscriptions directly. Instead, connect{" "}
          <strong>Gemini CLI</strong>, <strong>ChatGPT</strong>, or{" "}
          <strong>Claude Desktop / Claude Code</strong> to Marginalia’s{" "}
          <strong>MCP Server</strong> below — you chat inside the app you
          already pay for, and it can read, search, summarize, create, and edit
          your highlights, notes, collections, and to-dos.
        </div>
      </div>

      {/* MCP Server Section */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-4 flex items-center gap-2">
          <Bot size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            MCP Server (Works with Subscriptions)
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
            placeholder="Label (e.g. Gemini CLI, ChatGPT, Claude)"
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
          <div className="flex flex-wrap gap-1 rounded-lg border border-rule bg-paper p-0.5">
            {(
              [
                ["gemini", "Gemini CLI"],
                ["chatgpt", "ChatGPT"],
                ["claude", "Claude"],
                ["cursor", "Cursor"],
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
            Copy
          </Button>
        </div>
        <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-rule bg-paper p-3 font-mono text-[11px] leading-relaxed text-ink-2">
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

      {/* In-app AI (Optional API Key) Section */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            In-app Ask Marginalia (Optional API Key)
          </h2>
        </div>
        <p className="mb-4 text-xs leading-relaxed text-ink-3">
          Optionally connect a Gemini, OpenAI, or Anthropic API key to query
          your library directly from the <strong>Ask Marginalia</strong> button
          in the top bar and save answers as notes.
        </p>

        {/* Provider selector */}
        <div className="mb-4 flex flex-wrap gap-1.5">
          {(["gemini", "openai", "anthropic"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setSelectedProvider(p);
                setSelectedModel(null);
                setApiKeyInput("");
              }}
              className={`rounded-md border px-3 py-1.5 text-xs transition-colors ${
                activeProvider === p
                  ? "border-accent bg-accent-tint font-medium text-ink"
                  : "border-rule bg-paper text-ink-3 hover:text-ink"
              }`}
            >
              {PROVIDER_META[p].label}
              {aiConfig?.providers?.[p]?.hasKey ? " ✓" : ""}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              {providerInfo.label} API Key
            </label>
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  providerSaved?.hasKey
                    ? `Saved (${providerSaved.keyPreview}) — enter new key to replace`
                    : providerInfo.placeholder
                }
                className="flex-1 bg-paper font-mono text-xs"
              />
              {providerSaved?.hasKey && (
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
              {providerInfo.models.map((m) => (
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
              {savingAi ? "Saving…" : `Save ${providerInfo.label}`}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
