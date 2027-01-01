import { v } from "convex/values";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

// Hard monthly caps with generous safety buffers so free-tier accounts never bill:
//   Google Cloud Chirp 3: HD free tier = 1,000,000 chars/month -> cap at 900,000
//   Azure AI Speech F0 free tier      =   500,000 chars/month -> cap at 450,000
export const GOOGLE_TTS_MONTHLY_CAP = 900_000;
export const AZURE_TTS_MONTHLY_CAP = 450_000;

export const DEFAULT_GOOGLE_VOICE = "en-US-Chirp3-HD-Charon";
export const DEFAULT_AZURE_VOICE = "en-US-AndrewMultilingualNeural";
export const DEFAULT_AZURE_REGION = "eastus";

export type TtsEngine = "auto" | "google" | "azure" | "kokoro";
export type CloudTtsProvider = "google" | "azure";
export type TtsKeySource = "byok" | "platform";

export const GOOGLE_CHIRP_VOICES = [
  {
    id: "en-US-Chirp3-HD-Charon",
    label: "Charon (US)",
    note: "Warm, deep male narrator",
  },
  {
    id: "en-US-Chirp3-HD-Aoede",
    label: "Aoede (US)",
    note: "Warm, expressive female narrator",
  },
  {
    id: "en-US-Chirp3-HD-Fenrir",
    label: "Fenrir (US)",
    note: "Rich, authoritative male",
  },
  {
    id: "en-US-Chirp3-HD-Leda",
    label: "Leda (US)",
    note: "Gentle, storytelling female",
  },
  {
    id: "en-US-Chirp3-HD-Orus",
    label: "Orus (US)",
    note: "Steady, clear male",
  },
  {
    id: "en-US-Chirp3-HD-Kore",
    label: "Kore (US)",
    note: "Calm, crisp female",
  },
  {
    id: "en-US-Chirp3-HD-Puck",
    label: "Puck (US)",
    note: "Lively, upbeat male",
  },
  {
    id: "en-US-Chirp3-HD-Zephyr",
    label: "Zephyr (US)",
    note: "Bright, conversational female",
  },
  {
    id: "en-GB-Chirp3-HD-Charon",
    label: "Charon (UK)",
    note: "British deep male narrator",
  },
  {
    id: "en-GB-Chirp3-HD-Aoede",
    label: "Aoede (UK)",
    note: "British expressive female",
  },
] as const;

export const AZURE_NEURAL_VOICES = [
  {
    id: "en-US-AndrewMultilingualNeural",
    label: "Andrew (US)",
    note: "Warm, expressive audiobook male",
  },
  {
    id: "en-US-AvaMultilingualNeural",
    label: "Ava (US)",
    note: "Natural, warm female",
  },
  {
    id: "en-US-BrianMultilingualNeural",
    label: "Brian (US)",
    note: "Clear, articulate male",
  },
  {
    id: "en-US-EmmaMultilingualNeural",
    label: "Emma (US)",
    note: "Friendly, expressive female",
  },
  {
    id: "en-US-AriaNeural",
    label: "Aria (US)",
    note: "Expressive narration female",
  },
  {
    id: "en-GB-RyanNeural",
    label: "Ryan (UK)",
    note: "British natural male",
  },
  {
    id: "en-GB-SoniaNeural",
    label: "Sonia (UK)",
    note: "British warm female",
  },
] as const;

const ALLOWED_GOOGLE_VOICES = new Set<string>(
  GOOGLE_CHIRP_VOICES.map((v) => v.id),
);
const ALLOWED_AZURE_VOICES = new Set<string>(
  AZURE_NEURAL_VOICES.map((v) => v.id),
);

function sanitizeGoogleVoice(raw?: string): string {
  const cleaned = raw?.trim() || "";
  return ALLOWED_GOOGLE_VOICES.has(cleaned) ? cleaned : DEFAULT_GOOGLE_VOICE;
}

function sanitizeAzureVoice(raw?: string): string {
  const cleaned = raw?.trim() || "";
  return ALLOWED_AZURE_VOICES.has(cleaned) ? cleaned : DEFAULT_AZURE_VOICE;
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM (UTC)
}

function maskKey(key: string): string {
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function extractLangCode(voiceName: string): string {
  const parts = voiceName.split("-");
  if (parts.length >= 2) return `${parts[0]}-${parts[1]}`;
  return "en-US";
}

function sanitizeRegion(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "");
  return cleaned || DEFAULT_AZURE_REGION;
}

