import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Activity,
  Bot,
  Check,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocalAiMcpSection } from "@/components/LocalAiMcpSection";
import { friendlyErrorMessage } from "@/lib/errors";

type McpTokenSummary = {
  _id: Id<"mcpTokens">;
  label: string;
  prefix: string;
  createdAt: number;
  lastUsedAt?: number;
};

type SnippetClient =
  | "antigravity"
  | "gemini"
  | "chatgpt"
  | "claude"
  | "cursor"
  | "curl";

type AiProvider =
  | "openrouter"
  | "groq"
  | "gemini"
  | "openai"
  | "anthropic"
  | "custom";

type ModelOption = { value: string; label: string };

const CUSTOM_MODEL_SENTINEL = "__custom__";

const DEFAULT_OPENROUTER_FREE_MODELS: ModelOption[] = [
  {
    value: "openrouter/free",
    label: "Auto Free Router — picks best free model (recommended)",
  },
  {
    value: "google/gemma-4-31b-it:free",
    label: "Google Gemma 4 31B (free)",
  },
  {
    value: "google/gemma-4-26b-a4b-it:free",
    label: "Google Gemma 4 26B A4B (free)",
  },
  {
    value: "nvidia/nemotron-3-ultra-550b-a55b:free",
    label: "NVIDIA Nemotron 3 Ultra (free)",
  },
  {
    value: "nvidia/nemotron-3.5-lightning:free",
    label: "NVIDIA Nemotron 3.5 Lightning (free)",
  },
  {
    value: "z-ai/glm-5.3:free",
    label: "Z.ai GLM 5.3 (free)",
  },
  {
    value: "prime-intellect/intellect-4:free",
    label: "Prime Intellect INTELLECT-4 (free)",
  },
];

const PROVIDER_ORDER: AiProvider[] = [
  "openrouter",
  "groq",
  "gemini",
  "openai",
  "anthropic",
  "custom",
];

const PROVIDER_META: Record<
  AiProvider,
  {
    label: string;
    shortLabel: string;
    freeBadge?: boolean;
    placeholder: string;
    keyUrl?: string;
    keyUrlLabel?: string;
    helper: string;
    models: ModelOption[];
  }
