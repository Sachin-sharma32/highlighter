/**
 * Always-on-top floating Pomodoro mini pill using the Chromium Document
 * Picture-in-Picture API (Chrome & Edge desktop + installed Windows PWA).
 * Zero desktop install required; floats above all windows until closed.
 */

import { useCallback, useEffect, useRef, useState } from "react";

type DocumentPictureInPictureApi = {
  requestWindow: (opts?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }) => Promise<Window>;
  window?: Window | null;
};

function getPipApi(): DocumentPictureInPictureApi | null {
  if (typeof window === "undefined") return null;
  const api = (
    window as Window & {
      documentPictureInPicture?: DocumentPictureInPictureApi;
    }
  ).documentPictureInPicture;
  return api && typeof api.requestWindow === "function" ? api : null;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function usePomodoroPip({
  phase,
  status,
  remainingMs,
  totalMs,
  onPlayPause,
  onReset,
  onSkip,
}: {
  phase: "work" | "rest";
  status: "idle" | "running" | "paused";
  remainingMs: number;
  totalMs: number;
  onPlayPause: () => void;
  onReset: () => void;
  onSkip: () => void;
}) {
  const supported = getPipApi() !== null;
  const [isOpen, setIsOpen] = useState(false);
  const pipWinRef = useRef<Window | null>(null);
  const handlersRef = useRef({ onPlayPause, onReset, onSkip });

  useEffect(() => {
    handlersRef.current = { onPlayPause, onReset, onSkip };
  }, [onPlayPause, onReset, onSkip]);

  const closePip = useCallback(() => {
    const win = pipWinRef.current;
    pipWinRef.current = null;
    setIsOpen(false);
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // Ignore close errors.
      }
    }
  }, []);

  const openPip = useCallback(async () => {
    const api = getPipApi();
    if (!api) return;

    if (pipWinRef.current && !pipWinRef.current.closed) {
      pipWinRef.current.focus();
      return;
    }

    const win = await api.requestWindow({
      width: 248,
      height: 74,
    });
    pipWinRef.current = win;
    setIsOpen(true);

    const doc = win.document;
    doc.title = "Marginalia Timer";
    doc.head.innerHTML = `<style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body {
        width: 100%; height: 100%; overflow: hidden;
        background: #faf7f1; color: #26221c;
        font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        display: flex; align-items: center; justify-content: center;
        user-select: none;
      }
      .pill {
        width: 100%; height: 100%;
        padding: 10px 14px;
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        border-top: 3px solid #c86538;
      }
      .pill.rest { border-top-color: #3f7d58; }
      .left { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .ring { width: 36px; height: 36px; transform: rotate(-90deg); flex-shrink: 0; }
      .meta { display: flex; flex-direction: column; min-width: 0; }
      .label {
        font-size: 9px; font-weight: 600; letter-spacing: 0.12em;
        text-transform: uppercase; color: #7a7266; line-height: 1.1;
      }
      .clock {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 22px; font-weight: 600; line-height: 1.15;
        font-variant-numeric: tabular-nums; color: #1f1b16;
      }
      .btns { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
      button {
        border: 1px solid #dfd8cc; background: #f2ece1; color: #2f2a23;
        width: 28px; height: 28px; border-radius: 999px;
        display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; transition: background 120ms, border-color 120ms;
      }
      button:hover { background: #e8dfd0; border-color: #c8beae; }
      button.primary { background: #26221c; border-color: #26221c; color: #faf7f1; }
      button.primary:hover { background: #3b352d; }
      .pill.rest button.primary { background: #2f6b47; border-color: #2f6b47; }
      svg.icon { width: 12px; height: 12px; fill: currentColor; }
      svg.stroke { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    </style>`;

    doc.body.innerHTML = `<div class="pill" id="p-root">
      <div class="left">
        <svg class="ring" viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="15" fill="none" stroke="#e4ddd0" stroke-width="3"></circle>
          <circle id="p-arc" cx="18" cy="18" r="15" fill="none" stroke="#c86538" stroke-width="3" stroke-linecap="round"></circle>
        </svg>
        <div class="meta">
          <span class="label" id="p-label">Focus</span>
          <span class="clock" id="p-clock">25:00</span>
        </div>
      </div>
      <div class="btns">
        <button id="p-play" class="primary" title="Play / Pause"></button>
        <button id="p-skip" title="Skip phase">
          <svg class="stroke" viewBox="0 0 24 24"><polygon points="5 4 15 12 5 20 5 4"></polygon><line x1="19" y1="5" x2="19" y2="19"></line></svg>
        </button>
        <button id="p-reset" title="Reset">
          <svg class="stroke" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path><path d="M3 3v5h5"></path></svg>
        </button>
      </div>
    </div>`;

    doc
      .getElementById("p-play")
      ?.addEventListener("click", () => handlersRef.current.onPlayPause());
    doc
      .getElementById("p-skip")
      ?.addEventListener("click", () => handlersRef.current.onSkip());
    doc
      .getElementById("p-reset")
      ?.addEventListener("click", () => handlersRef.current.onReset());

    win.addEventListener("pagehide", () => {
      pipWinRef.current = null;
      setIsOpen(false);
    });
  }, []);

  // Keep the floating PiP window synchronized on every tick/phase change.
  useEffect(() => {
    const win = pipWinRef.current;
    if (!win || win.closed) return;
    const doc = win.document;

    const root = doc.getElementById("p-root");
    const label = doc.getElementById("p-label");
    const clock = doc.getElementById("p-clock");
    const arc = doc.getElementById("p-arc");
    const playBtn = doc.getElementById("p-play");

    const isRest = phase === "rest";
    root?.classList.toggle("rest", isRest);
    if (label) {
      label.textContent =
        status === "paused"
          ? `${isRest ? "Rest" : "Focus"} · Paused`
          : isRest
            ? "Rest"
            : "Focus";
    }
    if (clock) {
      clock.textContent = formatClock(remainingMs);
      doc.title = `${formatClock(remainingMs)} · ${isRest ? "Rest" : "Focus"}`;
    }
    if (arc) {
      const circ = 2 * Math.PI * 15;
      const pct =
        totalMs > 0 ? Math.max(0, Math.min(1, 1 - remainingMs / totalMs)) : 0;
      arc.setAttribute("stroke", isRest ? "#3f7d58" : "#c86538");
      arc.setAttribute("stroke-dasharray", String(circ));
      arc.setAttribute("stroke-dashoffset", String(circ * (1 - pct)));
    }
    if (playBtn) {
      playBtn.innerHTML =
        status === "running"
          ? `<svg class="icon" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
          : `<svg class="icon" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;
    }
  }, [phase, remainingMs, status, totalMs, isOpen]);

  // Close PiP automatically when the main dashboard unmounts.
  useEffect(() => {
    return () => {
      const win = pipWinRef.current;
      if (win && !win.closed) {
        try {
          win.close();
        } catch {
          // Ignore close errors.
        }
      }
    };
  }, []);

  return { supported, isOpen, openPip, closePip };
}