export const getConfig = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const monthKey = currentMonthKey();
    const [
      settings,
      userGoogleUsage,
      userAzureUsage,
      platGoogleRows,
      platAzureRows,
    ] = await Promise.all([
      ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_user_provider_month_source", (q) =>
          q
            .eq("userId", userId)
            .eq("provider", "google")
            .eq("monthKey", monthKey)
            .eq("source", "byok"),
        )
        .first(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_user_provider_month_source", (q) =>
          q
            .eq("userId", userId)
            .eq("provider", "azure")
            .eq("monthKey", monthKey)
            .eq("source", "byok"),
        )
        .first(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_provider_month_source", (q) =>
          q
            .eq("provider", "google")
            .eq("monthKey", monthKey)
            .eq("source", "platform"),
        )
        .collect(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_provider_month_source", (q) =>
          q
            .eq("provider", "azure")
            .eq("monthKey", monthKey)
            .eq("source", "platform"),
        )
        .collect(),
    ]);

    const userGoogleKey = settings?.googleTtsApiKey?.trim() || "";
    const userAzureKey = settings?.azureTtsApiKey?.trim() || "";
    const userAzureRegion = sanitizeRegion(
      settings?.azureTtsRegion || DEFAULT_AZURE_REGION,
    );

    const hasPlatformGoogle = Boolean(process.env.GOOGLE_TTS_API_KEY?.trim());
    const hasPlatformAzure = Boolean(
      process.env.AZURE_TTS_KEY?.trim() && process.env.AZURE_TTS_REGION?.trim(),
    );

    const platGoogleUsed = platGoogleRows.reduce(
      (sum, r) => sum + r.charsUsed,
      0,
    );
    const platAzureUsed = platAzureRows.reduce(
      (sum, r) => sum + r.charsUsed,
      0,
    );

    const googleSource: TtsKeySource | null = userGoogleKey
      ? "byok"
      : hasPlatformGoogle
        ? "platform"
        : null;
    const azureSource: TtsKeySource | null = userAzureKey
      ? "byok"
      : hasPlatformAzure
        ? "platform"
        : null;

    return {
      engine: (settings?.ttsEngine ?? "auto") as TtsEngine,
      monthKey,
      google: {
        hasKey: Boolean(userGoogleKey),
        keyPreview: userGoogleKey ? maskKey(userGoogleKey) : null,
        platformAvailable: hasPlatformGoogle,
        available: googleSource !== null,
        source: googleSource,
        voice: settings?.googleTtsVoice || DEFAULT_GOOGLE_VOICE,
        charsUsed:
          googleSource === "byok"
            ? (userGoogleUsage?.charsUsed ?? 0)
            : platGoogleUsed,
        charsCap: GOOGLE_TTS_MONTHLY_CAP,
      },
      azure: {
        hasKey: Boolean(userAzureKey),
        keyPreview: userAzureKey ? maskKey(userAzureKey) : null,
        region: userAzureRegion,
        platformAvailable: hasPlatformAzure,
        available: azureSource !== null,
        source: azureSource,
        voice: settings?.azureTtsVoice || DEFAULT_AZURE_VOICE,
        charsUsed:
          azureSource === "byok"
            ? (userAzureUsage?.charsUsed ?? 0)
            : platAzureUsed,
        charsCap: AZURE_TTS_MONTHLY_CAP,
      },
    };
  },
});

