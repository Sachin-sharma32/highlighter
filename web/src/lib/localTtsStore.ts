export type LocalTtsModelId =
  | "kokoro-82m"
  | "orpheus-3b-q4"
  | "orpheus-3b-q8"
  | "f5-tts";

export interface LocalTtsPrefs {
  activeModelId: LocalTtsModelId;
  overrideCloud: boolean;
  kokoroVoice: string;
  orpheusVoice: string;
  f5RefAudioPath: string;
  f5RefText: string;
}

export const DEFAULT_LOCAL_TTS_PREFS: LocalTtsPrefs = {
  activeModelId: "kokoro-82m",
  overrideCloud: false,
  kokoroVoice: "af_heart",
  orpheusVoice: "tara",
  f5RefAudioPath: "",
  f5RefText: "",
};

const STORAGE_KEY = "marginalia.localTts.v1";
export const LOCAL_TTS_PREFS_EVENT = "marginalia:local-tts-prefs-changed";

const VALID_MODEL_IDS = new Set<LocalTtsModelId>([
  "kokoro-82m",
  "orpheus-3b-q4",
  "orpheus-3b-q8",
  "f5-tts",
]);

export function readLocalTtsPrefs(): LocalTtsPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_TTS_PREFS };
    const parsed = JSON.parse(raw) as Partial<LocalTtsPrefs>;
    const activeModelId =
      parsed.activeModelId && VALID_MODEL_IDS.has(parsed.activeModelId)
        ? parsed.activeModelId
        : DEFAULT_LOCAL_TTS_PREFS.activeModelId;
    return {
      activeModelId,
      overrideCloud: Boolean(parsed.overrideCloud),
      kokoroVoice:
        typeof parsed.kokoroVoice === "string" && parsed.kokoroVoice.trim()
          ? parsed.kokoroVoice.trim()
          : DEFAULT_LOCAL_TTS_PREFS.kokoroVoice,
      orpheusVoice:
        typeof parsed.orpheusVoice === "string" && parsed.orpheusVoice.trim()
          ? parsed.orpheusVoice.trim()
          : DEFAULT_LOCAL_TTS_PREFS.orpheusVoice,
      f5RefAudioPath:
        typeof parsed.f5RefAudioPath === "string" ? parsed.f5RefAudioPath : "",
      f5RefText: typeof parsed.f5RefText === "string" ? parsed.f5RefText : "",
    };
  } catch {
    return { ...DEFAULT_LOCAL_TTS_PREFS };
  }
}

export function writeLocalTtsPrefs(
  patch: Partial<LocalTtsPrefs>,
): LocalTtsPrefs {
  const next: LocalTtsPrefs = {
    ...readLocalTtsPrefs(),
    ...patch,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private mode failures.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<LocalTtsPrefs>(LOCAL_TTS_PREFS_EVENT, {
        detail: next,
      }),
    );
  }
  return next;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.max(1, Math.round(mb))} MB`;
}

export function compatibilityBadgeClass(
  tier: "recommended" | "good" | "slower" | "insufficient",
): string {
  switch (tier) {
    case "recommended":
      return "border-emerald-600/30 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300";
    case "good":
      return "border-accent/35 bg-accent-tint text-accent-2 dark:text-accent";
    case "slower":
      return "border-amber-600/35 bg-amber-500/12 text-amber-800 dark:text-amber-300";
    case "insufficient":
      return "border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300";
  }
}

export function shortFileName(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}
