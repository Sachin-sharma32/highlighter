import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  ExternalLink,
  Headphones,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import {
  AZURE_NEURAL_VOICES,
  GOOGLE_CHIRP_VOICES,
  formatChars,
  type TtsEngine,
} from "@/lib/tts/cloudTts";
import { friendlyErrorMessage } from "@/lib/errors";
import { LocalTtsModelsSection } from "@/components/LocalTtsModelsSection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const ENGINE_OPTIONS: ReadonlyArray<{
  id: TtsEngine;
  title: string;
  subtitle: string;
}> = [
  {
    id: "auto",
    title: "Auto (recommended)",
    subtitle: "Google Chirp 3: HD → Azure F0 → Kokoro",
  },
  {
    id: "google",
    title: "Google Chirp 3: HD",
    subtitle: "Up to 900k chars/mo free (~16 hrs)",
  },
  {
    id: "azure",
    title: "Azure Neural (F0)",
    subtitle: "Up to 450k chars/mo free (~8 hrs)",
  },
  {
    id: "kokoro",
    title: "Kokoro (Browser)",
    subtitle: "Unlimited, free, runs in-browser",
  },
];

function UsageMeter({
  label,
  used,
  cap,
  source,
}: {
  label: string;
  used: number;
  cap: number;
  source: "byok" | "platform" | null;
}) {
  const pct = Math.min(100, Math.round((used / Math.max(1, cap)) * 100));
  const capped = used >= cap;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11.5px]">
        <span className="font-medium text-ink">
          {label}
          {source && (
            <span className="ml-2 rounded-full bg-paper-2 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.06em] text-ink-3">
              {source === "byok" ? "Your key" : "Shared free"}
            </span>
          )}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-ink-3">
          {formatChars(used)} / {formatChars(cap)} chars
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-rule">
        <div
          className={cn(
            "h-full rounded-full transition-all",
            capped ? "bg-amber-600" : "bg-accent",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function VoiceTab() {
  const cfg = useQuery(api.tts.getConfig);
  const saveConfig = useMutation(api.tts.saveConfig);

  const [googleKeyDraft, setGoogleKeyDraft] = useState("");
  const [azureKeyDraft, setAzureKeyDraft] = useState("");
  const [azureRegionDraft, setAzureRegionDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const activeEngine: TtsEngine = cfg?.engine ?? "auto";
  const azureRegionValue = azureRegionDraft ?? cfg?.azure.region ?? "eastus";

  async function handleSave(
    patch: Parameters<typeof saveConfig>[0],
    msg: string,
  ) {
    setSaving(true);
    try {
      await saveConfig(patch);
      toast.success(msg);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save voice settings."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">
          <Headphones size={12} />
          Voice &amp; Audio
        </div>
        <h2 className="font-display text-2xl font-medium tracking-tight text-ink">
          Narration Voices
        </h2>
        <p className="text-[13px] leading-relaxed text-ink-3">
          Read books and notes aloud with expressive free-tier cloud voices.
          Bring your own free key for up to{" "}
          <strong className="font-medium text-ink">1.35M chars/month</strong>{" "}
          (~25 hrs) at $0, with automatic fallback to unlimited in-browser
          Kokoro.
        </p>
      </header>

      {/* Engine selector */}
      <section className="space-y-2.5 rounded-xl border border-rule bg-paper-2/40 p-4">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-4">
          Preferred Engine
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {ENGINE_OPTIONS.map((opt) => {
            const active = activeEngine === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={saving}
                onClick={() =>
                  void handleSave(
                    { engine: opt.id },
                    `Voice engine: ${opt.title}`,
                  )
                }
                className={cn(
                  "flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors",
                  active
                    ? "border-accent/60 bg-accent-tint text-ink"
                    : "border-rule bg-paper text-ink-2 hover:border-ink-4 hover:text-ink",
                )}
              >
                <div>
                  <div className="text-[12.5px] font-medium">{opt.title}</div>
                  <div className="mt-0.5 text-[11px] text-ink-3">
                    {opt.subtitle}
                  </div>
                </div>
                {active && (
                  <Check size={14} className="mt-0.5 shrink-0 text-accent" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Desktop-only hardware-aware local TTS model manager */}
      <LocalTtsModelsSection />

      {/* Monthly free-tier usage guard */}
      {cfg && (
        <section className="space-y-3 rounded-xl border border-rule bg-paper-2/40 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-4">
              <ShieldCheck size={12} className="text-hl-sage-ink" />
              Hard Free-Tier Guard ({cfg.monthKey})
            </div>
            <span className="text-[10.5px] text-ink-4">
              Stops before paid billing
            </span>
          </div>
          <div className="space-y-3">
            <UsageMeter
              label="Google Chirp 3: HD"
              used={cfg.google.charsUsed}
              cap={cfg.google.charsCap}
              source={cfg.google.source}
            />
            <UsageMeter
              label="Azure Neural (F0)"
              used={cfg.azure.charsUsed}
              cap={cfg.azure.charsCap}
              source={cfg.azure.source}
            />
          </div>
        </section>
      )}

      {/* Google Cloud Chirp 3: HD */}
      <section className="space-y-3 rounded-xl border border-rule bg-paper p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-medium text-ink">
              Google Cloud Chirp 3: HD
            </h3>
            <p className="text-[11.5px] text-ink-3">
              1M chars/month free on Google Cloud (hard-capped at 900k here).
            </p>
          </div>
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 font-mono text-[10px]",
              cfg?.google.available
                ? "border-hl-sage-ink/30 bg-hl-sage/25 text-hl-sage-ink"
                : "border-rule bg-paper-2 text-ink-4",
            )}
          >
            {cfg?.google.hasKey
              ? `Saved (${cfg.google.keyPreview})`
              : cfg?.google.platformAvailable
                ? "Shared key active"
                : "Not configured"}
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <Input
            type="password"
            placeholder={
              cfg?.google.hasKey
                ? "Paste new key to replace…"
                : "AIzaSy… (Google Cloud TTS API key)"
            }
            value={googleKeyDraft}
            onChange={(e) => setGoogleKeyDraft(e.target.value)}
            className="h-9 bg-paper-2 text-[12px]"
          />
          <div className="flex gap-1.5">
            <Button
              size="sm"
              disabled={saving || !googleKeyDraft.trim()}
              onClick={async () => {
                await handleSave(
                  { googleTtsApiKey: googleKeyDraft.trim() },
                  "Google Cloud TTS key saved",
                );
                setGoogleKeyDraft("");
              }}
              className="h-9"
            >
              Save key
            </Button>
            {cfg?.google.hasKey && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() =>
                  void handleSave(
                    { googleTtsApiKey: null },
                    "Removed Google TTS key",
                  )
                }
                className="h-9 px-2.5"
                title="Remove saved key"
              >
                <Trash2 size={13} />
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <label className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-4">
            Narrator Voice
          </label>
          <select
            value={cfg?.google.voice ?? GOOGLE_CHIRP_VOICES[0].id}
            disabled={saving}
            onChange={(e) =>
              void handleSave(
                { googleTtsVoice: e.target.value },
                "Updated Google voice",
              )
            }
            className="h-9 w-full rounded-md border border-rule bg-paper-2 px-2.5 text-[12px] text-ink outline-none focus:border-accent"
          >
            {GOOGLE_CHIRP_VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} — {v.note}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper-2/60 px-3 py-2 text-[11px] leading-relaxed text-ink-3">
          <span className="flex-1">
            Enable{" "}
            <strong className="font-medium text-ink">
              Cloud Text-to-Speech API
            </strong>
            , then create an API key. Free up to 1M Chirp 3: HD chars every
            month.
          </span>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            <a
              href="https://console.cloud.google.com/apis/library/texttospeech.googleapis.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded border border-rule-2 bg-paper px-2.5 py-1 font-mono text-[10px] font-medium text-ink transition-colors hover:bg-paper-2"
            >
              Enable API
              <ExternalLink size={10} />
            </a>
            <a
              href="https://console.cloud.google.com/apis/credentials"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded border border-rule-2 bg-paper px-2.5 py-1 font-mono text-[10px] font-medium text-ink transition-colors hover:bg-paper-2"
            >
              Get free API key
              <ExternalLink size={10} />
            </a>
          </div>
        </div>
      </section>

      {/* Azure AI Speech F0 */}
      <section className="space-y-3 rounded-xl border border-rule bg-paper p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-medium text-ink">
              Azure AI Speech (F0 Free)
            </h3>
            <p className="text-[11.5px] text-ink-3">
              500k chars/month free Neural voices (hard-capped at 450k here).
            </p>
          </div>
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 font-mono text-[10px]",
              cfg?.azure.available
                ? "border-hl-sage-ink/30 bg-hl-sage/25 text-hl-sage-ink"
                : "border-rule bg-paper-2 text-ink-4",
            )}
          >
            {cfg?.azure.hasKey
              ? `Saved (${cfg.azure.keyPreview})`
              : cfg?.azure.platformAvailable
                ? "Shared key active"
                : "Optional"}
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-[1fr_130px_auto]">
          <Input
            type="password"
            placeholder={
              cfg?.azure.hasKey
                ? "Paste new key to replace…"
                : "Azure Speech resource key"
            }
            value={azureKeyDraft}
            onChange={(e) => setAzureKeyDraft(e.target.value)}
            className="h-9 bg-paper-2 text-[12px]"
          />
          <Input
            type="text"
            placeholder="eastus"
            value={azureRegionValue}
            onChange={(e) => setAzureRegionDraft(e.target.value)}
            className="h-9 bg-paper-2 font-mono text-[12px]"
            title="Azure Speech region (e.g. eastus, centralindia, westeurope)"
          />
          <div className="flex gap-1.5">
            <Button
              size="sm"
              disabled={
                saving || (!azureKeyDraft.trim() && azureRegionDraft === null)
              }
              onClick={async () => {
                await handleSave(
                  {
                    ...(azureKeyDraft.trim()
                      ? { azureTtsApiKey: azureKeyDraft.trim() }
                      : {}),
                    azureTtsRegion: azureRegionValue.trim() || "eastus",
                  },
                  "Azure Speech settings saved",
                );
                setAzureKeyDraft("");
                setAzureRegionDraft(null);
              }}
              className="h-9"
            >
              Save
            </Button>
            {cfg?.azure.hasKey && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() =>
                  void handleSave(
                    { azureTtsApiKey: null },
                    "Removed Azure Speech key",
                  )
                }
                className="h-9 px-2.5"
                title="Remove saved key"
              >
                <Trash2 size={13} />
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <label className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-4">
            Narrator Voice
          </label>
          <select
            value={cfg?.azure.voice ?? AZURE_NEURAL_VOICES[0].id}
            disabled={saving}
            onChange={(e) =>
              void handleSave(
                { azureTtsVoice: e.target.value },
                "Updated Azure voice",
              )
            }
            className="h-9 w-full rounded-md border border-rule bg-paper-2 px-2.5 text-[12px] text-ink outline-none focus:border-accent"
          >
            {AZURE_NEURAL_VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} — {v.note}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper-2/60 px-3 py-2 text-[11px] leading-relaxed text-ink-3">
          <span className="flex-1">
            Choose pricing tier{" "}
            <strong className="font-medium text-ink">Free F0</strong>, then copy
            Key 1 and Location/Region from Keys &amp; Endpoint.
          </span>
          <a
            href="https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded border border-rule-2 bg-paper px-2.5 py-1 font-mono text-[10px] font-medium text-ink transition-colors hover:bg-paper-2"
          >
            Get free Azure key
            <ExternalLink size={10} />
          </a>
        </div>
      </section>
    </div>
  );
}