> = {
  openrouter: {
    label: "OpenRouter",
    shortLabel: "OpenRouter",
    freeBadge: true,
    placeholder: "sk-or-v1-…",
    keyUrl: "https://openrouter.ai/keys",
    keyUrlLabel: "Get free OpenRouter key",
    helper:
      "Easiest free setup — no credit card required. Use openrouter/free to auto-route across live zero-cost models (20 req/min, daily limit).",
    models: DEFAULT_OPENROUTER_FREE_MODELS,
  },
  groq: {
    label: "Groq",
    shortLabel: "Groq",
    freeBadge: true,
    placeholder: "gsk_…",
    keyUrl: "https://console.groq.com/keys",
    keyUrlLabel: "Get free Groq key",
    helper:
      "Fastest free tier — no credit card required. Great for snappy summaries with strong open-weight models.",
    models: [
      {
        value: "openai/gpt-oss-120b",
        label: "GPT-OSS 120B (free · strongest reasoning)",
      },
      {
        value: "llama-3.3-70b-versatile",
        label: "Llama 3.3 70B Versatile (free · balanced)",
      },
      {
        value: "openai/gpt-oss-20b",
        label: "GPT-OSS 20B (free · lightweight)",
      },
      {
        value: "llama-3.1-8b-instant",
        label: "Llama 3.1 8B Instant (free · ultra-fast)",
      },
    ],
  },
  gemini: {
    label: "Google Gemini",
    shortLabel: "Gemini",
    freeBadge: true,
    placeholder: "AIza…",
    keyUrl: "https://aistudio.google.com/apikey",
    keyUrlLabel: "Get free AI Studio key",
    helper:
      "Free tier available with no credit card in Google AI Studio. Free-tier Flash & Hydrogen models are rate-limited; Neon & Carbon require paid billing.",
    models: [
      {
        value: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash (free tier · recommended)",
      },
      {
        value: "gemini-4-hydrogen",
        label: "Gemini 4 Hydrogen (free tier · fast & smart)",
      },
      {
        value: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite (free tier · ultra-fast)",
      },
      {
        value: "gemini-helium",
        label: "Gemini Helium (efficient · high throughput)",
      },
      {
        value: "gemini-4-neon",
        label: "Gemini 4 Neon (paid · deep reasoning)",
      },
      {
        value: "gemini-4-carbon",
        label: "Gemini 4 Carbon (paid · flagship)",
      },
    ],
  },
  openai: {
    label: "OpenAI",
    shortLabel: "OpenAI",
    placeholder: "sk-…",
    keyUrl: "https://platform.openai.com/api-keys",
    keyUrlLabel: "OpenAI API keys",
    helper:
      "Requires a paid OpenAI API account (separate from a ChatGPT Plus/Pro subscription — use MCP above for your subscription).",
    models: [
      { value: "gpt-6.2-sol", label: "GPT-6.2 Sol (balanced · recommended)" },
      { value: "gpt-6-luna", label: "GPT-6 Luna (fast · lowest cost)" },
      { value: "gpt-6.1-terra", label: "GPT-6.1 Terra (natural & visual)" },
      { value: "gpt-6.3-astra", label: "GPT-6.3 Astra (flagship reasoning)" },
    ],
  },
  anthropic: {
    label: "Anthropic Claude",
    shortLabel: "Claude",
    placeholder: "sk-ant-…",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyUrlLabel: "Anthropic API keys",
    helper:
      "Requires a paid Anthropic API account (separate from a Claude Pro/Max subscription — use MCP above for your subscription).",
    models: [
      {
        value: "claude-sonnet-5-6",
        label: "Claude Sonnet 5.6 (balanced · recommended)",
      },
      {
        value: "claude-haiku-5-5",
        label: "Claude Haiku 5.5 (fast · low cost)",
      },
      { value: "claude-opus-5-6", label: "Claude Opus 5.6 (deep analysis)" },
      {
        value: "claude-fable-5-2",
        label: "Claude Fable 5.2 (flagship reasoning)",
      },
    ],
  },
  custom: {
    label: "Custom (OpenAI-compatible)",
    shortLabel: "Custom URL",
    placeholder: "Optional API key…",
    helper:
      "Use any OpenAI-compatible API endpoint (e.g. Cerebras trial, Together, Fireworks, DeepSeek, or a public HTTPS tunnel). Note: Marginalia's cloud backend cannot reach localhost directly.",
    models: [],
  },
};

const MCP_TOOL_GROUPS = [
  {
    group: "Highlights & Clips",
    tools:
      "list_highlights, get_highlight, create_highlight, update_highlight, delete_highlight, bulk_update_highlights, bulk_delete_highlights",
  },
  {
    group: "Notes & Whiteboards",
    tools:
      "list_notes, get_note, create_note, update_note, delete_note, bulk_delete_notes, get_whiteboard, draw_on_whiteboard, clear_whiteboard",
  },
  {
    group: "Collections, Tags & Domains",
    tools:
      "list_collections, create_collection, rename_collection, delete_collection, list_tags, rename_tag, list_domains",
  },
  {
    group: "To-dos",
    tools:
      "list_todos, create_todo, update_todo, delete_todo, clear_completed_todos, reorder_todos",
  },
  {
    group: "Settings, Plan & Export",
    tools: "get_settings, update_settings, get_usage_and_plan, export_library",
  },
  {
    group: "Search & AI",
    tools: "search_library, get_library_summary",
  },
];

