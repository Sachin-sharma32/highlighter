/**
 * Exposes the running Pomodoro timer on the iPhone Lock Screen, Control Center,
 * and Windows Media Overlay via the Media Session API + a tiny generated silent
 * looping WAV track (no external audio assets, zero sound).
 *
 * Key iOS / Chromium requirements:
 * 1. `unlockAudio()` MUST be called synchronously inside the user's Start/Resume
 *    tap handler (before any `await`), otherwise Safari/Chrome blocks autoplay
 *    and never shows the Lock Screen card.
 * 2. On iOS 16.4+, `navigator.audioSession.type = "playback"` is required so
 *    WebKit doesn't treat the PWA as transient ambient audio (hidden on lock).
 * 3. Keep the silent WAV >= 10 seconds so OS minimum-duration heuristics don't
 *    drop it, and never pass `playbackRate: 0` to `setPositionState` (throws
 *    a spec TypeError).
 * 4. Artwork must be a raster PNG (not SVG), since iOS Lock Screen & Windows
 *    SMTC ignore `image/svg+xml`.
 */

import { useCallback, useEffect, useRef } from "react";

let globalAudioUnlocker: (() => void) | null = null;

/**
 * Registers the single active MediaSession audio unlocker (owned by the
 * top-level Pomodoro controller) so nested UI buttons can unlock iOS Lock
 * Screen audio synchronously inside a tap gesture without mounting duplicate
 * <audio> elements or fighting over `navigator.mediaSession`.
 */
export function registerPomodoroAudioUnlocker(fn: (() => void) | null) {
  globalAudioUnlocker = fn;
}

export function unlockPomodoroAudio() {
  globalAudioUnlocker?.();
}

type AudioSessionLike = { type?: string };

function setPlaybackAudioSession() {
  try {
    const nav = navigator as Navigator & { audioSession?: AudioSessionLike };
    if (nav.audioSession && nav.audioSession.type !== "playback") {
      nav.audioSession.type = "playback";
    }
  } catch {
    // Ignore on browsers without navigator.audioSession.
  }
}

