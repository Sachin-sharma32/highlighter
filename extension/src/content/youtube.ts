import { createRoot, type Root } from "react-dom/client";
import { createElement } from "react";
import { createInlineShadow } from "./shadow";
import { dismissToolbar } from "./toolbar";
import { YouTubeClipTrimmer } from "./components/YouTubeClipTrimmer";
import {
  formatClipTime,
  getYouTubeVideoId,
  youtubeWatchUrl,
} from "../lib/youtube";
import type { SaveHighlightPayload } from "../lib/messages";
import {
  clipMarkEnd,
  clipMarkStart,
  getClipState,
  resetClipState,
} from "./clipStore";
import {
  dismissProgressMarkers,
  ensureProgressMarkers,
} from "./youtubeProgressMarkers";
import { notifyYouTubeClipSaved } from "./api";

const SECONDARY_SELECTORS = [
  "ytd-watch-flexy #secondary",
  "#secondary.ytd-watch-flexy",
  "#secondary",
];
const PLAYER_SELECTORS = [
  "#movie_player",
  ".html5-video-player",
  "ytd-watch-flexy #player",
];
const MOUNT_DEBOUNCE_MS = 250;

let clipHost: HTMLElement | null = null;
let clipRoot: Root | null = null;
let playerButtonHost: HTMLElement | null = null;
let playerButtonMountTimer: number | null = null;
let keyboardAttached = false;

interface ClipContext {
  videoId: string;
  title: string;
  url: string;
  currentTime: number;
  duration?: number;
  channelTitle?: string;
}

function getChannelTitle() {
  return (
    document
      .querySelector<HTMLAnchorElement>(
        "ytd-video-owner-renderer #channel-name a",
      )
      ?.textContent?.trim() ||
    document
      .querySelector<HTMLElement>("#owner #channel-name")
      ?.textContent?.trim() ||
    undefined
  );
}

export function getYouTubeClipContext(): ClipContext | null {
  const videoId = getYouTubeVideoId(location.href);
  const video = document.querySelector<HTMLVideoElement>("video");
  if (!videoId || !video) return null;

  const duration =
    Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : undefined;

  return {
    videoId,
    title:
      document.title
        .replace(/^\(\d+\)\s*/, "")
        .replace(/\s*-\s*YouTube\s*$/i, "")
        .trim() || "YouTube video",
    url: youtubeWatchUrl(videoId),
    currentTime: video.currentTime,
    duration,
    channelTitle: getChannelTitle(),
  };
}

function isYouTubeVideoPage() {
  return Boolean(
    getYouTubeVideoId(location.href) &&
    document.querySelector<HTMLVideoElement>("video"),
  );
}

function findSecondaryColumn(): HTMLElement | null {
  for (const sel of SECONDARY_SELECTORS) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) return el;
  }
  return null;
}

function findPlayerContainer(): HTMLElement | null {
  for (const sel of PLAYER_SELECTORS) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) return el;
  }
  return null;
}

function readVideoTime(): number {
  const video = document.querySelector<HTMLVideoElement>("video");
  if (!video || !Number.isFinite(video.currentTime)) return 0;
  return Math.max(0, video.currentTime);
}

function readVideoDuration(): number {
  const video = document.querySelector<HTMLVideoElement>("video");
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0)
    return 0;
  return video.duration;
}

function clipBounds(): { start: number; end: number } | null {
  const { offset, lockedStart, lockedEnd } = getClipState();
  const duration = readVideoDuration();
  if (offset !== null) {
    const p = readVideoTime();
    const cap = duration > 0 ? duration : p + offset;
    const s = Math.floor(Math.max(0, p - offset));
    const e = Math.floor(Math.min(cap, p + offset));
    return { start: s, end: Math.max(s + 1, e) };
  }
  if (lockedStart !== null && lockedEnd !== null && lockedEnd > lockedStart) {
    const s = Math.floor(lockedStart);
    const e = Math.floor(lockedEnd);
    return { start: s, end: Math.max(s + 1, e) };
  }
  return null;
}

interface CaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

