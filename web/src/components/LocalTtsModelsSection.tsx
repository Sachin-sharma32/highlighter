import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Cpu,
  Download,
  FolderUp,
  HardDrive,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  cancelLocalTtsInstall,
  getLocalTtsCatalog,
  isDesktopApp,
  pickTtsReferenceAudio,
  stopLocalTtsServers,
  subscribeLocalTtsProgress,
  synthesizeLocalTts,
  uninstallLocalTtsModel,
  installLocalTtsModel,
  type LocalTtsCatalogResponse,
  type LocalTtsModelInfo,
  type LocalTtsProgressEvent,
} from "@/lib/desktop";
import {
  clearKokoroCache,
  isKokoroCached,
  loadKokoro,
  synthesizeChunk,
} from "@/lib/tts/kokoroClient";
import { base64ToBlob } from "@/lib/tts/cloudTts";
import {
  compatibilityBadgeClass,
  formatBytesCompact,
  readLocalTtsPrefs,
  shortFileName,
  writeLocalTtsPrefs,
  type LocalTtsModelId,
  type LocalTtsPrefs,
} from "@/lib/localTtsStore";
import { friendlyErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const SAMPLE_PREVIEW_TEXT =
  "Hello from Marginalia. The afternoon light fell softly across the open pages.";

export function LocalTtsModelsSection() {
  const runningInDesktop = isDesktopApp();
  const [catalog, setCatalog] = useState<LocalTtsCatalogResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [kokoroReady, setKokoroReady] = useState(false);
  const [kokoroProgress, setKokoroProgress] = useState<number | null>(null);
  const [progressByModel, setProgressByModel] = useState<
    Record<string, LocalTtsProgressEvent>
  >({});
  const [prefs, setPrefs] = useState<LocalTtsPrefs>(() => readLocalTtsPrefs());
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const stopPreview = useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewingId(null);
  }, []);

  const refreshCatalog = useCallback(async () => {
    if (!runningInDesktop) return;
    setLoadingCatalog(true);
    try {
      const [nextCatalog, cached] = await Promise.all([
        getLocalTtsCatalog(),
        isKokoroCached(),
      ]);
      setCatalog(nextCatalog);
      setKokoroReady(cached);
    } finally {
      setLoadingCatalog(false);
    }
  }, [runningInDesktop]);

  useEffect(() => {
    if (!runningInDesktop) return;
    void refreshCatalog();

    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeLocalTtsProgress((ev) => {
      if (!active) return;
      if (ev.stage === "done") {
        setProgressByModel((prev) => {
          const copy = { ...prev };
          delete copy[ev.modelId];
          return copy;
        });
        toast.success(`Installed ${ev.modelId} — ready to use locally!`);
        void refreshCatalog();
        return;
      }
      if (ev.stage === "cancelled") {
        setProgressByModel((prev) => {
          const copy = { ...prev };
          delete copy[ev.modelId];
          return copy;
        });
        void refreshCatalog();
        return;
      }
      if (ev.stage === "error") {
        setProgressByModel((prev) => {
          const copy = { ...prev };
          delete copy[ev.modelId];
          return copy;
        });
        toast.error(ev.message || "Model installation failed.");
        void refreshCatalog();
        return;
      }
      setProgressByModel((prev) => ({ ...prev, [ev.modelId]: ev }));
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

    return () => {
      active = false;
      unsub?.();
      stopPreview();
    };
  }, [refreshCatalog, runningInDesktop, stopPreview]);

  if (!runningInDesktop) return null;

  function updatePrefs(patch: Partial<LocalTtsPrefs>) {
    const next = writeLocalTtsPrefs(patch);
    setPrefs(next);
  }

  async function handleInstall(model: LocalTtsModelInfo) {
    if (model.id === "kokoro-82m") {
      if (kokoroProgress !== null) return;
      setKokoroProgress(0);
      try {
        const backend = await loadKokoro((pct) => {
          setKokoroProgress(Math.max(0, Math.min(100, pct)));
        });
        setKokoroReady(true);
        setKokoroProgress(null);
        toast.success(`Kokoro-82M installed (${backend.toUpperCase()})`);
      } catch (err) {
        setKokoroProgress(null);
        toast.error(friendlyErrorMessage(err, "Could not install Kokoro-82M."));
      }
      return;
    }

    setProgressByModel((prev) => ({
      ...prev,
      [model.id]: {
        modelId: model.id,
        stage: "starting",
        percent: 1,
        downloadedBytes: 0,
        totalBytes: null,
        message: "Starting download…",
      },
    }));
    try {
      await installLocalTtsModel(model.id);
    } catch {
      // Progress event handler surfaces detailed error toast.
    }
  }

  async function handleCancel(modelId: string) {
    try {
      await cancelLocalTtsInstall(modelId);
    } catch {
      /* ignore */
    }
  }

  async function handleRemove(model: LocalTtsModelInfo) {
    setBusyModelId(model.id);
    try {
      if (model.id === "kokoro-82m") {
        await clearKokoroCache();
        setKokoroReady(false);
        toast.success("Removed cached Kokoro-82M model");
      } else {
        await uninstallLocalTtsModel(model.id);
        if (prefs.activeModelId === model.id) {
          updatePrefs({ activeModelId: "kokoro-82m" });
        }
        toast.success(`Removed ${model.name}`);
      }
      await refreshCatalog();
    } catch (err) {
      toast.error(friendlyErrorMessage(err, `Could not remove ${model.name}.`));
    } finally {
      setBusyModelId(null);
    }
  }

  async function handleUseModel(modelId: LocalTtsModelId) {
    if (prefs.activeModelId !== modelId && modelId === "kokoro-82m") {
      void stopLocalTtsServers();
    }
    updatePrefs({ activeModelId: modelId, overrideCloud: true });
    toast.success(
      modelId === "kokoro-82m"
        ? "Using Kokoro-82M locally"
        : `Switched local voice model to ${catalog?.models.find((m) => m.id === modelId)?.name ?? modelId}`,
    );
  }

  async function handlePreview(model: LocalTtsModelInfo) {
    if (previewingId === model.id) {
      stopPreview();
      return;
    }
    stopPreview();
    setPreviewingId(model.id);
    try {
      let blob: Blob;
      if (model.id === "kokoro-82m") {
        if (!kokoroReady) {
          await loadKokoro((pct) => setKokoroProgress(pct));
          setKokoroReady(true);
          setKokoroProgress(null);
        }
        blob = await synthesizeChunk(SAMPLE_PREVIEW_TEXT, prefs.kokoroVoice);
      } else if (model.runtime === "orpheus") {
        const res = await synthesizeLocalTts({
          modelId: model.id,
          text: `${SAMPLE_PREVIEW_TEXT} <chuckle> Sounds pretty natural, right?`,
          voice: prefs.orpheusVoice,
        });
        blob = base64ToBlob(res.audioBase64, res.mimeType || "audio/wav");
      } else {
        const res = await synthesizeLocalTts({
          modelId: model.id,
          text: SAMPLE_PREVIEW_TEXT,
          refAudioPath: prefs.f5RefAudioPath || undefined,
          refText: prefs.f5RefText || undefined,
        });
        blob = base64ToBlob(res.audioBase64, res.mimeType || "audio/wav");
      }

      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const el = new Audio(url);
      previewAudioRef.current = el;
      el.onended = () => stopPreview();
      el.onerror = () => stopPreview();
      await el.play();
    } catch (err) {
      stopPreview();
      setKokoroProgress(null);
      toast.error(
        friendlyErrorMessage(err, `Could not preview ${model.name}.`),
      );
    }
  }

  async function handlePickF5Ref() {
    try {
      const path = await pickTtsReferenceAudio();
      if (path) {
        updatePrefs({ f5RefAudioPath: path });
        toast.success(`Selected voice sample: ${shortFileName(path)}`);
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not select audio sample."));
    }
  }

  const hw = catalog?.hardware;

  return (
    <section
      data-testid="local-tts-models-section"
      className="space-y-4 rounded-lg border border-rule bg-paper p-4"
    >
      {/* Header + override toggle */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-medium text-ink">
            <Sparkles size={14} className="text-accent" />
            Local Open-Source Voice Models
          </h3>
          <p className="text-[11.5px] text-ink-3">
            Hardware-checked local models installed directly inside Marginalia.
            When enabled, your selected local model overrides cloud TTS.
          </p>
        </div>

        <button
          type="button"
          onClick={() => updatePrefs({ overrideCloud: !prefs.overrideCloud })}
          className={cn(
            "inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 font-mono text-[10.5px] font-medium transition-colors",
            prefs.overrideCloud
              ? "border-accent/50 bg-accent-tint text-ink"
              : "border-rule bg-paper-2 text-ink-3 hover:text-ink",
          )}
        >
          {prefs.overrideCloud ? "Local override ON" : "Use local override"}
        </button>
      </div>

      {/* Detected PC Hardware Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rule bg-paper-2/70 px-3 py-2 text-[11px]">
        {hw ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <Cpu size={12} className="text-ink-4" />
              <span className="font-medium text-ink">
                {hw.gpuName ? hw.gpuName : "CPU only"}
              </span>
              {hw.gpuVramGb > 0 && (
                <span className="font-mono text-[10px] text-ink-4">
                  ({hw.gpuVramGb.toFixed(1)} GB VRAM)
                </span>
              )}
            </span>
            <span className="font-mono text-[10.5px] text-ink-3">
              {hw.cpuCores} threads · {hw.totalRamGb.toFixed(0)} GB RAM
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-ink-3">
              <HardDrive size={11} className="text-ink-4" />
              {hw.freeDiskGb.toFixed(1)} GB free
            </span>
          </div>
        ) : (
          <span className="text-ink-4">
            {loadingCatalog
              ? "Checking PC hardware…"
              : "Hardware info unavailable"}
          </span>
        )}
        <button
          type="button"
          disabled={loadingCatalog}
          onClick={() => void refreshCatalog()}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-2 font-mono text-[10px] text-ink-3 transition-colors hover:text-ink disabled:opacity-50"
        >
          <RefreshCw
            size={10}
            className={cn(loadingCatalog && "animate-spin")}
          />
          Re-check
        </button>
      </div>

      {/* Model Cards */}
      <div className="space-y-2.5">
        {(catalog?.models ?? []).map((model) => {
          const isKokoro = model.id === "kokoro-82m";
          const installed = isKokoro ? kokoroReady : model.installed;
          const progress = isKokoro
            ? kokoroProgress !== null
              ? {
                  stage: "downloading",
                  percent: kokoroProgress,
                  message: `Downloading Kokoro-82M… ${Math.round(kokoroProgress)}%`,
                }
              : null
            : (progressByModel[model.id] ?? null);
          const isInstalling = Boolean(progress) || model.installing;
          const isSelected = prefs.activeModelId === model.id;
          const isActive = isSelected && prefs.overrideCloud;
          const isPreviewing = previewingId === model.id;

          return (
            <div
              key={model.id}
              data-testid={`local-tts-card-${model.id}`}
              className={cn(
                "space-y-2.5 rounded-lg border p-3 transition-colors",
                isActive
                  ? "border-accent/55 bg-accent-tint/35"
                  : "border-rule bg-paper-2/30",
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[13px] font-medium text-ink">
                      {model.name}
                    </span>
                    <span
                      className={cn(
                        "rounded-md border px-1.5 py-0.5 font-mono text-[9.5px] font-medium",
                        compatibilityBadgeClass(model.compatibility.tier),
                      )}
                    >
                      {model.compatibility.badge}
                    </span>
                    {installed && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-1.5 py-0.5 font-mono text-[9.5px] text-ink-3">
                        <Check size={9} className="text-emerald-600" />
                        Installed
                        {model.diskBytes > 0
                          ? ` · ${formatBytesCompact(model.diskBytes)}`
                          : ""}
                      </span>
                    )}
                    {isActive && (
                      <span className="rounded-md bg-ink px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-paper">
                        Active
                      </span>
                    )}
                  </div>

                  <p className="m-0 text-[11.5px] leading-snug text-ink-3">
                    {model.subtitle}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-ink-4">
                    <span className="font-mono">{model.sizeLabel}</span>
                    <span>{model.license}</span>
                    {model.supportsEmotionTags && (
                      <span>Emotion tags supported</span>
                    )}
                    {model.supportsVoiceClone && (
                      <span>Zero-shot voice cloning</span>
                    )}
                  </div>
                  <p className="m-0 text-[11px] text-ink-2">
                    {model.compatibility.reason}
                  </p>
                </div>

                {/* Action buttons */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {isInstalling ? (
                    !isKokoro && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleCancel(model.id)}
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <X size={11} />
                        Cancel
                      </Button>
                    )
                  ) : !installed ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyModelId === model.id}
                      onClick={() => void handleInstall(model)}
                      className="h-7 gap-1.5 px-2.5 text-[11px]"
                    >
                      <Download size={12} />
                      Install
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant={isActive ? "secondary" : "default"}
                        onClick={() =>
                          void handleUseModel(model.id as LocalTtsModelId)
                        }
                        className="h-7 gap-1 px-2.5 text-[11px]"
                      >
                        {isActive && <Check size={11} />}
                        {isActive ? "Using" : "Use"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={previewingId !== null && !isPreviewing}
                        onClick={() => void handlePreview(model)}
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        {isPreviewing ? (
                          <Square size={10} />
                        ) : (
                          <Play size={10} />
                        )}
                        {isPreviewing ? "Stop" : "Preview"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyModelId === model.id}
                        onClick={() => void handleRemove(model)}
                        title={`Remove ${model.name}`}
                        aria-label={`Remove ${model.name}`}
                        className="h-7 w-7 p-0 text-ink-3 hover:text-red-600"
                      >
                        {busyModelId === model.id ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : (
                          <Trash2 size={11} />
                        )}
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {/* Live install progress bar */}
              {isInstalling && progress && (
                <div className="space-y-1 rounded-md border border-rule bg-paper p-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-ink-2">
                      <Loader2
                        size={11}
                        className="shrink-0 animate-spin text-accent"
                      />
                      <span className="truncate">{progress.message}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-3">
                      {Math.round(progress.percent)}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200"
                      style={{ width: `${Math.max(3, progress.percent)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Per-model voice & cloning controls when installed */}
              {installed && isKokoro && model.voices.length > 0 && (
                <div className="flex flex-col gap-1 border-t border-rule/70 pt-2">
                  <label className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-4">
                    Kokoro Narrator Voice
                  </label>
                  <select
                    value={prefs.kokoroVoice}
                    onChange={(e) =>
                      updatePrefs({ kokoroVoice: e.target.value })
                    }
                    className="h-8 w-full rounded-md border border-rule bg-paper px-2 text-[12px] text-ink outline-none focus:border-accent"
                  >
                    {model.voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.note}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {installed && model.runtime === "orpheus" && isSelected && (
                <div className="space-y-1.5 border-t border-rule/70 pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-4">
                      Orpheus Voice
                    </label>
                    <span className="font-mono text-[9.5px] text-ink-4">
                      Tags: &lt;laugh&gt; &lt;chuckle&gt; &lt;sigh&gt;
                      &lt;gasp&gt;
                    </span>
                  </div>
                  <select
                    value={prefs.orpheusVoice}
                    onChange={(e) =>
                      updatePrefs({ orpheusVoice: e.target.value })
                    }
                    className="h-8 w-full rounded-md border border-rule bg-paper px-2 text-[12px] text-ink outline-none focus:border-accent"
                  >
                    {model.voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.note}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {installed && model.supportsVoiceClone && isSelected && (
                <div className="space-y-2 border-t border-rule/70 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-4">
                      <Mic size={10} />
                      Reference Voice Clip (Optional)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handlePickF5Ref()}
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <FolderUp size={11} />
                        {prefs.f5RefAudioPath
                          ? shortFileName(prefs.f5RefAudioPath)
                          : "Choose sample"}
                      </Button>
                      {prefs.f5RefAudioPath && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            updatePrefs({ f5RefAudioPath: "", f5RefText: "" })
                          }
                          className="h-7 w-7 p-0"
                          title="Reset to default sample"
                        >
                          <X size={11} />
                        </Button>
                      )}
                    </div>
                  </div>
                  {prefs.f5RefAudioPath && (
                    <Input
                      type="text"
                      value={prefs.f5RefText}
                      onChange={(e) =>
                        updatePrefs({ f5RefText: e.target.value })
                      }
                      placeholder="Exact words spoken in your sample clip (recommended for best cloning)"
                      className="h-8 bg-paper text-[11.5px]"
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {catalog?.storageDir && (
        <p
          className="m-0 truncate font-mono text-[10px] text-ink-4"
          title={catalog.storageDir}
        >
          Models stored in: {catalog.storageDir}
        </p>
      )}
    </section>
  );
}