function createSilentWavUrl(durationSec = 10, sampleRate = 8000): string {
  const numSamples = durationSec * sampleRate;
  const dataSize = numSamples * 2; // 16-bit mono PCM
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

function createArtworkPng(phase: "work" | "rest"): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Warm paper background
    ctx.fillStyle = "#faf7f1";
    ctx.fillRect(0, 0, 512, 512);

    // Subtle outer border ring
    ctx.strokeStyle = phase === "rest" ? "#5ea67a" : "#c86538";
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(256, 256, 165, 0, Math.PI * 2);
    ctx.stroke();

    // Inner dot/hand motif representing Marginalia Pomodoro
    ctx.fillStyle = phase === "rest" ? "#3f7d58" : "#b8552a";
    ctx.font = "600 92px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(phase === "rest" ? "Rest" : "Focus", 256, 256);

    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function usePomodoroMediaSession({
  status,
  phase,
  remainingMs,
  totalMs,
  completedToday,
  onPlay,
  onPause,
  onPlayPause,
  onReset,
  onSkip,
}: {
  status: "idle" | "running" | "paused";
  phase: "work" | "rest";
  remainingMs: number;
  totalMs: number;
  completedToday: number;
  onPlay?: () => void;
  onPause?: () => void;
  onPlayPause?: () => void;
  onReset: () => void;
  onSkip: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wavUrlRef = useRef<string | null>(null);
  const artworkRef = useRef<{ work: string | null; rest: string | null }>({
    work: null,
    rest: null,
  });
  const handlersRef = useRef({
    onPlay,
    onPause,
    onPlayPause,
    onReset,
    onSkip,
  });

  useEffect(() => {
    handlersRef.current = { onPlay, onPause, onPlayPause, onReset, onSkip };
  }, [onPlay, onPause, onPlayPause, onReset, onSkip]);

  const ensureAudio = useCallback((): HTMLAudioElement | null => {
    if (typeof window === "undefined") return null;
    if (!wavUrlRef.current) {
      wavUrlRef.current = createSilentWavUrl();
    }
    if (!audioRef.current) {
      const a = new Audio(wavUrlRef.current);
      a.loop = true;
      a.preload = "auto";
      // Keep unmuted (pure zero PCM = silent) so iOS recognizes real media playback.
      a.volume = 1;
      a.setAttribute("playsinline", "true");
      audioRef.current = a;
    }
    return audioRef.current;
  }, []);

  /**
   * Call synchronously inside Start/Resume click/tap handler BEFORE awaiting
   * any network mutation so iOS Safari/PWA & Chromium allow lock-screen media.
   */
  const unlockAudio = useCallback(() => {
    setPlaybackAudioSession();
    const audio = ensureAudio();
    if (!audio) return;
    if (!artworkRef.current.work) {
      artworkRef.current.work = createArtworkPng("work");
    }
    if (!artworkRef.current.rest) {
      artworkRef.current.rest = createArtworkPng("rest");
    }
    if ("mediaSession" in navigator) {
      try {
        const phaseLabel = phase === "rest" ? "Break" : "Focus";
        const artSrc = artworkRef.current[phase];
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `${phaseLabel} · ${formatClock(remainingMs)}`,
          artist:
            completedToday > 0
              ? `Marginalia · ${completedToday} done today`
              : "Marginalia Pomodoro",
          album: "Prev = Reset · Next = Skip",
          artwork: artSrc
            ? [{ src: artSrc, sizes: "512x512", type: "image/png" }]
            : [],
        });
      } catch {
        // Ignore metadata errors.
      }
      navigator.mediaSession.playbackState = "playing";
    }
    void audio.play().catch(() => {
      // Ignore if environment forbids playback.
    });
  }, [completedToday, ensureAudio, phase, remainingMs]);

  // Sync silent audio playback state with Pomodoro status.
  useEffect(() => {
    if (typeof window === "undefined" || !("mediaSession" in navigator)) return;

    if (status === "idle") {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      navigator.mediaSession.playbackState = "none";
      navigator.mediaSession.metadata = null;
      return;
    }

    setPlaybackAudioSession();
    const audio = ensureAudio();
    if (!audio) return;
    if (status === "running") {
      void audio.play().catch(() => {});
      navigator.mediaSession.playbackState = "playing";
    } else {
      audio.pause();
      navigator.mediaSession.playbackState = "paused";
    }
  }, [ensureAudio, status]);

  // Wire Lock Screen controls: Play/Pause, Reset (previous), Skip (next).
  // Depend only on `isActive` (not `status`) so pausing on the iOS Lock Screen
  // NEVER temporarily clears `play`/`pause` handlers to null and drops the widget.
  const isActive = status !== "idle";
  useEffect(() => {
    if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
    if (!isActive) return;

    const ms = navigator.mediaSession;
    const safeSet = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action.
      }
    };

    safeSet("play", () => {
      setPlaybackAudioSession();
      const audio = ensureAudio();
      if (audio) {
        void audio.play().catch(() => {});
      }
      try {
        ms.playbackState = "playing";
      } catch {
        // Ignore playbackState errors.
      }
      if (handlersRef.current.onPlay) {
        handlersRef.current.onPlay();
      } else {
        handlersRef.current.onPlayPause?.();
      }
    });
    safeSet("pause", () => {
      audioRef.current?.pause();
      try {
        ms.playbackState = "paused";
      } catch {
        // Ignore playbackState errors.
      }
      if (handlersRef.current.onPause) {
        handlersRef.current.onPause();
      } else {
        handlersRef.current.onPlayPause?.();
      }
    });
    safeSet("previoustrack", () => handlersRef.current.onReset());
    safeSet("nexttrack", () => handlersRef.current.onSkip());
    safeSet("stop", () => handlersRef.current.onReset());

    return () => {
      safeSet("play", null);
      safeSet("pause", null);
      safeSet("previoustrack", null);
      safeSet("nexttrack", null);
      safeSet("stop", null);
    };
  }, [ensureAudio, isActive]);

  // Keep Lock Screen title, countdown, raster PNG artwork, and progress bar live.
  useEffect(() => {
    if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
    if (status === "idle") return;

    if (!artworkRef.current.work) {
      artworkRef.current.work = createArtworkPng("work");
    }
    if (!artworkRef.current.rest) {
      artworkRef.current.rest = createArtworkPng("rest");
    }

    const phaseLabel = phase === "rest" ? "Break" : "Focus";
    const statusSuffix = status === "paused" ? " (Paused)" : "";
    const clock = formatClock(remainingMs);
    const artSrc = artworkRef.current[phase];

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${phaseLabel} · ${clock}${statusSuffix}`,
        artist:
          completedToday > 0
            ? `Marginalia · ${completedToday} done today`
            : "Marginalia Pomodoro",
        album: "Prev = Reset · Next = Skip",
        artwork: artSrc
          ? [{ src: artSrc, sizes: "512x512", type: "image/png" }]
          : [],
      });
    } catch {
      // Ignore metadata errors.
    }

    try {
      const durationSec = Math.max(1, totalMs / 1000);
      const elapsedSec = Math.max(
        0,
        Math.min(durationSec, (totalMs - remainingMs) / 1000),
      );
      if (typeof navigator.mediaSession.setPositionState === "function") {
        // Spec forbids playbackRate === 0 (throws TypeError); playbackState = "paused"
        // freezes the OS progress bar instead.
        navigator.mediaSession.setPositionState({
          duration: durationSec,
          playbackRate: 1,
          position: elapsedSec,
        });
      }
    } catch {
      // Ignore transient position state errors.
    }
  }, [completedToday, phase, remainingMs, status, totalMs]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current = null;
      }
      if (wavUrlRef.current) {
        URL.revokeObjectURL(wavUrlRef.current);
        wavUrlRef.current = null;
      }
    };
  }, []);

  return { unlockAudio };
}
