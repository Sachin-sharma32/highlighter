import { useCallback, useEffect, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import {
  extractNoteSpeechBlocks,
  splitParagraphIntoChunks,
  type SpeechBlock,
} from "@/lib/noteParagraphs";
import {
  getKokoroBackend,
  isKokoroLoaded,
  loadKokoro,
  synthesizeChunk,
  type KokoroBackend,
} from "@/lib/tts/kokoroClient";
import {
  base64ToBlob,
  type ActiveTtsProvider,
  type TtsEngine,
} from "@/lib/tts/cloudTts";
import {
  computeWordTimings,
  findActiveWordIndex,
  type WordTiming,
} from "@/lib/tts/wordTiming";
import {
  applyTtsHighlight,
  buildChunkDomMaps,
  clearTtsHighlight,
  findChunkAndWordForRange,
} from "@/lib/tts/wordHighlight";
import type { TtsStatus } from "@/components/NoteDetail/NoteTtsDock";

const SPEED_STORAGE_KEY = "marginalia.tts.speed";
const MAX_CACHED_CHUNKS = 48;

function readSavedSpeed(): number {
  try {
    const raw = window.localStorage.getItem(SPEED_STORAGE_KEY);
    if (!raw) return 1;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2.5)
      return parsed;
  } catch {
    // Ignore storage access errors.
  }
  return 1;
}

type FlatChunk = {
  paragraphIndex: number;
  text: string;
  source: "title" | "body";
  skipHighlight?: boolean;
};

function buildQueue(blocks: SpeechBlock[]): {
  chunks: FlatChunk[];
  paragraphStartIndex: number[];
} {
  const chunks: FlatChunk[] = [];
  const paragraphStartIndex: number[] = [];

  for (let p = 0; p < blocks.length; p++) {
    const block = blocks[p];
    paragraphStartIndex.push(chunks.length);
    const pieces = splitParagraphIntoChunks(block.text);
    for (const text of pieces) {
      chunks.push({
        paragraphIndex: p,
        text,
        source: block.source,
        skipHighlight: block.skipHighlight,
      });
    }
  }

  return { chunks, paragraphStartIndex };
}