export const saveConfig = mutation({
  args: {
    engine: v.optional(
      v.union(
        v.literal("auto"),
        v.literal("google"),
        v.literal("azure"),
        v.literal("kokoro"),
      ),
    ),
    googleTtsApiKey: v.optional(v.union(v.string(), v.null())),
    googleTtsVoice: v.optional(v.string()),
    azureTtsApiKey: v.optional(v.union(v.string(), v.null())),
    azureTtsRegion: v.optional(v.string()),
    azureTtsVoice: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw appError("UNAUTHENTICATED", "Please sign in first.");

    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const patch: Record<string, unknown> = {};
    if (args.engine !== undefined) patch.ttsEngine = args.engine;
    if (args.googleTtsApiKey !== undefined) {
      patch.googleTtsApiKey =
        args.googleTtsApiKey === null
          ? undefined
          : args.googleTtsApiKey.trim() || undefined;
    }
    if (args.googleTtsVoice !== undefined) {
      patch.googleTtsVoice = sanitizeGoogleVoice(args.googleTtsVoice);
    }
    if (args.azureTtsApiKey !== undefined) {
      patch.azureTtsApiKey =
        args.azureTtsApiKey === null
          ? undefined
          : args.azureTtsApiKey.trim() || undefined;
    }
    if (args.azureTtsRegion !== undefined) {
      patch.azureTtsRegion = sanitizeRegion(args.azureTtsRegion);
    }
    if (args.azureTtsVoice !== undefined) {
      patch.azureTtsVoice = sanitizeAzureVoice(args.azureTtsVoice);
    }

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        ...patch,
      });
    }
    return { ok: true };
  },
});

export const getInternalConfigAndUsage = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const monthKey = currentMonthKey();
    const [
      settings,
      userGoogleUsage,
      userAzureUsage,
      platGoogleRows,
      platAzureRows,
    ] = await Promise.all([
      ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_user_provider_month_source", (q) =>
          q
            .eq("userId", userId)
            .eq("provider", "google")
            .eq("monthKey", monthKey)
            .eq("source", "byok"),
        )
        .first(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_user_provider_month_source", (q) =>
          q
            .eq("userId", userId)
            .eq("provider", "azure")
            .eq("monthKey", monthKey)
            .eq("source", "byok"),
        )
        .first(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_provider_month_source", (q) =>
          q
            .eq("provider", "google")
            .eq("monthKey", monthKey)
            .eq("source", "platform"),
        )
        .collect(),
      ctx.db
        .query("ttsUsage")
        .withIndex("by_provider_month_source", (q) =>
          q
            .eq("provider", "azure")
            .eq("monthKey", monthKey)
            .eq("source", "platform"),
        )
        .collect(),
    ]);

    const userGoogleKey = settings?.googleTtsApiKey?.trim() || "";
    const envGoogleKey = process.env.GOOGLE_TTS_API_KEY?.trim() || "";
    const userAzureKey = settings?.azureTtsApiKey?.trim() || "";
    const envAzureKey = process.env.AZURE_TTS_KEY?.trim() || "";
    const envAzureRegion = process.env.AZURE_TTS_REGION?.trim() || "";

    const platGoogleUsed = platGoogleRows.reduce(
      (sum, r) => sum + r.charsUsed,
      0,
    );
    const platAzureUsed = platAzureRows.reduce(
      (sum, r) => sum + r.charsUsed,
      0,
    );

    const googleSource: TtsKeySource | null = userGoogleKey
      ? "byok"
      : envGoogleKey
        ? "platform"
        : null;
    const azureSource: TtsKeySource | null = userAzureKey
      ? "byok"
      : envAzureKey && envAzureRegion
        ? "platform"
        : null;

    return {
      engine: (settings?.ttsEngine ?? "auto") as TtsEngine,
      monthKey,
      google: {
        key: userGoogleKey || envGoogleKey || null,
        source: googleSource,
        voice: sanitizeGoogleVoice(settings?.googleTtsVoice),
        charsUsed:
          googleSource === "byok"
            ? (userGoogleUsage?.charsUsed ?? 0)
            : platGoogleUsed,
        charsCap: GOOGLE_TTS_MONTHLY_CAP,
      },
      azure: {
        key: userAzureKey || envAzureKey || null,
        region: sanitizeRegion(
          userAzureKey
            ? settings?.azureTtsRegion || DEFAULT_AZURE_REGION
            : envAzureRegion || DEFAULT_AZURE_REGION,
        ),
        source: azureSource,
        voice: sanitizeAzureVoice(settings?.azureTtsVoice),
        charsUsed:
          azureSource === "byok"
            ? (userAzureUsage?.charsUsed ?? 0)
            : platAzureUsed,
        charsCap: AZURE_TTS_MONTHLY_CAP,
      },
    };
  },
});

