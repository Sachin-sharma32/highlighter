import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Volume2, VolumeX, X } from "lucide-react";
import {
  rewriteCssMediaUrls,
  sanitizeDeckCss,
} from "@/lib/anki/templateRenderer";

interface AnkiCardFrameProps {
  html: string;
  css: string;
  isDark: boolean;
  sounds: string[];
  /** Additional audio clips (e.g. front-side German word audio when viewing the back). */
  extraReplaySounds?: string[];
  mediaUrls: Record<string, string>;
  autoPlaySounds?: boolean;
  /** Increment to force replaying current audio (e.g. on pressing `R` or `F5`). */
  replaySignal?: number;
  /** Shown on the front when the template includes `{{type:Field}}`. */
  typeField?: { fieldName: string; expected: string } | null;
  typedAnswer?: string;
  onTypedAnswerChange?: (value: string) => void;
  onSubmitTypeAnswer?: () => void;
  /** Incremented whenever the card/side changes so autoplay runs cleanly once. */
  playKey: string;
}

const DEFAULT_BASE_CSS = `
  :host {
    display: block;
    width: 100%;
  }
  * {
    box-sizing: border-box;
  }
  .anki-root {
    min-height: 120px;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .card {
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    font-size: 20px;
    line-height: 1.55;
    text-align: center;
    color: #1e1b18;
    background: transparent;
    margin: 0;
    padding: 8px 4px;
  }
  .nightMode .card,
  .card.nightMode {
    color: #f3efe9;
    background: transparent;
  }
  img {
    max-width: 100%;
    height: auto;
    border-radius: 8px;
    margin: 8px auto;
    display: inline-block;
    cursor: zoom-in;
  }
  .cloze {
    font-weight: 700;
    color: #2563eb;
  }
  .nightMode .cloze {
    color: #60a5fa;
  }
  hr#answer, hr {
    border: none;
    border-top: 1px solid rgba(128, 128, 128, 0.28);
    margin: 18px 0;
  }
  table {
    margin: 8px auto;
    border-collapse: collapse;
    max-width: 100%;
  }
  td, th {
    border: 1px solid rgba(128, 128, 128, 0.3);
    padding: 6px 10px;
  }
  ruby rt {
    font-size: 0.6em;
    opacity: 0.82;
  }
  details.marginalia-hint {
    margin: 10px auto;
    display: inline-block;
    text-align: left;
    border: 1px solid rgba(128, 128, 128, 0.3);
    border-radius: 8px;
    padding: 6px 12px;
    font-size: 0.85em;
  }
  details.marginalia-hint summary {
    cursor: pointer;
    font-weight: 500;
    opacity: 0.8;
  }
  .marginalia-missing-media {
    display: inline-block;
    font-size: 12px;
    font-family: ui-monospace, monospace;
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(128, 128, 128, 0.16);
    opacity: 0.8;
  }
  .type-diff {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 16px;
    padding: 10px 14px;
    border-radius: 10px;
    background: rgba(128, 128, 128, 0.08);
    display: inline-block;
    margin: 10px auto;
    text-align: left;
  }
  .type-arrow {
    text-align: center;
    opacity: 0.55;
    font-size: 12px;
    margin: 2px 0;
  }
  .typeGood {
    background: rgba(22, 163, 74, 0.22);
    color: inherit;
    padding: 0 1px;
    border-radius: 2px;
  }
  .typeBad {
    background: rgba(220, 38, 38, 0.25);
    color: inherit;
    padding: 0 1px;
    border-radius: 2px;
  }
  .typeMissed {
    background: rgba(148, 163, 184, 0.28);
    color: inherit;
    padding: 0 1px;
    border-radius: 2px;
  }
`;

