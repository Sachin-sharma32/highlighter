/**
 * Exposes the running Pomodoro timer on the iPhone Lock Screen, Control Center,
 * and Windows Media Overlay via the Media Session API + a tiny generated silent
 * looping WAV track (no external audio assets, zero sound).
 *
 * Activates only while a Pomodoro is running or paused and shuts down cleanly
 * when idle so no unnecessary battery is used.
 */

import { useEffect, useRef } from "react";

function createSilentWavUrl(durationSec = 2, sampleRate = 8000): string {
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  // Remaining bytes are zeros (silence).

  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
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
  onPlayPause,
  onReset,
  onSkip,
}: {
  status: "idle" | "running" | "paused";
  phase: "work" | "rest";
  remainingMs: number;
  totalMs: number;
  completedToday: number;
  onPlayPause: () => void;
  onReset: () => void;
  onSkip: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wavUrlRef = useRef<string | null>(null);
  const handlersRef = useRef({ onPlayPause, onReset, onSkip });

  useEffect(() => {
    handlersRef.current = { onPlayPause, onReset, onSkip };
  }, [onPlayPause, onReset, onSkip]);

  // Manage silent audio element lifecycle only while timer is active (running or paused).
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

    if (!wavUrlRef.current) {
      wavUrlRef.current = createSilentWavUrl();
    }
    if (!audioRef.current) {
      const a = new Audio(wavUrlRef.current);
      a.loop = true;
      a.volume = 0.01;
      a.setAttribute("playsinline", "true");
      audioRef.current = a;
    }

    const audio = audioRef.current;
    if (status === "running") {
      void audio.play().catch(() => {
        // Safari/iOS requires a prior user gesture; starting the timer via tap satisfies it.
      });
      navigator.mediaSession.playbackState = "playing";
    } else {
      audio.pause();
      navigator.mediaSession.playbackState = "paused";
    }
  }, [status]);

  // Wire Lock Screen controls: Play/Pause, Reset (previous), Skip (next).
  useEffect(() => {
    if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
    if (status === "idle") return;

    const ms = navigator.mediaSession;
    const safeSet = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Action not supported on this browser/OS.
      }
    };

    safeSet("play", () => handlersRef.current.onPlayPause());
    safeSet("pause", () => handlersRef.current.onPlayPause());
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
  }, [status]);

  // Keep Lock Screen title, countdown, and progress bar updated in real time.
  useEffect(() => {
    if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
    if (status === "idle") return;

    const phaseLabel = phase === "rest" ? "Break" : "Focus";
    const statusSuffix = status === "paused" ? " (Paused)" : "";
    const clock = formatClock(remainingMs);

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${phaseLabel} · ${clock}${statusSuffix}`,
        artist:
          completedToday > 0
            ? `Marginalia · ${completedToday} done today`
            : "Marginalia Pomodoro",
        album: "Prev = Reset · Next = Skip",
        artwork: [
          {
            src: `${window.location.origin}/favicon.svg`,
            sizes: "512x512",
            type: "image/svg+xml",
          },
        ],
      });
    } catch {
      // Ignore metadata errors on older browsers.
    }

    try {
      const durationSec = Math.max(1, totalMs / 1000);
      const elapsedSec = Math.max(
        0,
        Math.min(durationSec, (totalMs - remainingMs) / 1000),
      );
      if (typeof navigator.mediaSession.setPositionState === "function") {
        navigator.mediaSession.setPositionState({
          duration: durationSec,
          playbackRate: status === "running" ? 1 : 0,
          position: elapsedSec,
        });
      }
    } catch {
      // Ignore transient position state errors.
    }
  }, [completedToday, phase, remainingMs, status, totalMs]);

  // Cleanup silent audio URL on unmount.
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
}