export function useNoteTts({
  noteId,
  title,
  content,
  getContent,
  getEditorRoot,
  onWordRange,
  onChunkChange,
  onFinished,
  enabled = true,
}: {
  noteId: string | null;
  title: string;
  content: string;
  getContent?: () => string;
  getEditorRoot?: () => HTMLElement | null;
  onWordRange?: (range: Range) => void;
  onChunkChange?: (info: {
    paragraphIndex: number;
    chunkIndex: number;
  }) => void;
  onFinished?: () => void;
  enabled?: boolean;
}) {
  const [status, setStatus] = useState<TtsStatus>("idle");
  const [paragraphIndex, setParagraphIndex] = useState(0);
  const [paragraphCount, setParagraphCount] = useState(0);
  const [loadProgress, setLoadProgress] = useState<number | null>(null);
  const [speed, setSpeedState] = useState<number>(readSavedSpeed);
  const [backend, setBackend] = useState<KokoroBackend | null>(
    getKokoroBackend,
  );
  const [error, setError] = useState<string | null>(null);
  const [isReadingTitle, setIsReadingTitle] = useState(false);
  const [activeProvider, setActiveProvider] =
    useState<ActiveTtsProvider>("kokoro");

  const ttsConfig = useQuery(api.tts.getConfig);
  const synthesizeCloud = useAction(api.tts.synthesize);

  const preferredEngine: TtsEngine = ttsConfig?.engine ?? "auto";
  const googleReady = Boolean(
    ttsConfig?.google.available &&
    ttsConfig.google.charsUsed < ttsConfig.google.charsCap,
  );
  const azureReady = Boolean(
    ttsConfig?.azure.available &&
    ttsConfig.azure.charsUsed < ttsConfig.azure.charsCap,
  );
  const canTryCloud =
    preferredEngine === "google"
      ? googleReady
      : preferredEngine === "azure"
        ? azureReady
        : preferredEngine === "auto"
          ? googleReady || azureReady
          : false;

  const fallbackNotifiedRef = useRef(false);
  const providerCacheRef = useRef<Map<string, ActiveTtsProvider>>(new Map());

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const sessionIdRef = useRef(0);
  const chunksRef = useRef<FlatChunk[]>([]);
  const chunkDomMapsRef = useRef<ReturnType<typeof buildChunkDomMaps>>([]);
  const paragraphStartRef = useRef<number[]>([]);
  const currentChunkIdxRef = useRef(0);
  const speedRef = useRef(speed);
  const blobCacheRef = useRef<Map<string, Blob>>(new Map());
  const timingCacheRef = useRef<Map<string, WordTiming[]>>(new Map());
  const inflightRef = useRef<Map<string, Promise<Blob>>>(new Map());
  const activeTimingsRef = useRef<WordTiming[]>([]);
  const lastHighlightedWordRef = useRef(-1);
  const rafRef = useRef<number | null>(null);
  const isPlayingRef = useRef(false);
  const playFromChunkRef = useRef<
    ((chunkIdx: number, sessionId: number) => Promise<void>) | null
  >(null);

  const cancelRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const revokeActiveUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const onWordRangeRef = useRef(onWordRange);
  const onChunkChangeRef = useRef(onChunkChange);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onWordRangeRef.current = onWordRange;
    onChunkChangeRef.current = onChunkChange;
    onFinishedRef.current = onFinished;
  }, [onChunkChange, onFinished, onWordRange]);

  const startHighlightLoop = useCallback(
    (chunkIdx: number, sessionId: number) => {
      cancelRaf();
      lastHighlightedWordRef.current = -1;

      const chunk = chunksRef.current[chunkIdx];
      if (!chunk || chunk.source !== "body" || chunk.skipHighlight) {
        clearTtsHighlight();
        return;
      }

      const tick = () => {
        if (sessionIdRef.current !== sessionId || !isPlayingRef.current) {
          rafRef.current = null;
          return;
        }
        const audio = audioRef.current;
        const timings = activeTimingsRef.current;
        const domMap = chunkDomMapsRef.current[chunkIdx];
        if (audio && timings.length > 0) {
          const wordIdx = findActiveWordIndex(timings, audio.currentTime);
          if (wordIdx !== -1 && wordIdx !== lastHighlightedWordRef.current) {
            lastHighlightedWordRef.current = wordIdx;
            applyTtsHighlight(domMap, wordIdx, {
              scroll: !onWordRangeRef.current,
              onWordRange: onWordRangeRef.current,
            });
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [cancelRaf],
  );

  const refreshDomMaps = useCallback(() => {
    if (chunksRef.current.length === 0) return;
    chunkDomMapsRef.current = buildChunkDomMaps(
      getEditorRoot ? getEditorRoot() : null,
      chunksRef.current,
    );
    lastHighlightedWordRef.current = -1;
  }, [getEditorRoot]);

  const googleVoice = ttsConfig?.google.voice ?? "";
  const azureVoice = ttsConfig?.azure.voice ?? "";

  const cacheKeyFor = useCallback(
    (text: string) => {
      if (preferredEngine === "kokoro" || !canTryCloud) {
        return `kokoro:${text}`;
      }
      return `${preferredEngine}:${googleVoice}:${azureVoice}:${text}`;
    },
    [azureVoice, canTryCloud, googleVoice, preferredEngine],
  );

  const getOrSynthesize = useCallback(
    (text: string, sessionId?: number): Promise<Blob> => {
      const key = cacheKeyFor(text);
      const cached = blobCacheRef.current.get(key);
      if (cached) {
        // Refresh LRU ordering.
        blobCacheRef.current.delete(key);
        blobCacheRef.current.set(key, cached);
        return Promise.resolve(cached);
      }

      const existing = inflightRef.current.get(key);
      if (existing) return existing;

      const synthPromise = (async (): Promise<Blob> => {
        if (canTryCloud) {
          try {
            const res = await synthesizeCloud({ text, preferredEngine });
            if (res.fallback === null) {
              providerCacheRef.current.set(key, res.provider);
              return base64ToBlob(res.audioBase64, res.mimeType);
            }
            if (
              !fallbackNotifiedRef.current &&
              res.reason &&
              res.reason !== "Kokoro selected." &&
              res.reason !== "No cloud voice key configured — using Kokoro."
            ) {
              fallbackNotifiedRef.current = true;
              toast.info(`${res.reason} Using Kokoro.`);
            }
          } catch (err) {
            if (!fallbackNotifiedRef.current) {
              fallbackNotifiedRef.current = true;
              toast.info(
                err instanceof Error
                  ? `${err.message} Falling back to Kokoro.`
                  : "Cloud voice unavailable — falling back to Kokoro.",
              );
            }
          }
        }

        if (!isKokoroLoaded()) {
          if (sessionId !== undefined && sessionIdRef.current === sessionId) {
            setStatus("loading-model");
            setLoadProgress(0);
          }
          const loadedBackend = await loadKokoro((progress) => {
            if (sessionId !== undefined && sessionIdRef.current !== sessionId) {
              return;
            }
            setLoadProgress(progress);
          });
          setBackend(loadedBackend);
          setLoadProgress(null);
        }
        providerCacheRef.current.set(key, "kokoro");
        return synthesizeChunk(text);
      })();

      const promise = synthPromise
        .then((blob) => {
          inflightRef.current.delete(key);
          blobCacheRef.current.set(key, blob);
          while (blobCacheRef.current.size > MAX_CACHED_CHUNKS) {
            const oldestKey = blobCacheRef.current.keys().next().value;
            if (oldestKey === undefined) break;
            blobCacheRef.current.delete(oldestKey);
            timingCacheRef.current.delete(oldestKey);
            providerCacheRef.current.delete(oldestKey);
          }
          return blob;
        })
        .catch((err) => {
          inflightRef.current.delete(key);
          throw err;
        });

      inflightRef.current.set(key, promise);
      return promise;
    },
    [cacheKeyFor, canTryCloud, preferredEngine, synthesizeCloud],
  );

  const getOrComputeTimings = useCallback(
    async (
      text: string,
      blob: Blob,
      fallbackDuration?: number,
    ): Promise<WordTiming[]> => {
      const key = cacheKeyFor(text);
      const cached = timingCacheRef.current.get(key);
      if (cached && !fallbackDuration) return cached;
      const timings = await computeWordTimings(text, blob, fallbackDuration);
      timingCacheRef.current.set(key, timings);
      return timings;
    },
    [cacheKeyFor],
  );

  const stop = useCallback(() => {
    sessionIdRef.current += 1;
    isPlayingRef.current = false;
    cancelRaf();
    clearTtsHighlight();
    activeTimingsRef.current = [];
    lastHighlightedWordRef.current = -1;
    setIsReadingTitle(false);
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    revokeActiveUrl();
    setStatus("idle");
    setParagraphIndex(0);
    setLoadProgress(null);
    setError(null);
  }, [cancelRaf, revokeActiveUrl]);

  const applySpeedToAudio = useCallback((nextSpeed: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = nextSpeed;
    // Keep pitch natural when speeding up or slowing down.
    (
      audio as HTMLAudioElement & {
        preservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      }
    ).preservesPitch = true;
    (
      audio as HTMLAudioElement & {
        webkitPreservesPitch?: boolean;
      }
    ).webkitPreservesPitch = true;
  }, []);

  const playFromChunk = useCallback(
    async (chunkIdx: number, sessionId: number, seekWordIdx?: number) => {
      const chunks = chunksRef.current;
      if (sessionIdRef.current !== sessionId) return;

      if (chunkIdx < 0 || chunkIdx >= chunks.length) {
        stop();
        onFinishedRef.current?.();
        return;
      }

      cancelRaf();
      currentChunkIdxRef.current = chunkIdx;
      const chunk = chunks[chunkIdx];
      setParagraphIndex(chunk.paragraphIndex);
      setIsReadingTitle(chunk.source === "title");
      setError(null);
      onChunkChangeRef.current?.({
        paragraphIndex: chunk.paragraphIndex,
        chunkIndex: chunkIdx,
      });

      if (chunk.source !== "body" || chunk.skipHighlight) {
        clearTtsHighlight();
      }

      // Show "Starting…" only when this chunk isn't already ready in cache.
      if (!blobCacheRef.current.has(cacheKeyFor(chunk.text))) {
        setStatus("synthesizing");
      }

      let blob: Blob;
      try {
        blob = await getOrSynthesize(chunk.text, sessionId);
      } catch (err) {
        if (sessionIdRef.current !== sessionId) return;
        clearTtsHighlight();
        setIsReadingTitle(false);
        setStatus("error");
        setError(
          err instanceof Error ? err.message : "Could not generate audio.",
        );
        return;
      }

      if (sessionIdRef.current !== sessionId) return;
      setActiveProvider(
        providerCacheRef.current.get(cacheKeyFor(chunk.text)) ?? "kokoro",
      );

      // Compute waveform-aware word timings (usually < 1 ms).
      const timings = await getOrComputeTimings(chunk.text, blob);
      if (sessionIdRef.current !== sessionId) return;
      activeTimingsRef.current = timings;

      // Immediately prefetch the next chunk while the current sentence plays.
      const nextChunk = chunks[chunkIdx + 1];
      if (nextChunk) {
        void getOrSynthesize(nextChunk.text, sessionId)
          .then((nextBlob) => getOrComputeTimings(nextChunk.text, nextBlob))
          .catch(() => {
            // Errors for prefetched chunks surface when we actually advance.
          });
      }

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      revokeActiveUrl();

      const objectUrl = URL.createObjectURL(blob);
      activeObjectUrlRef.current = objectUrl;

      // Always wait for loadedmetadata on THIS objectUrl before seeking so a
      // stale readyState from the previous chunk never discards currentTime.
      const metadataReady = new Promise<void>((resolve) => {
        const done = () => {
          audio.removeEventListener("loadedmetadata", done);
          audio.removeEventListener("error", done);
          audio.removeEventListener("abort", done);
          resolve();
        };
        audio.addEventListener("loadedmetadata", done, { once: true });
        audio.addEventListener("error", done, { once: true });
        audio.addEventListener("abort", done, { once: true });
      });

      audio.src = objectUrl;
      audio.load();
      applySpeedToAudio(speedRef.current);

      await metadataReady;
      if (sessionIdRef.current !== sessionId) return;

      // If audio decoding fell back to an estimate (e.g. headless browser) and
      // the media element now reports the true duration, rescale timings once.
      const mediaDuration = audio.duration;
      let resolvedTimings = timings;
      if (
        Number.isFinite(mediaDuration) &&
        mediaDuration > 0 &&
        resolvedTimings.length > 0
      ) {
        const lastEnd = resolvedTimings[resolvedTimings.length - 1]!.end;
        if (
          Math.abs(lastEnd - mediaDuration) >
          Math.max(0.5, mediaDuration * 0.25)
        ) {
          resolvedTimings = await getOrComputeTimings(
            chunk.text,
            blob,
            mediaDuration,
          );
          if (sessionIdRef.current !== sessionId) return;
          activeTimingsRef.current = resolvedTimings;
        }
      }

      const seekTarget =
        seekWordIdx !== undefined &&
        seekWordIdx > 0 &&
        resolvedTimings[seekWordIdx]
          ? Math.max(
              0,
              Math.min(
                resolvedTimings[seekWordIdx].start,
                Number.isFinite(mediaDuration) && mediaDuration > 0.1
                  ? mediaDuration - 0.05
                  : resolvedTimings[seekWordIdx].start,
              ),
            )
          : 0;
      if (seekTarget > 0) {
        audio.currentTime = seekTarget;
      }

      audio.onended = () => {
        if (sessionIdRef.current !== sessionId) return;
        cancelRaf();
        void playFromChunkRef.current?.(chunkIdx + 1, sessionId);
      };
      audio.onerror = () => {
        if (sessionIdRef.current !== sessionId) return;
        cancelRaf();
        clearTtsHighlight();
        setIsReadingTitle(false);
        setStatus("error");
        setError("Playback failed for this section.");
      };

      try {
        await audio.play();
        if (sessionIdRef.current !== sessionId) return;
        isPlayingRef.current = true;
        setStatus("playing");
        startHighlightLoop(chunkIdx, sessionId);
      } catch (err) {
        if (sessionIdRef.current !== sessionId) return;
        cancelRaf();
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          setStatus("paused");
        } else {
          clearTtsHighlight();
          setIsReadingTitle(false);
          setStatus("error");
          setError(
            err instanceof Error ? err.message : "Audio playback blocked.",
          );
        }
      }
    },
    [
      applySpeedToAudio,
      cacheKeyFor,
      cancelRaf,
      getOrComputeTimings,
      getOrSynthesize,
      revokeActiveUrl,
      startHighlightLoop,
      stop,
    ],
  );

  useEffect(() => {
    playFromChunkRef.current = playFromChunk;
  }, [playFromChunk]);

  const start = useCallback(
    async (
      startParagraph = 0,
      startChunkOverride?: number,
      seekWordIdx?: number,
    ) => {
      if (!enabled) return;

      const sourceContent = getContent ? getContent() : content;
      const blocks = extractNoteSpeechBlocks(title, sourceContent);
      if (blocks.length === 0) return;

      const { chunks, paragraphStartIndex } = buildQueue(blocks);
      if (chunks.length === 0) return;

      // Cancel any prior playback run.
      const sessionId = ++sessionIdRef.current;
      cancelRaf();
      clearTtsHighlight();
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
      }
      revokeActiveUrl();

      chunksRef.current = chunks;
      chunkDomMapsRef.current = buildChunkDomMaps(
        getEditorRoot ? getEditorRoot() : null,
        chunks,
      );
      paragraphStartRef.current = paragraphStartIndex;
      setParagraphCount(blocks.length);
      setError(null);
      fallbackNotifiedRef.current = false;

      const safeParagraph = Math.max(
        0,
        Math.min(startParagraph, blocks.length - 1),
      );
      const startChunk =
        startChunkOverride !== undefined
          ? Math.max(0, Math.min(chunks.length - 1, startChunkOverride))
          : (paragraphStartIndex[safeParagraph] ?? 0);
      setParagraphIndex(chunks[startChunk]?.paragraphIndex ?? safeParagraph);
      setIsReadingTitle(chunks[startChunk]?.source === "title");

      // When jumping to a specific word (double-click / Listen from here),
      // immediately highlight that exact word while audio loads or synthesizes.
      if (seekWordIdx !== undefined && chunkDomMapsRef.current[startChunk]) {
        applyTtsHighlight(chunkDomMapsRef.current[startChunk], seekWordIdx, {
          scroll: !onWordRangeRef.current,
          onWordRange: onWordRangeRef.current,
        });
      }

      // Only pre-load Kokoro in the browser when no cloud voice is ready.
      if (!canTryCloud && !isKokoroLoaded()) {
        setStatus("loading-model");
        setLoadProgress(0);
        try {
          const loadedBackend = await loadKokoro((progress) => {
            if (sessionIdRef.current !== sessionId) return;
            setLoadProgress(progress);
          });
          if (sessionIdRef.current !== sessionId) return;
          setBackend(loadedBackend);
          setLoadProgress(null);
        } catch (err) {
          if (sessionIdRef.current !== sessionId) return;
          setLoadProgress(null);
          setIsReadingTitle(false);
          setStatus("error");
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load Kokoro voice model.",
          );
          return;
        }
      }

      if (sessionIdRef.current !== sessionId) return;
      await playFromChunk(startChunk, sessionId, seekWordIdx);
    },
    [
      canTryCloud,
      cancelRaf,
      content,
      enabled,
      getContent,
      getEditorRoot,
      playFromChunk,
      revokeActiveUrl,
      title,
    ],
  );

  const togglePlayPause = useCallback(() => {
    if (status === "idle" || status === "error") {
      void start(status === "error" ? paragraphIndex : 0);
      return;
    }

    if (status === "playing") {
      cancelRaf();
      audioRef.current?.pause();
      isPlayingRef.current = false;
      setStatus("paused");
      return;
    }

    if (status === "paused") {
      const audio = audioRef.current;
      if (audio && activeObjectUrlRef.current) {
        applySpeedToAudio(speedRef.current);
        void audio
          .play()
          .then(() => {
            isPlayingRef.current = true;
            setStatus("playing");
            startHighlightLoop(
              currentChunkIdxRef.current,
              sessionIdRef.current,
            );
          })
          .catch(() => {
            void playFromChunk(
              currentChunkIdxRef.current,
              sessionIdRef.current,
            );
          });
      } else {
        void playFromChunk(currentChunkIdxRef.current, sessionIdRef.current);
      }
    }
  }, [
    applySpeedToAudio,
    cancelRaf,
    paragraphIndex,
    playFromChunk,
    start,
    startHighlightLoop,
    status,
  ]);

  const nextParagraph = useCallback(() => {
    if (chunksRef.current.length === 0) return;
    const currentChunk = chunksRef.current[currentChunkIdxRef.current];
    const nextPara = (currentChunk?.paragraphIndex ?? paragraphIndex) + 1;
    if (nextPara >= paragraphStartRef.current.length) return;

    const targetChunk = paragraphStartRef.current[nextPara];
    if (targetChunk === undefined) return;

    const sessionId = ++sessionIdRef.current;
    cancelRaf();
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
    }
    revokeActiveUrl();
    void playFromChunk(targetChunk, sessionId);
  }, [cancelRaf, paragraphIndex, playFromChunk, revokeActiveUrl]);

  const setSpeed = useCallback(
    (nextSpeed: number) => {
      setSpeedState(nextSpeed);
      speedRef.current = nextSpeed;
      applySpeedToAudio(nextSpeed);
      try {
        window.localStorage.setItem(SPEED_STORAGE_KEY, String(nextSpeed));
      } catch {
        // Ignore storage write errors.
      }
    },
    [applySpeedToAudio],
  );

  const startFromRange = useCallback(
    async (targetRange: Range): Promise<number> => {
      if (!enabled) return -1;
      const root = getEditorRoot ? getEditorRoot() : null;
      const sourceContent = getContent ? getContent() : content;
      const blocks = extractNoteSpeechBlocks(title, sourceContent);
      if (blocks.length === 0) return -1;
      const { chunks } = buildQueue(blocks);
      if (chunks.length === 0) return -1;

      const hit = findChunkAndWordForRange(root, chunks, targetRange);
      if (!hit) return -1;

      await start(0, hit.chunkIndex, hit.wordIndex);
      return hit.chunkIndex;
    },
    [content, enabled, getContent, getEditorRoot, start, title],
  );

  // Stop narration when switching notes or turning off (e.g., whiteboard).
  useEffect(() => {
    stop();
  }, [noteId, enabled, stop]);

  // Clean up audio element, animation loop, highlights, and URL on unmount.
  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      cancelRaf();
      clearTtsHighlight();
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current = null;
      }
      revokeActiveUrl();
    };
  }, [cancelRaf, revokeActiveUrl]);

  return {
    status,
    paragraphIndex,
    paragraphCount,
    loadProgress,
    speed,
    backend,
    error,
    isReadingTitle,
    activeProvider,
    ttsConfig,
    start,
    togglePlayPause,
    stop,
    nextParagraph,
    setSpeed,
    refreshDomMaps,
    startFromRange,
    getChunkIndex: useCallback(() => currentChunkIdxRef.current, []),
  };
}
