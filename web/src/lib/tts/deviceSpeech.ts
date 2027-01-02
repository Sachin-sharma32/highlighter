/**
 * Lightweight zero-RAM speech engine backed by the device's built-in neural
 * voices (`window.speechSynthesis`).
 *
 * Why this matters on iOS Safari / PWA:
 * Apple imposes a strict WebContent Jetsam RAM ceiling (~350–500 MB) on mobile
 * Safari tabs and installed PWAs. Instantiating Kokoro-82M (ONNX Runtime Web)
 * after downloading exceeds that cap and makes Safari kill the entire tab with
 * "A problem repeatedly occurred on <url>". Using Apple's native Siri/Enhanced
 * on-device speech synthesis gives instant playback, 0 MB WASM overhead, and
 * word-by-word `onboundary` highlighting without ever crashing the app.
 */

export function isIosWebKit(
  nav:
    | Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">
    | undefined = typeof navigator !== "undefined" ? navigator : undefined,
): boolean {
  if (!nav) return false;
  const ua = nav.userAgent ?? "";
  if (/iP(hone|ad|od)/i.test(ua)) return true;
  // iPadOS 13+ reports "Macintosh" in UA with maxTouchPoints > 1.
  if (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1) {
    return true;
  }
  return false;
}

export function supportsDeviceSpeech(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

export function shouldUseDeviceSpeechFallback(): boolean {
  if (typeof window === "undefined") return false;
  // Allow dev/Playwright TTS test hooks to test the audio-element pipeline.
  if (
    import.meta.env.DEV &&
    (window as Window & { __MARGINALIA_TEST_TTS__?: unknown })
      .__MARGINALIA_TEST_TTS__
  ) {
    return false;
  }
  return isIosWebKit() && supportsDeviceSpeech();
}

const PREFERRED_VOICE_PATTERNS = [
  /samantha.*enhanced/i,
  /ava.*(premium|enhanced)/i,
  /zoe.*(premium|enhanced)/i,
  /nicky.*(premium|enhanced)/i,
  /daniel.*(premium|enhanced)/i,
  /siri/i,
  /(premium|enhanced|natural|neural)/i,
  /\bsamantha\b/i,
  /\bava\b/i,
  /\bdaniel\b/i,
  /\bkaren\b/i,
];

export function pickBestDeviceVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const english = voices.filter((v) =>
    (v.lang || "").toLowerCase().startsWith("en"),
  );
  const pool = english.length > 0 ? english : voices;

  for (const pattern of PREFERRED_VOICE_PATTERNS) {
    const localMatch = pool.find((v) => v.localService && pattern.test(v.name));
    if (localMatch) return localMatch;
    const anyMatch = pool.find((v) => pattern.test(v.name));
    if (anyMatch) return anyMatch;
  }

  return (
    pool.find((v) => v.default) ??
    pool.find((v) => v.localService) ??
    pool[0] ??
    null
  );
}

export type WordSpan = {
  index: number;
  start: number;
  end: number;
  word: string;
};

export function tokenizeWordsWithOffsets(text: string): WordSpan[] {
  const spans: WordSpan[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = regex.exec(text)) !== null) {
    spans.push({
      index: index++,
      start: match.index,
      end: match.index + match[0].length,
      word: match[0],
    });
  }
  return spans;
}

export function wordIndexForCharOffset(
  spans: readonly WordSpan[],
  charIndex: number,
): number {
  if (spans.length === 0) return -1;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]!;
    if (charIndex < span.end) return span.index;
  }
  return spans[spans.length - 1]!.index;
}

export function speakChunkWithDeviceSpeech(opts: {
  text: string;
  speed: number;
  startWordIdx?: number;
  onStart?: () => void;
  onWord?: (wordIdx: number) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}): () => void {
  if (!supportsDeviceSpeech()) {
    opts.onError?.("System voice is not supported on this browser.");
    return () => {};
  }

  const synth = window.speechSynthesis;
  const fullSpans = tokenizeWordsWithOffsets(opts.text);
  const clampedWordIdx = Math.max(
    0,
    Math.min(opts.startWordIdx ?? 0, Math.max(0, fullSpans.length - 1)),
  );
  const sliceOffset = fullSpans[clampedWordIdx]?.start ?? 0;
  const spokenText = opts.text.slice(sliceOffset).trim();

  if (!spokenText) {
    const id = window.setTimeout(() => opts.onEnd?.(), 0);
    return () => window.clearTimeout(id);
  }

  let cancelled = false;
  let finished = false;
  let sawBoundary = false;
  let fallbackTimer: number | null = null;
  let fallbackWordCursor = clampedWordIdx;

  const clearFallbackTimer = () => {
    if (fallbackTimer !== null) {
      window.clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  };

  try {
    synth.cancel();
  } catch {
    // Ignore Safari cancel quirks on idle queue.
  }

  const utterance = new SpeechSynthesisUtterance(spokenText);
  utterance.lang = "en-US";
  utterance.rate = Math.max(0.5, Math.min(2.5, opts.speed));
  utterance.pitch = 1;
  utterance.volume = 1;

  try {
    const voice = pickBestDeviceVoice(synth.getVoices());
    if (voice) utterance.voice = voice;
  } catch {
    // Default voice is fine if getVoices() throws.
  }

  utterance.onstart = () => {
    if (cancelled) return;
    opts.onStart?.();
    opts.onWord?.(clampedWordIdx);
    // Fallback steady word progression in case an OS voice doesn't emit
    // `onboundary` events. Cleared the instant a real boundary event fires.
    const msPerWord = Math.max(120, Math.round(320 / utterance.rate));
    fallbackTimer = window.setInterval(() => {
      if (cancelled || finished || sawBoundary) {
        clearFallbackTimer();
        return;
      }
      fallbackWordCursor = Math.min(
        fullSpans.length - 1,
        fallbackWordCursor + 1,
      );
      opts.onWord?.(fallbackWordCursor);
    }, msPerWord);
  };

  utterance.onboundary = (event: SpeechSynthesisEvent) => {
    if (cancelled || finished) return;
    if (typeof event.charIndex === "number") {
      sawBoundary = true;
      clearFallbackTimer();
      const absoluteChar = sliceOffset + event.charIndex;
      const idx = wordIndexForCharOffset(fullSpans, absoluteChar);
      if (idx >= 0) opts.onWord?.(idx);
    }
  };

  utterance.onend = () => {
    clearFallbackTimer();
    if (cancelled || finished) return;
    finished = true;
    opts.onEnd?.();
  };

  utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
    clearFallbackTimer();
    if (cancelled || finished) return;
    // "canceled" / "interrupted" are normal when skipping, pausing, or stopping.
    if (event.error === "canceled" || event.error === "interrupted") {
      return;
    }
    finished = true;
    opts.onError?.(event.error || "System speech playback failed.");
  };

  // Speak synchronously so iOS Safari preserves the user-tap gesture permission.
  synth.speak(utterance);

  return () => {
    cancelled = true;
    finished = true;
    clearFallbackTimer();
    try {
      synth.cancel();
    } catch {
      // Ignore cancel errors.
    }
  };
}
