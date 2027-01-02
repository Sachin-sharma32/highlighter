export type TtsEngine = "auto" | "google" | "azure" | "kokoro";
export type ActiveTtsProvider =
  | "google"
  | "azure"
  | "kokoro"
  | "orpheus"
  | "f5-tts"
  | "device";

export type CloudVoiceOption = {
  id: string;
  label: string;
  note: string;
};

export const GOOGLE_CHIRP_VOICES: ReadonlyArray<CloudVoiceOption> = [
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
];

export const AZURE_NEURAL_VOICES: ReadonlyArray<CloudVoiceOption> = [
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
];

export function base64ToBlob(base64: string, mimeType = "audio/mpeg"): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function formatChars(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

export function providerBadgeLabel(provider: ActiveTtsProvider | null): string {
  if (provider === "google") return "Chirp 3";
  if (provider === "azure") return "Azure";
  if (provider === "orpheus") return "Orpheus";
  if (provider === "f5-tts") return "F5-TTS";
  if (provider === "device") return "Device Voice";
  return "Kokoro";
}