export const recordUsage = internalMutation({
  args: {
    userId: v.id("users"),
    provider: v.union(v.literal("google"), v.literal("azure")),
    monthKey: v.string(),
    source: v.union(v.literal("byok"), v.literal("platform")),
    chars: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("ttsUsage")
      .withIndex("by_user_provider_month_source", (q) =>
        q
          .eq("userId", args.userId)
          .eq("provider", args.provider)
          .eq("monthKey", args.monthKey)
          .eq("source", args.source),
      )
      .first();

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        charsUsed: existing.charsUsed + args.chars,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("ttsUsage", {
        userId: args.userId,
        provider: args.provider,
        monthKey: args.monthKey,
        source: args.source,
        charsUsed: args.chars,
        updatedAt: now,
      });
    }
  },
});

async function callGoogleChirp({
  text,
  apiKey,
  voice,
}: {
  text: string;
  apiKey: string;
  voice: string;
}): Promise<{ ok: true; audioBase64: string } | { ok: false; error: string }> {
  const languageCode = extractLangCode(voice);
  const url = `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode, name: voice },
      audioConfig: { audioEncoding: "MP3", speakingRate: 1.0 },
    }),
  });

  if (!res.ok) {
    let msg = `Google TTS error (${res.status})`;
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      if (data.error?.message) msg = data.error.message;
    } catch {
      // Ignore parse failures.
    }
    return { ok: false, error: msg };
  }

  const data = (await res.json()) as { audioContent?: string };
  if (!data.audioContent) {
    return { ok: false, error: "Google TTS returned empty audio." };
  }
  return { ok: true, audioBase64: data.audioContent };
}

async function callAzureNeural({
  text,
  apiKey,
  region,
  voice,
}: {
  text: string;
  apiKey: string;
  region: string;
  voice: string;
}): Promise<{ ok: true; audioBase64: string } | { ok: false; error: string }> {
  const safeVoice = sanitizeAzureVoice(voice);
  const langCode = extractLangCode(safeVoice);
  const ssml = `<speak version="1.0" xml:lang="${escapeXml(langCode)}"><voice name="${escapeXml(safeVoice)}">${escapeXml(text)}</voice></speak>`;
  const url = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Ocp-Apim-Subscription-Key": apiKey,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        "User-Agent": "Marginalia",
      },
      body: ssml,
    });
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Azure TTS request timed out."
          : "Azure TTS request failed.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return {
      ok: false,
      error: detail
        ? `Azure TTS error (${res.status}): ${detail.slice(0, 120)}`
        : `Azure TTS error (${res.status})`,
    };
  }

  const buffer = await res.arrayBuffer();
  if (buffer.byteLength === 0) {
    return { ok: false, error: "Azure TTS returned empty audio." };
  }
  return { ok: true, audioBase64: arrayBufferToBase64(buffer) };
}

export type SynthesizeResult =
  | {
      fallback: null;
      provider: CloudTtsProvider;
      voice: string;
      source: TtsKeySource;
      audioBase64: string;
      mimeType: "audio/mpeg";
      charsUsed: number;
      charsCap: number;
    }
  | {
      fallback: "kokoro";
      reason: string;
    };

async function callAzureNeuralRaw({
  text,
  apiKey,
  region,
  voice,
}: {
  text: string;
  apiKey: string;
  region: string;
  voice: string;
}): Promise<{ ok: true; audioBase64: string } | { ok: false; error: string }> {
  const langCode = extractLangCode(voice);
  const ssml = `<speak version="1.0" xml:lang="${escapeXml(langCode)}"><voice name="${escapeXml(voice)}">${escapeXml(text)}</voice></speak>`;
  const url = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Ocp-Apim-Subscription-Key": apiKey,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        "User-Agent": "Marginalia",
      },
      body: ssml,
    });
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Azure TTS request timed out."
          : "Azure TTS request failed.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return {
      ok: false,
      error: detail
        ? `Azure TTS error (${res.status}): ${detail.slice(0, 120)}`
        : `Azure TTS error (${res.status})`,
    };
  }

  const buffer = await res.arrayBuffer();
  if (buffer.byteLength === 0) {
    return { ok: false, error: "Azure TTS returned empty audio." };
  }
  return { ok: true, audioBase64: arrayBufferToBase64(buffer) };
}

const FLASHCARD_LANG_VOICES: Record<
  string,
  { google: string; azure: string; kokoroVoice?: string }
> = {
  "de-DE": {
    google: "de-DE-Chirp3-HD-Aoede",
    azure: "de-DE-KatjaNeural",
  },
  "en-US": {
    google: "en-US-Chirp3-HD-Aoede",
    azure: "en-US-AndrewMultilingualNeural",
    kokoroVoice: "af_heart",
  },
  "en-GB": {
    google: "en-GB-Chirp3-HD-Aoede",
    azure: "en-GB-SoniaNeural",
    kokoroVoice: "bf_emma",
  },
  "fr-FR": {
    google: "fr-FR-Chirp3-HD-Aoede",
    azure: "fr-FR-DeniseNeural",
    kokoroVoice: "ff_siwis",
  },
  "es-ES": {
    google: "es-ES-Chirp3-HD-Aoede",
    azure: "es-ES-ElviraNeural",
    kokoroVoice: "ef_dora",
  },
  "it-IT": {
    google: "it-IT-Chirp3-HD-Aoede",
    azure: "it-IT-ElsaNeural",
    kokoroVoice: "if_sara",
  },
  "pt-BR": {
    google: "pt-BR-Chirp3-HD-Aoede",
    azure: "pt-BR-FranciscaNeural",
    kokoroVoice: "pf_dora",
  },
  "ja-JP": {
    google: "ja-JP-Chirp3-HD-Aoede",
    azure: "ja-JP-NanamiNeural",
    kokoroVoice: "jf_alpha",
  },
  "hi-IN": {
    google: "hi-IN-Chirp3-HD-Aoede",
    azure: "hi-IN-SwaraNeural",
    kokoroVoice: "hf_alpha",
  },
  "zh-CN": {
    google: "cmn-CN-Chirp3-HD-Aoede",
    azure: "zh-CN-XiaoxiaoNeural",
    kokoroVoice: "zf_xiaobei",
  },
};

export type FlashcardAudioResult =
  | {
      fallback: null;
      provider: CloudTtsProvider;
      voice: string;
      audioBase64: string;
      mimeType: "audio/mpeg";
    }
  | {
      fallback: "kokoro";
      kokoroVoice: string;
      reason: string;
    }
  | {
      fallback: "cloud_required";
      reason: string;
    };

/**
 * Generate pronunciation audio for a flashcard field in a target language.
 * Uses native Google Cloud Chirp 3: HD or Azure Neural voices (ideal for German `de-DE`,
 * which official Kokoro-82M v1.0 does not natively support). Falls back to on-device
 * Kokoro-82M only for languages Kokoro officially supports.
 */
export const synthesizeFlashcardAudio = action({
  args: {
    text: v.string(),
    lang: v.string(),
  },
  handler: async (ctx, { text, lang }): Promise<FlashcardAudioResult> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw appError("UNAUTHENTICATED", "Please sign in first.");

    const cleanText = text.trim();
    if (!cleanText) {
      throw appError("INVALID_INPUT", "Field text is empty.");
    }
    if (cleanText.length > 600) {
      throw appError(
        "INVALID_INPUT",
        "Flashcard audio text exceeds 600 character limit.",
      );
    }

    const mapping =
      FLASHCARD_LANG_VOICES[lang] ?? FLASHCARD_LANG_VOICES["en-US"];
    const cfg = await ctx.runQuery(internal.tts.getInternalConfigAndUsage, {
      userId,
    });
    const charCount = cleanText.length;

    let lastReason =
      lang === "de-DE"
        ? "Kokoro-82M does not natively support German. Add a free-tier Google Cloud or Azure Speech key in Settings → Voice for native German pronunciation."
        : "No cloud voice key configured.";

    // Try Google Cloud Chirp 3: HD first.
    if (cfg.google.key && cfg.google.source) {
      if (cfg.google.charsUsed + charCount <= cfg.google.charsCap) {
        const res = await callGoogleChirp({
          text: cleanText,
          apiKey: cfg.google.key,
          voice: mapping.google,
        });
        if (res.ok) {
          await ctx.runMutation(internal.tts.recordUsage, {
            userId,
            provider: "google",
            monthKey: cfg.monthKey,
            source: cfg.google.source,
            chars: charCount,
          });
          return {
            fallback: null,
            provider: "google",
            voice: mapping.google,
            audioBase64: res.audioBase64,
            mimeType: "audio/mpeg",
          };
        }
        lastReason = res.error;
      }
    }

    // Try Azure AI Speech Neural second.
    if (cfg.azure.key && cfg.azure.source) {
      if (cfg.azure.charsUsed + charCount <= cfg.azure.charsCap) {
        const res = await callAzureNeuralRaw({
          text: cleanText,
          apiKey: cfg.azure.key,
          region: cfg.azure.region,
          voice: mapping.azure,
        });
        if (res.ok) {
          await ctx.runMutation(internal.tts.recordUsage, {
            userId,
            provider: "azure",
            monthKey: cfg.monthKey,
            source: cfg.azure.source,
            chars: charCount,
          });
          return {
            fallback: null,
            provider: "azure",
            voice: mapping.azure,
            audioBase64: res.audioBase64,
            mimeType: "audio/mpeg",
          };
        }
        lastReason = res.error;
      }
    }

    if (mapping.kokoroVoice) {
      return {
        fallback: "kokoro",
        kokoroVoice: mapping.kokoroVoice,
        reason: lastReason,
      };
    }

    return {
      fallback: "cloud_required",
      reason: lastReason,
    };
  },
});

export const synthesize = action({
  args: {
    text: v.string(),
    preferredEngine: v.optional(
      v.union(
        v.literal("auto"),
        v.literal("google"),
        v.literal("azure"),
        v.literal("kokoro"),
      ),
    ),
  },
  handler: async (ctx, args): Promise<SynthesizeResult> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw appError("UNAUTHENTICATED", "Please sign in first.");

    const text = args.text.trim();
    if (!text) {
      return { fallback: "kokoro", reason: "Empty text." };
    }
    if (text.length > 2500) {
      throw appError("INVALID_INPUT", "Chunk exceeds 2,500 character limit.");
    }

    const cfg = await ctx.runQuery(internal.tts.getInternalConfigAndUsage, {
      userId,
    });
    const engine: TtsEngine = args.preferredEngine ?? cfg.engine;

    if (engine === "kokoro") {
      return { fallback: "kokoro", reason: "Kokoro selected." };
    }

    const charCount = text.length;
    const order: CloudTtsProvider[] =
      engine === "google"
        ? ["google"]
        : engine === "azure"
          ? ["azure"]
          : ["google", "azure"];

    let lastReason = "No cloud voice key configured — using Kokoro.";

    for (const provider of order) {
      if (provider === "google") {
        if (!cfg.google.key || !cfg.google.source) continue;
        if (cfg.google.charsUsed + charCount > cfg.google.charsCap) {
          lastReason =
            "Google Chirp 3: HD monthly free cap (900k chars) reached — falling back.";
          continue;
        }
        const res = await callGoogleChirp({
          text,
          apiKey: cfg.google.key,
          voice: cfg.google.voice,
        });
        if (!res.ok) {
          lastReason = res.error;
          continue;
        }
        await ctx.runMutation(internal.tts.recordUsage, {
          userId,
          provider: "google",
          monthKey: cfg.monthKey,
          source: cfg.google.source,
          chars: charCount,
        });
        return {
          fallback: null,
          provider: "google",
          voice: cfg.google.voice,
          source: cfg.google.source,
          audioBase64: res.audioBase64,
          mimeType: "audio/mpeg",
          charsUsed: cfg.google.charsUsed + charCount,
          charsCap: cfg.google.charsCap,
        };
      }

      if (provider === "azure") {
        if (!cfg.azure.key || !cfg.azure.source) continue;
        if (cfg.azure.charsUsed + charCount > cfg.azure.charsCap) {
          lastReason =
            "Azure F0 monthly free cap (450k chars) reached — falling back.";
          continue;
        }
        const res = await callAzureNeural({
          text,
          apiKey: cfg.azure.key,
          region: cfg.azure.region,
          voice: cfg.azure.voice,
        });
        if (!res.ok) {
          lastReason = res.error;
          continue;
        }
        await ctx.runMutation(internal.tts.recordUsage, {
          userId,
          provider: "azure",
          monthKey: cfg.monthKey,
          source: cfg.azure.source,
          chars: charCount,
        });
        return {
          fallback: null,
          provider: "azure",
          voice: cfg.azure.voice,
          source: cfg.azure.source,
          audioBase64: res.audioBase64,
          mimeType: "audio/mpeg",
          charsUsed: cfg.azure.charsUsed + charCount,
          charsCap: cfg.azure.charsCap,
        };
      }
    }

    return { fallback: "kokoro", reason: lastReason };
  },
});
