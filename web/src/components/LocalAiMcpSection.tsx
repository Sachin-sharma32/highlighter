import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  Cpu,
  Link2,
  Loader2,
  Plug,
  Power,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  configureLocalMcp,
  getLocalMcpStatus,
  isDesktopApp,
  probeLocalAi,
  refreshWindowsJumpList,
  type LocalAiProviderProbe,
  type LocalMcpStatus,
} from "@/lib/desktop";
import {
  activeLocalAiBaseUrl,
  buildLocalMcpClientSnippet,
  DEFAULT_LOCAL_AI_PREFS,
  readLocalAiPrefs,
  saveLocalAiPrefs,
  type LocalAiPrefs,
  type LocalAiProvider,
} from "@/lib/localAiStore";
import { friendlyErrorMessage } from "@/lib/errors";

type LocalSnippetClient = "antigravity" | "cursor" | "claude";

export function LocalAiMcpSection() {
  const desktop = isDesktopApp();
  const [prefs, setPrefs] = useState<LocalAiPrefs>(() => readLocalAiPrefs());
  const [probes, setProbes] = useState<LocalAiProviderProbe[]>([]);
  const [scanning, setScanning] = useState(false);

  const [mcpStatus, setMcpStatus] = useState<LocalMcpStatus | null>(null);
  const [portInput, setPortInput] = useState("17845");
  const [togglingMcp, setTogglingMcp] = useState(false);
  const [snippetClient, setSnippetClient] =
    useState<LocalSnippetClient>("antigravity");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [refreshingShell, setRefreshingShell] = useState(false);

  const scanLocalAi = useCallback(
    async (
      ollamaUrl: string,
      lmStudioUrl: string,
      silent = false,
    ): Promise<void> => {
      if (!desktop) return;
      setScanning(true);
      try {
        const results = await probeLocalAi({
          ollamaUrl,
          lmstudioUrl: lmStudioUrl,
        });
        setProbes(results);
        if (!silent) {
          const totalModels = results.reduce(
            (sum, p) => sum + p.models.length,
            0,
          );
          if (totalModels > 0) {
            toast.success(
              `Found ${totalModels} local model${totalModels === 1 ? "" : "s"}`,
            );
          } else {
            toast.message(
              "No running Ollama or LM Studio servers detected on localhost",
            );
          }
        }
      } finally {
        setScanning(false);
      }
    },
    [desktop],
  );

  useEffect(() => {
    if (!desktop) return;
    const current = readLocalAiPrefs();
    void scanLocalAi(current.ollamaUrl, current.lmStudioUrl, true);
    void getLocalMcpStatus().then((status) => {
      if (status) {
        setMcpStatus(status);
        setPortInput(String(status.port));
      }
    });
  }, [desktop, scanLocalAi]);

  if (!desktop) return null;

  const activeProbe = probes.find((p) => p.provider === prefs.provider);
  const detectedModels = activeProbe?.models ?? [];
  const ollamaProbe = probes.find((p) => p.provider === "ollama");
  const lmStudioProbe = probes.find((p) => p.provider === "lmstudio");

  function updatePrefs(patch: Partial<LocalAiPrefs>) {
    const next = saveLocalAiPrefs(patch);
    setPrefs(next);
  }

  function handleProviderChange(provider: LocalAiProvider) {
    const probe = probes.find((p) => p.provider === provider);
    const autoModel =
      probe && probe.models.length > 0 ? probe.models[0] : prefs.model;
    updatePrefs({
      provider,
      model:
        probe && probe.models.includes(prefs.model) ? prefs.model : autoModel,
    });
  }

  function handleToggleLocalAi() {
    if (!prefs.enabled) {
      let model = prefs.model.trim();
      if (!model && detectedModels.length > 0) {
        model = detectedModels[0];
      }
      if (!model) {
        toast.error(
          "Pick or enter a local model first (start Ollama or LM Studio and click Scan).",
        );
        return;
      }
      updatePrefs({ enabled: true, model });
      toast.success(`Local AI enabled (${model})`);
    } else {
      updatePrefs({ enabled: false });
      toast.message("Switched Ask Marginalia back to cloud AI");
    }
  }

  async function handleToggleMcp(nextEnabled: boolean) {
    const parsedPort = Number.parseInt(portInput.trim(), 10);
    if (
      !Number.isFinite(parsedPort) ||
      parsedPort < 1024 ||
      parsedPort > 65535
    ) {
      toast.error("Enter a valid localhost port between 1024 and 65535.");
      return;
    }
    setTogglingMcp(true);
    try {
      const status = await configureLocalMcp({
        enabled: nextEnabled,
        port: parsedPort,
      });
      if (status) {
        setMcpStatus(status);
        setPortInput(String(status.port));
        if (nextEnabled) {
          toast.success(`Local MCP bridge running at ${status.endpointUrl}`);
        } else {
          toast.message("Local MCP bridge stopped");
        }
      }
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not update Local MCP bridge."),
      );
    } finally {
      setTogglingMcp(false);
    }
  }

  async function handleCopyText(key: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copied`);
      setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1600);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  async function handleRefreshShell() {
    setRefreshingShell(true);
    try {
      await refreshWindowsJumpList();
      toast.success(
        "Registered marginalia:// deep links and Windows Taskbar Jump List",
      );
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not refresh Windows shell hooks."),
      );
    } finally {
      setRefreshingShell(false);
    }
  }

  const localEndpoint =
    mcpStatus?.endpointUrl ?? `http://127.0.0.1:${portInput || "17845"}/mcp`;
  const localSnippet = buildLocalMcpClientSnippet(localEndpoint, snippetClient);

  return (
    <div className="space-y-6">
      {/* Local AI (Ollama / LM Studio) */}
      <section className="rounded-lg border border-rule bg-paper-2 p-5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Cpu size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            Local AI (Ollama &amp; LM Studio)
          </h2>
          <span
            className={`ml-auto rounded border px-2 py-0.5 font-mono text-[10px] ${
              prefs.enabled
                ? "border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "border-rule bg-paper text-ink-3"
            }`}
          >
            {prefs.enabled && prefs.model
              ? `Active · ${prefs.model}`
              : "100% Offline"}
          </span>
        </div>

        <p className="mb-4 text-xs leading-relaxed text-ink-3">
          Run <strong>Ask Marginalia</strong> directly against your local{" "}
          <strong>Ollama</strong> or <strong>LM Studio</strong> server using
          your attached note/highlight or local SQLite library — zero API keys,
          zero cloud requests, works even when offline.
        </p>

        {/* Live local server detection bar */}
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-rule bg-paper px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-ink-2">
            <span
              className={`h-2 w-2 rounded-full ${
                ollamaProbe?.reachable ? "bg-emerald-500" : "bg-ink-4/40"
              }`}
            />
            Ollama:{" "}
            <strong className="font-mono text-[11px] font-medium text-ink">
              {ollamaProbe?.reachable
                ? `${ollamaProbe.models.length} model${ollamaProbe.models.length === 1 ? "" : "s"}`
                : "offline"}
            </strong>
          </span>
          <span className="text-rule-2">·</span>
          <span className="inline-flex items-center gap-1.5 text-ink-2">
            <span
              className={`h-2 w-2 rounded-full ${
                lmStudioProbe?.reachable ? "bg-emerald-500" : "bg-ink-4/40"
              }`}
            />
            LM Studio:{" "}
            <strong className="font-mono text-[11px] font-medium text-ink">
              {lmStudioProbe?.reachable
                ? `${lmStudioProbe.models.length} model${lmStudioProbe.models.length === 1 ? "" : "s"}`
                : "offline"}
            </strong>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={scanning}
            onClick={() =>
              void scanLocalAi(prefs.ollamaUrl, prefs.lmStudioUrl, false)
            }
            className="ml-auto h-7 gap-1.5 text-xs"
          >
            {scanning ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <RefreshCw size={12} />
            )}
            Scan Local Models
          </Button>
        </div>

        {/* Provider switch */}
        <div className="mb-4 grid grid-cols-2 gap-2">
          {(
            [
              { id: "ollama", label: "Ollama (localhost:11434)" },
              { id: "lmstudio", label: "LM Studio (localhost:1234)" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleProviderChange(item.id)}
              className={`rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors ${
                prefs.provider === item.id
                  ? "border-accent bg-accent-tint/70 text-ink"
                  : "border-rule bg-paper text-ink-3 hover:border-rule-2 hover:text-ink"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Endpoint & model fields */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Server URL
            </label>
            <Input
              value={activeLocalAiBaseUrl(prefs)}
              onChange={(e) => {
                const val = e.target.value;
                updatePrefs(
                  prefs.provider === "lmstudio"
                    ? { lmStudioUrl: val }
                    : { ollamaUrl: val },
                );
              }}
              placeholder={
                prefs.provider === "lmstudio"
                  ? DEFAULT_LOCAL_AI_PREFS.lmStudioUrl
                  : DEFAULT_LOCAL_AI_PREFS.ollamaUrl
              }
              className="bg-paper font-mono text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Model
            </label>
            {detectedModels.length > 0 ? (
              <select
                value={detectedModels.includes(prefs.model) ? prefs.model : ""}
                onChange={(e) => updatePrefs({ model: e.target.value })}
                className="h-9 w-full rounded-md border border-rule bg-paper px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
              >
                <option value="">Select detected model…</option>
                {detectedModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                value={prefs.model}
                onChange={(e) => updatePrefs({ model: e.target.value })}
                placeholder={
                  prefs.provider === "ollama"
                    ? "e.g. llama3.2, qwen2.5:7b"
                    : "e.g. local-model"
                }
                className="bg-paper font-mono text-xs"
              />
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-ink-4">
            You can also switch between Local &amp; Cloud directly inside Ask
            Marginalia.
          </span>
          <Button
            type="button"
            size="sm"
            variant={prefs.enabled ? "outline" : "default"}
            onClick={handleToggleLocalAi}
            className="gap-1.5"
          >
            <Power size={13} />
            {prefs.enabled ? "Disable Local AI" : "Use Local AI by Default"}
          </Button>
        </div>
      </section>

      {/* Local MCP Bridge + Windows Shell Integration */}
      <section className="rounded-lg border border-rule bg-paper-2 p-5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Plug size={16} className="text-accent-2" />
          <h2 className="font-display text-lg font-medium text-ink">
            Local MCP Bridge (Offline Desktop Server)
          </h2>
          <span
            className={`ml-auto rounded border px-2 py-0.5 font-mono text-[10px] ${
              mcpStatus?.running
                ? "border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "border-rule bg-paper text-ink-3"
            }`}
          >
            {mcpStatus?.running ? `Running · :${mcpStatus.port}` : "Stopped"}
          </span>
        </div>

        <p className="mb-4 text-xs leading-relaxed text-ink-3">
          Expose a lightweight localhost JSON-RPC MCP endpoint backed by your
          local SQLite mirror &amp; offline queue (<code>search_library</code>,{" "}
          <code>list_items</code>, <code>get_library_stats</code>,{" "}
          <code>capture_task</code>, <code>capture_note</code>,{" "}
          <code>capture_highlight</code>). No cloud token required; bound
          strictly to <code>127.0.0.1</code>.
        </p>

        <div className="mb-4 flex flex-wrap items-end gap-2">
          <div className="w-28">
            <label className="mb-1 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Port
            </label>
            <Input
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              className="bg-paper font-mono text-xs"
            />
          </div>
          <div className="min-w-[200px] flex-1">
            <label className="mb-1 block font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Local Endpoint
            </label>
            <Input
              readOnly
              value={localEndpoint}
              className="bg-paper font-mono text-xs text-ink"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              void handleCopyText("mcp-url", localEndpoint, "Local MCP URL")
            }
            className="h-9 gap-1.5 text-xs"
          >
            {copiedKey === "mcp-url" ? <Check size={13} /> : <Copy size={13} />}
            Copy
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mcpStatus?.running ? "outline" : "default"}
            disabled={togglingMcp}
            onClick={() => void handleToggleMcp(!mcpStatus?.running)}
            className="h-9 gap-1.5 text-xs"
          >
            {togglingMcp ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Power size={13} />
            )}
            {mcpStatus?.running ? "Stop Bridge" : "Start Bridge"}
          </Button>
        </div>

        {mcpStatus?.lastError && (
          <p className="mb-3 rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {mcpStatus.lastError}
          </p>
        )}

        {/* Quick JSON config snippet */}
        <div className="rounded-md border border-rule bg-paper p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: "antigravity", label: "Antigravity" },
                  { id: "cursor", label: "Cursor" },
                  { id: "claude", label: "Claude Desktop" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSnippetClient(tab.id)}
                  className={`rounded px-2 py-1 font-mono text-[10.5px] transition-colors ${
                    snippetClient === tab.id
                      ? "bg-paper-2 font-semibold text-ink"
                      : "text-ink-4 hover:text-ink"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void handleCopyText(
                  "mcp-snippet",
                  localSnippet,
                  "Local MCP config",
                )
              }
              className="h-6 gap-1 px-2 text-[10.5px]"
            >
              {copiedKey === "mcp-snippet" ? (
                <Check size={11} />
              ) : (
                <Copy size={11} />
              )}
              Copy JSON
            </Button>
          </div>
          <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-ink-2">
            {localSnippet}
          </pre>
        </div>

        {/* Windows Deep Links & Jump List footer */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3.5 text-xs text-ink-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 font-medium text-ink">
              <Link2 size={13} className="text-accent-2" />
              Windows Deep Links &amp; Taskbar Jump List
            </div>
            <p className="text-[11px] text-ink-4">
              Trigger Marginalia from any app or shortcut:{" "}
              <code className="text-ink-2">marginalia://spotlight</code>,{" "}
              <code className="text-ink-2">marginalia://snip</code>,{" "}
              <code className="text-ink-2">marginalia://micro-review</code>,{" "}
              <code className="text-ink-2">marginalia://open/tasks</code>
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshingShell}
            onClick={() => void handleRefreshShell()}
            className="h-7 gap-1.5 text-xs"
          >
            {refreshingShell ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <RefreshCw size={12} />
            )}
            Refresh Jump List
          </Button>
        </div>
      </section>
    </div>
  );
}
