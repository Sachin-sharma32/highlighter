export const QWEN_TTS_BASE_URL = "http://127.0.0.1:8008";

export type TtsEngine = "kokoro" | "qwen";
export type QwenEmotionMode = "auto" | "calm";

export type QwenSpeaker = {
  id: string;
  label: string;
  note: string;
};

export const QWEN_SPEAKERS: ReadonlyArray<QwenSpeaker> = [
  { id: "Ryan", label: "Ryan", note: "Dynamic, expressive male" },
  { id: "Aiden", label: "Aiden", note: "Warm, clear male" },
  { id: "Serena", label: "Serena", note: "Warm, gentle female" },
  { id: "Vivian", label: "Vivian", note: "Crisp, bright female" },
  { id: "Dylan", label: "Dylan", note: "Clear, youthful male" },
  { id: "Eric", label: "Eric", note: "Lively, articulate male" },
  { id: "Uncle_Fu", label: "Uncle Fu", note: "Deep, mellow mature male" },
  { id: "Ono_Anna", label: "Ono Anna", note: "Playful, light female" },
  { id: "Sohee", label: "Sohee", note: "Warm, emotional female" },
];

export type QwenHealth = {
  ok: boolean;
  engine: string;
  model: string;
  loaded: boolean;
  idle_seconds: number | null;
  idle_unload_seconds: number;
  default_speaker: string;
  speakers: QwenSpeaker[];
  gpu: {
    device: string;
    name: string;
    free_mb: number | null;
    total_mb: number | null;
  };
};

export async function checkQwenHealth(
  baseUrl = QWEN_TTS_BASE_URL,
  timeoutMs = 1500,
): Promise<QwenHealth | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as QwenHealth;
    return data.ok ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function unloadQwenModel(
  baseUrl = QWEN_TTS_BASE_URL,
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/unload`, { method: "POST" });
    return res.ok;
  } catch {
    return false;
  }
}

export async function synthesizeQwenChunk({
  text,
  speaker = "Ryan",
  emotionMode = "auto",
  instruct,
  baseUrl = QWEN_TTS_BASE_URL,
}: {
  text: string;
  speaker?: string;
  emotionMode?: QwenEmotionMode;
  instruct?: string;
  baseUrl?: string;
}): Promise<{
  blob: Blob;
  emotion: string;
  genSeconds: number;
  audioSeconds: number;
}> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        speaker,
        language: "English",
        emotion_mode: emotionMode,
        instruct,
      }),
    });
  } catch {
    throw new Error(
      "Local Qwen3-TTS server is offline. Run tts-server/start-qwen-tts.bat or switch back to Kokoro.",
    );
  }

  if (!res.ok) {
    let detail = `Qwen3-TTS error (${res.status})`;
    try {
      const errBody = (await res.json()) as { detail?: string };
      if (errBody.detail) detail = errBody.detail;
    } catch {
      // Ignore parse failures.
    }
    throw new Error(detail);
  }

  const blob = await res.blob();
  return {
    blob,
    emotion: res.headers.get("X-Detected-Emotion") || "calm",
    genSeconds: Number(res.headers.get("X-Gen-Seconds") || "0"),
    audioSeconds: Number(res.headers.get("X-Audio-Seconds") || "0"),
  };
}