function getMcpEndpointUrl(): string {
  const siteUrl =
    (import.meta.env.VITE_CONVEX_SITE_URL as string | undefined)?.trim() ?? "";
  if (siteUrl) {
    return `${siteUrl.replace(/\/+$/, "")}/mcp`;
  }
  const convexUrl =
    (import.meta.env.VITE_CONVEX_URL as string | undefined) ?? "";
  if (convexUrl.includes(".convex.cloud")) {
    return `${convexUrl.replace(".convex.cloud", ".convex.site").replace(/\/+$/, "")}/mcp`;
  }
  return "https://posh-iguana-584.convex.site/mcp";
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
  if (client === "antigravity") {
    return [
      "# Antigravity Desktop App (recommended — no file editing):",
      "1. Open Plugins → Installed → scroll to MCP Servers → Add MCP Server (+).",
      "2. Choose + Custom.",
      `3. Server URL: ${endpoint}`,
      `4. Click + Add extra header → Name: Authorization · Value: Bearer ${authToken}`,
      "5. Save. Works in the Desktop App, IDE, and synced Remote/Mobile agents.",
      "",
      "# Or add this directly to ~/.gemini/config/mcp_config.json:",
      JSON.stringify(
        {
          mcpServers: {
            marginalia: {
              serverUrl: endpoint,
              headers: {
                Authorization: `Bearer ${authToken}`,
              },
            },
          },
        },
        null,
        2,
      ),
    ].join("\n");
  }
  if (client === "gemini") {
    return [
      "# Gemini App (web / mobile / desktop at gemini.google.com) — OAuth 2.0:",
      "1. Go to Settings → Connected Apps → + Custom.",
      `2. Server URL: ${endpoint}`,
      "3. Click Next — Marginalia's OAuth 2.0 sign-in prompt opens automatically!",
      "4. Sign in to Marginalia and click Authorize (no token copy-paste needed).",
      "   Once connected on web, it syncs automatically to the Gemini mobile app.",
      "",
      "# Gemini CLI (uses your personal Bearer token directly):",
      JSON.stringify(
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
      ),
    ].join("\n");
  }
  if (client === "chatgpt") {
    return [
      "In ChatGPT (Plus / Pro / Team):",
      "1. Open Settings → Connectors (or Developer Mode → Create app / MCP).",
      `2. Server URL: ${endpoint}?token=${authToken}`,
      `   (Or use header: Authorization: Bearer ${authToken})`,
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
  const aiStatus = useQuery(api.aiUsage.getStatus);
  const saveAiConfig = useMutation(api.settings.saveAiConfig);
  const backfillEmbeddings = useAction(api.embeddings.backfillForUser);
  const [indexing, setIndexing] = useState(false);
  const tokens = (useQuery(api.mcpTokens.list) ?? []) as McpTokenSummary[];
  const createToken = useMutation(api.mcpTokens.create);
  const revokeToken = useMutation(api.mcpTokens.revoke);

  const [selectedProvider, setSelectedProvider] = useState<AiProvider | null>(
    null,
  );
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [customBaseUrlInput, setCustomBaseUrlInput] = useState<string | null>(
    null,
  );
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [customModelInput, setCustomModelInput] = useState("");
  const [useCustomModel, setUseCustomModel] = useState(false);
  const [savingAi, setSavingAi] = useState(false);

  const [liveOpenRouterModels, setLiveOpenRouterModels] = useState<
    ModelOption[] | null
  >(null);
  const [loadingOpenRouter, setLoadingOpenRouter] = useState(false);

  const [tokenLabel, setTokenLabel] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [snippetClient, setSnippetClient] =
    useState<SnippetClient>("antigravity");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const endpoint = getMcpEndpointUrl();
  const savedActiveProvider = (aiConfig?.provider as AiProvider) ?? "gemini";
  const activeProvider: AiProvider = selectedProvider ?? savedActiveProvider;
  const providerInfo = PROVIDER_META[activeProvider];
  const providerSaved = aiConfig?.providers?.[activeProvider];
  const availableModels: ModelOption[] =
    activeProvider === "openrouter" && liveOpenRouterModels
      ? liveOpenRouterModels
      : providerInfo.models;

  const savedModel = providerSaved?.model ?? "";
  const effectiveModel =
    activeProvider === "custom"
      ? (selectedModel ?? savedModel)
      : useCustomModel
        ? customModelInput.trim()
        : (selectedModel ?? savedModel ?? availableModels[0]?.value ?? "");

  const hasSavedLegacyModel =
    activeProvider !== "custom" &&
    Boolean(savedModel) &&
    !availableModels.some((m) => m.value === savedModel);

  const effectiveBaseUrl =
    customBaseUrlInput ?? aiConfig?.providers?.custom?.baseUrl ?? "";

  async function refreshOpenRouterFreeModels() {
    setLoadingOpenRouter(true);
    try {
      const res = await fetch("https://openrouter.ai/api/v1/models");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        data?: Array<{ id: string; name?: string }>;
      };
      const freeList = (json.data ?? [])
        .filter((m) => m.id === "openrouter/free" || m.id.endsWith(":free"))
        .map((m) => ({
          value: m.id,
          label:
            m.id === "openrouter/free"
              ? "Auto Free Router — picks best free model (recommended)"
              : m.name || m.id,
        }))
        .sort((a, b) => {
          if (a.value === "openrouter/free") return -1;
          if (b.value === "openrouter/free") return 1;
          return a.label.localeCompare(b.label);
        });
      if (freeList.length === 0) {
        throw new Error("No free models returned");
      }
      setLiveOpenRouterModels(freeList);
      toast.success(`Loaded ${freeList.length} live free OpenRouter models`);
    } catch {
      toast.error(
        "Could not refresh OpenRouter's live list — showing saved free defaults.",
      );
    } finally {
      setLoadingOpenRouter(false);
    }
  }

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
    if (activeProvider === "custom") {
      if (!effectiveBaseUrl.trim()) {
        toast.error("Enter a Base URL for your custom endpoint.");
        return;
      }
      if (!effectiveModel.trim()) {
        toast.error("Enter a Model ID for your custom endpoint.");
        return;
      }
    } else if (!effectiveModel.trim()) {
      toast.error("Pick a model or enter a custom model ID.");
      return;
    }

    setSavingAi(true);
    try {
      const payload: Record<string, unknown> = { provider: activeProvider };
      const trimmedKey = apiKeyInput.trim();
      const modelVal = effectiveModel.trim();

      if (activeProvider === "openrouter") {
        if (trimmedKey) payload.openrouterApiKey = trimmedKey;
        payload.openrouterModel = modelVal;
      } else if (activeProvider === "groq") {
        if (trimmedKey) payload.groqApiKey = trimmedKey;
        payload.groqModel = modelVal;
      } else if (activeProvider === "gemini") {
        if (trimmedKey) payload.geminiApiKey = trimmedKey;
        payload.geminiModel = modelVal;
      } else if (activeProvider === "openai") {
        if (trimmedKey) payload.openaiApiKey = trimmedKey;
        payload.openaiModel = modelVal;
      } else if (activeProvider === "anthropic") {
        if (trimmedKey) payload.anthropicApiKey = trimmedKey;
        payload.anthropicModel = modelVal;
      } else {
        payload.customAiBaseUrl = effectiveBaseUrl.trim();
        if (trimmedKey) payload.customAiApiKey = trimmedKey;
        payload.customAiModel = modelVal;
      }

      await saveAiConfig(payload as Parameters<typeof saveAiConfig>[0]);
      setApiKeyInput("");
      setUseCustomModel(false);
      toast.success(`${providerInfo.label} set as active provider`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save AI settings."));
    } finally {
      setSavingAi(false);
    }
  }

  async function handleClearKey() {
    try {
      if (activeProvider === "openrouter")
        await saveAiConfig({ openrouterApiKey: null });
      else if (activeProvider === "groq")
        await saveAiConfig({ groqApiKey: null });
      else if (activeProvider === "gemini")
        await saveAiConfig({ geminiApiKey: null });
      else if (activeProvider === "openai")
        await saveAiConfig({ openaiApiKey: null });
      else if (activeProvider === "anthropic")
        await saveAiConfig({ anthropicApiKey: null });
      else await saveAiConfig({ customAiApiKey: null });
      toast.success(`${providerInfo.label} API key removed`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not remove API key."));
    }
  }

  async function handleCreateToken() {
    setCreatingToken(true);
    try {
      const result = await createToken({
        label: tokenLabel.trim() || "Antigravity / ChatGPT / Claude",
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

  async function handleIndexLibrary() {
    setIndexing(true);
    try {
      const res = await backfillEmbeddings({});
      if (res.rateLimited) {
        toast.error(
          `Indexed ${res.embedded} items before hitting Gemini's free rate limit — retry shortly.`,
        );
      } else if (res.embedded === 0 && res.failed === 0) {
        toast.success("All highlights and notes are already indexed");
      } else {
        toast.success(
          `Indexed ${res.embedded} item${res.embedded === 1 ? "" : "s"}${res.failed ? ` (${res.failed} failed)` : ""}`,
        );
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not index library."));
    } finally {
      setIndexing(false);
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
          Connect <strong>Antigravity</strong>, <strong>ChatGPT</strong>,{" "}
          <strong>Claude</strong>, or <strong>Gemini CLI</strong> via MCP — or
          use a <strong>free API key</strong> (OpenRouter, Groq, or Gemini) for
          in-app <strong>Ask Marginalia</strong>.
        </p>
      </div>

      {/* Honest explanation about subscriptions vs API keys */}
      <div className="flex items-start gap-3 rounded-lg border border-rule bg-paper-2 p-4 text-xs leading-relaxed text-ink-3">
        <Info size={15} className="mt-0.5 shrink-0 text-accent-2" />
        <div>
          <strong className="text-ink">
            Two ways to use AI with Marginalia:
          </strong>{" "}
          (1) Connect an external AI app below using Marginalia’s{" "}
          <strong>MCP Server</strong> to use your existing subscription with no
          API bill. (2) Grab a free API key from <strong>OpenRouter</strong>,{" "}
          <strong>Groq</strong>, or <strong>Google AI Studio</strong> below to
          chat directly inside the dashboard via <strong>Ask Marginalia</strong>
          .
        </div>
      </div>

      {/* Desktop-only Local AI (Ollama / LM Studio) & Local MCP Bridge */}
      <LocalAiMcpSection />

      {/* MCP Server Section */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-4 flex items-center gap-2">
          <Bot size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            MCP Server (Works with Subscriptions)
          </h2>
          <span className="ml-auto rounded-full border border-rule bg-paper px-2 py-0.5 font-mono text-[10px] text-ink-3">
            35 tools · Streamable HTTP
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
            placeholder="Label (e.g. Antigravity, ChatGPT, Claude)"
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
                ["antigravity", "Antigravity"],
                ["gemini", "Gemini"],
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

      {/* In-app AI (Free & Paid API Keys) Section */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Sparkles size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            In-app Ask Marginalia
          </h2>
          {aiConfig?.provider && (
            <span className="ml-auto rounded-full border border-rule bg-paper px-2.5 py-0.5 font-mono text-[10px] text-ink-3">
              Active:{" "}
              <span className="font-medium text-ink">
                {PROVIDER_META[savedActiveProvider]?.shortLabel ??
                  savedActiveProvider}
              </span>
            </span>
          )}
        </div>
        <p className="mb-4 text-xs leading-relaxed text-ink-3">
          Query your library straight from the <strong>Ask Marginalia</strong>{" "}
          button in the top bar and save answers as notes. Pick a{" "}
          <strong>FREE</strong> provider below to get started with no credit
          card.
        </p>

        {/* Provider selector */}
        <div className="mb-4 flex flex-wrap gap-1.5">
          {PROVIDER_ORDER.map((p) => {
            const meta = PROVIDER_META[p];
            const configured = Boolean(aiConfig?.providers?.[p]?.hasKey);
            const isActiveSaved = savedActiveProvider === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setSelectedProvider(p);
                  setSelectedModel(null);
                  setCustomModelInput("");
                  setUseCustomModel(false);
                  setApiKeyInput("");
                  setCustomBaseUrlInput(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors ${
                  activeProvider === p
                    ? "border-accent bg-accent-tint font-medium text-ink"
                    : "border-rule bg-paper text-ink-3 hover:text-ink"
                }`}
              >
                <span>{meta.shortLabel}</span>
                {meta.freeBadge && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                    Free
                  </span>
                )}
                {configured && (
                  <span
                    className="text-emerald-600 dark:text-emerald-400"
                    title={isActiveSaved ? "Active provider" : "Key saved"}
                  >
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Provider helper + direct key link */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink-3">
          <span className="flex-1">{providerInfo.helper}</span>
          {providerInfo.keyUrl && (
            <a
              href={providerInfo.keyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded border border-rule-2 bg-paper-2 px-2.5 py-1 font-mono text-[10px] font-medium text-ink hover:bg-paper"
            >
              {providerInfo.keyUrlLabel}
              <ExternalLink size={10} />
            </a>
          )}
        </div>

        <div className="space-y-3">
          {activeProvider === "custom" && (
            <div>
              <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                Base URL (OpenAI-compatible)
              </label>
              <Input
                type="url"
                value={effectiveBaseUrl}
                onChange={(e) => setCustomBaseUrlInput(e.target.value)}
                placeholder="https://api.cerebras.ai/v1"
                className="bg-paper font-mono text-xs"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              {providerInfo.label} API Key
              {activeProvider === "custom" ? " (optional)" : ""}
            </label>
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  providerSaved?.hasKey && providerSaved.keyPreview
                    ? `Saved (${providerSaved.keyPreview}) — enter new key to replace`
                    : providerInfo.placeholder
                }
                className="flex-1 bg-paper font-mono text-xs"
              />
              {providerSaved?.keyPreview && (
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
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                Model
              </label>
              {activeProvider === "openrouter" && (
                <button
                  type="button"
                  disabled={loadingOpenRouter}
                  onClick={() => void refreshOpenRouterFreeModels()}
                  className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-3 hover:text-ink disabled:opacity-50"
                >
                  <RefreshCw
                    size={10}
                    className={loadingOpenRouter ? "animate-spin" : ""}
                  />
                  {loadingOpenRouter
                    ? "Refreshing…"
                    : liveOpenRouterModels
                      ? `Live list (${liveOpenRouterModels.length})`
                      : "Refresh free models"}
                </button>
              )}
            </div>

            {activeProvider === "custom" ? (
              <Input
                value={effectiveModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                placeholder="e.g. gpt-oss-120b or qwen-3.8-27b"
                className="bg-paper font-mono text-xs"
              />
            ) : (
              <div className="space-y-2">
                <select
                  value={
                    useCustomModel
                      ? CUSTOM_MODEL_SENTINEL
                      : effectiveModel || availableModels[0]?.value || ""
                  }
                  onChange={(e) => {
                    if (e.target.value === CUSTOM_MODEL_SENTINEL) {
                      setUseCustomModel(true);
                      setCustomModelInput(effectiveModel);
                    } else {
                      setUseCustomModel(false);
                      setSelectedModel(e.target.value);
                    }
                  }}
                  className="h-9 w-full rounded-md border border-input bg-paper px-3 text-xs text-ink outline-none focus:ring-1 focus:ring-ring"
                >
                  {availableModels.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                  {hasSavedLegacyModel && (
                    <option value={savedModel}>
                      {savedModel} (legacy / saved)
                    </option>
                  )}
                  <option value={CUSTOM_MODEL_SENTINEL}>
                    Other / custom model ID…
                  </option>
                </select>
                {useCustomModel && (
                  <Input
                    value={customModelInput}
                    onChange={(e) => setCustomModelInput(e.target.value)}
                    placeholder="Enter exact model ID (e.g. gemini-3.8-flash)"
                    className="bg-paper font-mono text-xs"
                  />
                )}
              </div>
            )}
          </div>

          <div className="flex justify-end pt-1">
            <Button
              type="button"
              size="sm"
              disabled={savingAi}
              onClick={() => void handleSaveAi()}
              className="h-8 px-4 text-xs"
            >
              {savingAi ? "Saving…" : `Save & use ${providerInfo.shortLabel}`}
            </Button>
          </div>
        </div>
      </section>

      {/* Usage & Semantic Embeddings Card */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Activity size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            Usage Limits &amp; Semantic Grouping
          </h2>
          {aiStatus?.embeddings && (
            <span
              className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] ${
                aiStatus.embeddings.active
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                  : "border border-rule bg-paper text-ink-3"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  aiStatus.embeddings.active ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {aiStatus.embeddings.active
                ? "Semantic AI active"
                : aiStatus.embeddings.fallbackReason === "rate_limited"
                  ? "Rate-limited · Fallback"
                  : "Keyword fallback"}
            </span>
          )}
        </div>

        <p className="mb-4 text-xs leading-relaxed text-ink-3">
          API providers don’t expose exact remaining account quota over HTTP, so
          Marginalia tracks requests sent from this app today (UTC) against
          known free-tier reference limits.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          {/* In-app Chat Usage */}
          <div className="space-y-2 rounded-lg border border-rule bg-paper p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">Ask Marginalia today</span>
              <span className="font-mono text-[10.5px] tabular-nums text-ink-3">
                {aiStatus?.chat
                  ? aiStatus.chat.dailyLimit
                    ? `${aiStatus.chat.requestsToday} / ${aiStatus.chat.dailyLimit}`
                    : `${aiStatus.chat.requestsToday} sent`
                  : "—"}
              </span>
            </div>
            {aiStatus?.chat?.dailyLimit ? (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{
                    width: `${Math.min(100, (aiStatus.chat.requestsToday / aiStatus.chat.dailyLimit) * 100)}%`,
                  }}
                />
              </div>
            ) : null}
            <div className="text-[11px] text-ink-4">
              Provider:{" "}
              <span className="font-medium text-ink-2">
                {PROVIDER_META[savedActiveProvider]?.shortLabel ??
                  savedActiveProvider}
              </span>
              {aiStatus?.chat?.lastErrorStatus === 429 && (
                <span className="ml-1.5 text-amber-600">
                  · Last call hit 429 limit
                </span>
              )}
            </div>
          </div>

          {/* Semantic Embeddings Usage */}
          <div className="space-y-2 rounded-lg border border-rule bg-paper p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">
                Gemini embeddings today
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-ink-3">
                {aiStatus?.embeddings
                  ? `${aiStatus.embeddings.requestsToday} / ${aiStatus.embeddings.dailyLimit}`
                  : "—"}
              </span>
            </div>
            {aiStatus?.embeddings && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{
                    width: `${Math.min(100, (aiStatus.embeddings.requestsToday / aiStatus.embeddings.dailyLimit) * 100)}%`,
                  }}
                />
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-[11px] text-ink-4">
              <span>
                {aiStatus?.embeddings
                  ? `${aiStatus.embeddings.indexedCount} / ${aiStatus.embeddings.totalItems} items indexed`
                  : "Loading…"}
              </span>
              <button
                type="button"
                disabled={indexing || !aiStatus?.embeddings?.hasGeminiKey}
                onClick={() => void handleIndexLibrary()}
                className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-2 underline hover:text-ink disabled:opacity-40 disabled:no-underline"
              >
                <RefreshCw
                  size={10}
                  className={indexing ? "animate-spin" : ""}
                />
                {indexing ? "Indexing…" : "Index now"}
              </button>
            </div>
          </div>
        </div>

        {aiStatus?.embeddings && !aiStatus.embeddings.hasGeminiKey && (
          <div className="mt-3 rounded-lg border border-dashed border-rule bg-paper px-3.5 py-2.5 text-[11.5px] text-ink-3">
            Add a free <strong>Google Gemini API key</strong> above (even if you
            use OpenRouter/Groq for chat) to turn on true{" "}
            <strong>Semantic AI</strong> grouping for related highlights, notes,
            and YouTube clip transcripts. Without it, Marginalia cleanly falls
            back to tag, collection, and keyword matching.
          </div>
        )}
      </section>
    </div>
  );
}