export function AnkiCardFrame({
  html,
  css,
  isDark,
  sounds,
  extraReplaySounds = [],
  mediaUrls,
  autoPlaySounds = true,
  replaySignal = 0,
  typeField,
  typedAnswer = "",
  onTypedAnswerChange,
  onSubmitTypeAnswer,
  playKey,
}: AnkiCardFrameProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<ShadowRoot | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioDelayTimerRef = useRef<number | null>(null);
  const lastPlayedKeyRef = useRef<string>("");
  const lastReplayRef = useRef<number>(replaySignal);
  const [playingSound, setPlayingSound] = useState<string | null>(null);
  const [zoomedImg, setZoomedImg] = useState<string | null>(null);

  const resolveUrl = useCallback(
    (rawName: string): string | undefined => {
      const nfc = rawName.trim().normalize("NFC");
      if (mediaUrls[nfc]) return mediaUrls[nfc];
      if (mediaUrls[rawName]) return mediaUrls[rawName];
      const lower = nfc.toLowerCase();
      for (const [k, v] of Object.entries(mediaUrls)) {
        if (k.normalize("NFC").toLowerCase() === lower) return v;
      }
      return undefined;
    },
    [mediaUrls],
  );

  // Deduplicate sound clips for playback controls while preserving front/back order.
  const allDisplaySounds = useMemo(() => {
    const seen = new Set<string>();
    const list: { name: string; url?: string; isExtra: boolean }[] = [];
    for (const name of sounds) {
      const key = name.normalize("NFC").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ name, url: resolveUrl(name), isExtra: false });
    }
    for (const name of extraReplaySounds) {
      const key = name.normalize("NFC").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ name, url: resolveUrl(name), isExtra: true });
    }
    return list;
  }, [extraReplaySounds, resolveUrl, sounds]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!shadowRef.current) {
      shadowRef.current = host.attachShadow({ mode: "open" });
    }
    const root = shadowRef.current;
    const safeCss = rewriteCssMediaUrls(sanitizeDeckCss(css), mediaUrls);
    const themeClass = isDark ? "nightMode night_mode" : "";

    root.innerHTML = "";
    const styleEl = document.createElement("style");
    // Strip jarring white card backgrounds from imported Anki decks so cards blend cleanly with Marginalia's paper/dark surfaces.
    const transparentOverride = `
      html, body, .anki-root, .card, .card.nightMode, .nightMode .card, .card.night_mode {
        background: transparent !important;
        background-color: transparent !important;
      }
      .nightMode .card, .card.nightMode {
        color: #f3efe9;
      }
    `;
    styleEl.textContent = `${DEFAULT_BASE_CSS}\n${safeCss}\n${transparentOverride}`;
    root.appendChild(styleEl);

    const outer = document.createElement("div");
    outer.className = `anki-root ${themeClass}`;

    const cardEl = document.createElement("div");
    cardEl.className = `card ${themeClass}`;
    cardEl.innerHTML = html;

    // Neutralize plain white inline backgrounds on wrapper/text elements from imported decks (e.g. Goethe A1).
    cardEl.querySelectorAll<HTMLElement>("[style]").forEach((el) => {
      const bg = el.style.backgroundColor.replace(/\s+/g, "").toLowerCase();
      if (
        bg === "white" ||
        bg === "#fff" ||
        bg === "#ffffff" ||
        bg === "rgb(255,255,255)"
      ) {
        el.style.backgroundColor = "transparent";
      }
    });

    // Wire click-to-zoom on card images inside Shadow DOM.
    cardEl.querySelectorAll("img").forEach((img) => {
      img.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (img.src) setZoomedImg(img.src);
      });
    });

    outer.appendChild(cardEl);
    root.appendChild(outer);
  }, [html, css, isDark, mediaUrls]);

  const stopAudio = useCallback(() => {
    if (audioDelayTimerRef.current !== null) {
      window.clearTimeout(audioDelayTimerRef.current);
      audioDelayTimerRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingSound(null);
  }, []);

  // Play a sequence of [sound:...] clips cleanly with a short natural pause between clips
  // (e.g. German word on line 1, brief pause, then example sentence on line 2).
  const playSoundList = useCallback(
    (list: string[]) => {
      const playable = list
        .map((name) => ({ name, url: resolveUrl(name) }))
        .filter((item): item is { name: string; url: string } =>
          Boolean(item.url),
        );
      if (playable.length === 0) return;

      stopAudio();

      let idx = 0;
      const step = () => {
        audioDelayTimerRef.current = null;
        if (idx >= playable.length) {
          setPlayingSound(null);
          return;
        }
        const item = playable[idx++];
        setPlayingSound(item.name);
        const audio = new Audio(item.url);
        audioRef.current = audio;
        const scheduleNext = () => {
          if (idx >= playable.length) {
            setPlayingSound(null);
            return;
          }
          audioDelayTimerRef.current = window.setTimeout(step, 450);
        };
        audio.onended = scheduleNext;
        audio.onerror = scheduleNext;
        void audio.play().catch(() => setPlayingSound(null));
      };
      step();
    },
    [resolveUrl, stopAudio],
  );

  const resolvedSoundsKey = useMemo(
    () =>
      sounds.map((name) => `${name}=${resolveUrl(name) ? "1" : "0"}`).join("|"),
    [resolveUrl, sounds],
  );
  const hasAnyResolvedSound = useMemo(
    () => sounds.some((name) => Boolean(resolveUrl(name))),
    [resolveUrl, sounds],
  );

  // Autoplay side sounds once when resolved.
  useEffect(() => {
    if (!autoPlaySounds || sounds.length === 0 || !hasAnyResolvedSound) return;
    if (lastPlayedKeyRef.current === playKey) return;
    lastPlayedKeyRef.current = playKey;
    playSoundList(sounds);
    return () => {
      stopAudio();
    };
  }, [
    autoPlaySounds,
    hasAnyResolvedSound,
    playKey,
    playSoundList,
    resolvedSoundsKey,
    sounds,
    stopAudio,
  ]);

  // Explicit replay (pressing `R` or `F5`): play current side's audio, or fall back to front audio.
  useEffect(() => {
    if (replaySignal === lastReplayRef.current) return;
    lastReplayRef.current = replaySignal;
    const targets = sounds.some((n) => Boolean(resolveUrl(n)))
      ? sounds
      : extraReplaySounds;
    playSoundList(targets);
  }, [extraReplaySounds, playSoundList, replaySignal, resolveUrl, sounds]);

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, [stopAudio]);

  // Close zoomed image on Escape.
  useEffect(() => {
    if (!zoomedImg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomedImg(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomedImg]);

  return (
    <div className="w-full space-y-4">
      <div ref={hostRef} className="w-full" />

      {typeField && onTypedAnswerChange && (
        <div className="mx-auto max-w-md pt-2">
          <input
            type="text"
            autoFocus
            value={typedAnswer}
            onChange={(e) => onTypedAnswerChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && onSubmitTypeAnswer) {
                e.preventDefault();
                onSubmitTypeAnswer();
              }
            }}
            placeholder={`Type ${typeField.fieldName}…`}
            className="w-full rounded-lg border border-rule bg-paper px-3.5 py-2.5 text-center font-mono text-sm text-ink placeholder:text-ink-4 focus:border-accent-2 focus:outline-none"
          />
        </div>
      )}

      {allDisplaySounds.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {allDisplaySounds.map((item) => {
            const active = playingSound === item.name;
            if (!item.url) {
              return (
                <span
                  key={item.name}
                  className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-rule bg-paper px-3 py-1 font-mono text-[11px] text-ink-4 opacity-70"
                  title={`Audio file not found in storage: ${item.name}`}
                >
                  <VolumeX size={12} />
                  <span className="max-w-[160px] truncate">{item.name}</span>
                </span>
              );
            }
            return (
              <button
                key={item.name}
                type="button"
                onClick={() => playSoundList([item.name])}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors ${
                  active
                    ? "border-accent-2 bg-accent-2/10 text-accent-2"
                    : item.isExtra
                      ? "border-rule bg-paper/70 text-ink-4 hover:border-rule-2 hover:text-ink"
                      : "border-rule bg-paper text-ink-3 hover:border-rule-2 hover:text-ink"
                }`}
                title={
                  item.isExtra
                    ? `Replay front audio: ${item.name} (R)`
                    : `Play ${item.name} (R)`
                }
              >
                <Volume2 size={13} />
                <span className="max-w-[160px] truncate">{item.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {zoomedImg && (
        <div
          role="dialog"
          aria-label="Zoomed card image"
          onClick={() => setZoomedImg(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setZoomedImg(null)}
            aria-label="Close image preview"
            className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
          >
            <X size={18} />
          </button>
          <img
            src={zoomedImg}
            alt="Zoomed flashcard attachment"
            className="max-h-[90vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