function parseCaptionTracksJson(source: string): CaptionTrack[] | undefined {
  const marker = '"captionTracks"';
  let searchFrom = 0;
  while (searchFrom < source.length) {
    const idx = source.indexOf(marker, searchFrom);
    if (idx === -1) return undefined;
    const arrayStart = source.indexOf("[", idx + marker.length);
    if (arrayStart === -1) return undefined;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = arrayStart; i < source.length; i++) {
      const ch = source[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "[") depth += 1;
      else if (ch === "]") {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(source.slice(arrayStart, i + 1));
            if (Array.isArray(parsed)) return parsed as CaptionTrack[];
          } catch {
            // continue searching
          }
          break;
        }
      }
    }
    searchFrom = idx + marker.length;
  }
  return undefined;
}

let initialPageVideoId: string | null = null;

/** Extracts caption/transcript text overlapping [startSec, endSec] straight
 *  from the YouTube page's embedded player caption tracks (free, zero API key).
 *  Never throws — returns undefined if captions are unavailable or disabled. */
export async function extractClipTranscript(
  startSec: number,
  endSec: number,
  expectedVideoId?: string,
): Promise<string | undefined> {
  try {
    let tracks: CaptionTrack[] | undefined;
    const currentVideoId = expectedVideoId ?? getYouTubeClipContext()?.videoId;
    if (initialPageVideoId === null && currentVideoId) {
      initialPageVideoId = currentVideoId;
    }
    const isSpaNavigated =
      Boolean(currentVideoId) &&
      Boolean(initialPageVideoId) &&
      currentVideoId !== initialPageVideoId;

    // 1. Only trust inline SSR <script> tags on the initial video load;
    //    after SPA navigation they still contain the *previous* video's captions.
    if (!isSpaNavigated) {
      const scripts = Array.from(document.querySelectorAll("script"));
      for (const s of scripts) {
        const text = s.textContent ?? "";
        if (!text.includes('"captionTracks"')) continue;
        const parsed = parseCaptionTracksJson(text);
        if (parsed?.length) {
          tracks = parsed;
          break;
        }
      }
    }

    // 2. Fetch the current watch page HTML (mandatory after SPA navigation).
    if (!tracks?.length && currentVideoId) {
      const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(currentVideoId)}`;
      const htmlRes = await fetch(watchUrl, { credentials: "omit" });
      if (htmlRes.ok) {
        tracks = parseCaptionTracksJson(await htmlRes.text());
      }
    }

    if (!tracks?.length) return undefined;

    // Prefer English manual captions → English auto → any manual → first track
    const chosen =
      tracks.find(
        (t) => t.languageCode?.startsWith("en") && t.kind !== "asr",
      ) ??
      tracks.find((t) => t.languageCode?.startsWith("en")) ??
      tracks.find((t) => t.kind !== "asr") ??
      tracks[0];
    if (!chosen?.baseUrl) return undefined;

    const captionUrl = new URL(chosen.baseUrl);
    captionUrl.searchParams.set("fmt", "json3");
    const res = await fetch(captionUrl.toString());
    if (!res.ok) return undefined;

    const data = (await res.json()) as {
      events?: Array<{
        tStartMs?: number;
        dDurationMs?: number;
        segs?: Array<{ utf8?: string }>;
      }>;
    };

    const startMs = Math.max(0, (startSec - 1.5) * 1000);
    const endMs = (endSec + 1.5) * 1000;
    const chunks: string[] = [];

    for (const ev of data.events ?? []) {
      if (!ev.segs?.length) continue;
      const evStart = ev.tStartMs ?? 0;
      const evEnd = evStart + (ev.dDurationMs ?? 0);
      if (evEnd < startMs || evStart > endMs) continue;
      const text = ev.segs
        .map((seg) => seg.utf8 ?? "")
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      if (text) chunks.push(text);
    }

    const combined = chunks.join(" ").replace(/\s+/g, " ").trim();
    return combined ? combined.slice(0, 4000) : undefined;
  } catch {
    return undefined;
  }
}

let saveInFlight = false;
let mountedClipVideoId: string | null = null;

function showClipToast(message: string, isError = false) {
  const existing = document.getElementById("marginalia-yt-toast");
  existing?.remove();
  const el = document.createElement("div");
  el.id = "marginalia-yt-toast";
  el.textContent = message;
  Object.assign(el.style, {
    position: "fixed",
    bottom: "24px",
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: "2147483647",
    padding: "8px 14px",
    borderRadius: "8px",
    background: isError ? "#991b1b" : "#1c1917",
    color: "#fafaf9",
    fontFamily: "Inter, system-ui, sans-serif",
    fontSize: "12px",
    fontWeight: "500",
    boxShadow: "0 8px 24px rgba(0,0,0,0.28)",
    pointerEvents: "none",
  });
  document.documentElement.appendChild(el);
  window.setTimeout(() => el.remove(), 3200);
}

async function executeClipSave(): Promise<boolean> {
  if (saveInFlight) return false;
  const context = getYouTubeClipContext();
  if (!context) return false;
  const bounds = clipBounds();
  if (!bounds) return false;

  saveInFlight = true;
  try {
    const transcript = await extractClipTranscript(
      bounds.start,
      bounds.end,
      context.videoId,
    );
    const payload: SaveHighlightPayload = {
      url: context.url,
      title: context.title,
      text: `YouTube clip ${formatClipTime(bounds.start)}-${formatClipTime(bounds.end)}`,
      color: "sky",
      sourceType: "youtube",
      youtubeVideoId: context.videoId,
      clipStart: bounds.start,
      clipEnd: bounds.end,
      youtubeChannelTitle: context.channelTitle,
      transcript,
    };

    const response = await chrome.runtime.sendMessage({
      type: "SAVE_HIGHLIGHT",
      payload,
    });
    if (!response?.ok) {
      showClipToast(response?.error || "Couldn’t save YouTube clip.", true);
      return false;
    }
    notifyYouTubeClipSaved();
    resetClipState();
    showClipToast(
      `Saved clip ${formatClipTime(bounds.start)}–${formatClipTime(bounds.end)}`,
    );
    return true;
  } catch {
    showClipToast("Couldn’t save YouTube clip.", true);
    return false;
  } finally {
    saveInFlight = false;
  }
}

export function dismissYouTubeClipTrimmer() {
  clipRoot?.unmount();
  clipRoot = null;
  clipHost?.remove();
  clipHost = null;
  mountedClipVideoId = null;
  resetClipState();
}

export function positionYouTubeClipper() {}

export function positionYouTubePlayerButton() {
  if (!playerButtonHost) return;
  playerButtonHost.style.display = isYouTubeVideoPage() ? "block" : "none";
}

function mountTrimmer(): boolean {
  const context = getYouTubeClipContext();
  if (!context) return false;

  // Remount if user SPA-navigated to a different YouTube video.
  if (
    clipRoot &&
    clipHost?.isConnected &&
    mountedClipVideoId === context.videoId
  ) {
    return true;
  }

  const secondary = findSecondaryColumn();
  if (!secondary) return false;

  // Tear down any stale shell before re-creating.
  clipRoot?.unmount();
  clipHost?.remove();
  if (mountedClipVideoId && mountedClipVideoId !== context.videoId) {
    resetClipState();
  }

  dismissToolbar();

  const { host, shadowRoot } = createInlineShadow(secondary);
  host.id = "marginalia-youtube-clipper-host";
  host.style.marginBottom = "16px";
  secondary.insertBefore(host, secondary.firstChild);

  clipHost = host;
  clipRoot = createRoot(shadowRoot);
  mountedClipVideoId = context.videoId;

  clipRoot.render(
    createElement(YouTubeClipTrimmer, {
      context,
      readCurrentTime: readVideoTime,
      readDuration: () => readVideoDuration() || context.duration || 0,
      seekTo: (t: number) => {
        const video = document.querySelector<HTMLVideoElement>("video");
        if (!video || !Number.isFinite(video.duration) || video.duration <= 0)
          return;
        video.currentTime = Math.max(0, Math.min(video.duration, t));
      },
      onClose: dismissYouTubeClipTrimmer,
    }),
  );
  return true;
}

export function showYouTubeClipTrimmer() {
  if (!mountTrimmer()) {
    throw new Error(
      "Open the standard YouTube layout to start a Marginalia clip.",
    );
  }
}

function openTrimmerInteractive() {
  try {
    showYouTubeClipTrimmer();
  } catch {
    /* In fullscreen / no secondary column: keep keyboard-only flow alive. */
  }
}

export function mountYouTubePlayerButton() {
  if (!isYouTubeVideoPage()) {
    playerButtonHost?.remove();
    playerButtonHost = null;
    dismissYouTubeClipTrimmer();
    dismissProgressMarkers();
    return;
  }

  // If SPA-navigated to a different video while trimmer is open, reset trimmer to the new video.
  const currentCtx = getYouTubeClipContext();
  if (
    mountedClipVideoId &&
    currentCtx?.videoId &&
    mountedClipVideoId !== currentCtx.videoId
  ) {
    dismissYouTubeClipTrimmer();
  }

  // Always try to (re-)attach markers — YouTube may re-build the progress bar
  // on navigation.
  ensureProgressMarkers();

  attachYouTubeKeyboardShortcuts();

  const player = findPlayerContainer();
  if (!player) return;

  if (playerButtonHost && playerButtonHost.isConnected) {
    if (playerButtonHost.parentElement !== player) {
      player.appendChild(playerButtonHost);
    }
    positionYouTubePlayerButton();
    return;
  }

  playerButtonHost?.remove();

  const { host, shadowRoot } = createInlineShadow(player);
  host.id = "marginalia-youtube-player-button-host";
  host.style.position = "absolute";
  host.style.top = "12px";
  host.style.right = "12px";
  host.style.zIndex = "60";
  host.style.width = "auto";
  host.style.display = "block";
  host.style.pointerEvents = "auto";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "marginalia-youtube-player-button";
  button.title = "Clip current moment with Marginalia";
  button.setAttribute("aria-label", "Clip current moment with Marginalia");
  button.textContent = "Clip current moment";
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openTrimmerInteractive();
  });
  shadowRoot.appendChild(button);

  playerButtonHost = host;
  positionYouTubePlayerButton();
}

export function scheduleYouTubePlayerButtonMount() {
  if (playerButtonMountTimer != null) return;
  playerButtonMountTimer = window.setTimeout(() => {
    playerButtonMountTimer = null;
    mountYouTubePlayerButton();
  }, MOUNT_DEBOUNCE_MS);
}

function isEditableEventTarget(e: KeyboardEvent): boolean {
  for (const el of e.composedPath()) {
    if (el instanceof HTMLInputElement) return true;
    if (el instanceof HTMLTextAreaElement) return true;
    if (el instanceof HTMLSelectElement) return true;
    if (el instanceof HTMLElement && el.isContentEditable) return true;
  }
  return false;
}

function handleKeyboardShortcut(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (!isYouTubeVideoPage()) return;
  if (isEditableEventTarget(e)) return;

  const key = e.key.toLowerCase();
  if (key !== "q" && key !== "e" && key !== "s" && key !== "r") return;

  if (key === "q") {
    e.preventDefault();
    e.stopPropagation();
    clipMarkStart(readVideoTime());
    openTrimmerInteractive();
  } else if (key === "e") {
    e.preventDefault();
    e.stopPropagation();
    clipMarkEnd(readVideoTime());
    openTrimmerInteractive();
  } else if (key === "s") {
    if (clipBounds() !== null) {
      e.preventDefault();
      e.stopPropagation();
      void executeClipSave();
    }
  } else if (key === "r") {
    const { offset, lockedStart, lockedEnd } = getClipState();
    if (offset !== null || lockedStart !== null || lockedEnd !== null) {
      e.preventDefault();
      e.stopPropagation();
      resetClipState();
    }
  }
}

function attachYouTubeKeyboardShortcuts() {
  if (keyboardAttached) return;
  keyboardAttached = true;
  document.addEventListener("keydown", handleKeyboardShortcut, true);
}
