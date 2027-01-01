import { useCallback, useEffect, useRef, useState } from "react";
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
import {
  synthesizeQwenChunk,
  type QwenEmotionMode,
  type TtsEngine,
} from "@/lib/tts/qwenClient";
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
  engine = "kokoro",
  qwenSpeaker = "Ryan",
  qwenEmotionMode = "auto",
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
  engine?: TtsEngine;
  qwenSpeaker?: string;
  qwenEmotionMode?: QwenEmotionMode;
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
  const [detectedEmotion, setDetectedEmotion] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const sessionIdRef = useRef(0);
  const chunksRef = useRef<FlatChunk[]>([]);
  const chunkDomMapsRef = useRef<ReturnType<typeof buildChunkDomMaps>>([]);
  const paragraphStartRef = useRef<number[]>([]);
  const currentChunkIdxRef = useRef(0);
  const speedRef = useRef(speed);
  const blobCacheRef = useRef<Map<string, Blob>>(new Map());
  const emotionCacheRef = useRef<Map<string, string>>(new Map());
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

  const cacheKeyFor = useCallback(
    (text: string) =>
      engine === "qwen"
        ? `qwen:${qwenSpeaker}:${qwenEmotionMode}:${text}`
        : `kokoro:${text}`,
    [engine, qwenEmotionMode, qwenSpeaker],
  );

  const getOrSynthesize = useCallback(
    (text: string): Promise<Blob> => {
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

      const synthPromise =
        engine === "qwen"
          ? synthesizeQwenChunk({
              text,
              speaker: qwenSpeaker,
              emotionMode: qwenEmotionMode,
            }).then((res) => {
              emotionCacheRef.current.set(key, res.emotion);
              return res.blob;
            })
          : synthesizeChunk(text);

      const promise = synthPromise
        .then((blob) => {
          inflightRef.current.delete(key);
          blobCacheRef.current.set(key, blob);
          while (blobCacheRef.current.size > MAX_CACHED_CHUNKS) {
            const oldestKey = blobCacheRef.current.keys().next().value;
            if (oldestKey === undefined) break;
            blobCacheRef.current.delete(oldestKey);
            timingCacheRef.current.delete(oldestKey);
            emotionCacheRef.current.delete(oldestKey);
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
    [cacheKeyFor, engine, qwenEmotionMode, qwenSpeaker],
  );

  const getOrComputeTimings = useCallback(
    async (text: string, blob: Blob): Promise<WordTiming[]> => {
      const key = cacheKeyFor(text);
      const cached = timingCacheRef.current.get(key);
      if (cached) return cached;
      const timings = await computeWordTimings(text, blob);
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
    setDetectedEmotion(null);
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
        blob = await getOrSynthesize(chunk.text);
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
      setDetectedEmotion(
        engine === "qwen"
          ? (emotionCacheRef.current.get(cacheKeyFor(chunk.text)) ?? "calm")
          : null,
      );

      // Compute waveform-aware word timings (usually < 1 ms).
      const timings = await getOrComputeTimings(chunk.text, blob);
      if (sessionIdRef.current !== sessionId) return;
      activeTimingsRef.current = timings;

      // Immediately prefetch the next chunk while the current sentence plays.
      const nextChunk = chunks[chunkIdx + 1];
      if (nextChunk) {
        void getOrSynthesize(nextChunk.text)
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
      revokeActiveUrl();

      const objectUrl = URL.createObjectURL(blob);
      activeObjectUrlRef.current = objectUrl;
      audio.src = objectUrl;
      applySpeedToAudio(speedRef.current);

      const seekTarget =
        seekWordIdx !== undefined && seekWordIdx > 0 && timings[seekWordIdx]
          ? Math.max(0, timings[seekWordIdx].start)
          : 0;
      if (seekTarget > 0) {
        if (audio.readyState >= 1) {
          audio.currentTime = seekTarget;
        } else {
          audio.addEventListener(
            "loadedmetadata",
            () => {
              if (sessionIdRef.current === sessionId) {
                audio.currentTime = seekTarget;
              }
            },
            { once: true },
          );
        }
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
      engine,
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

      if (engine === "kokoro" && !isKokoroLoaded()) {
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
      cancelRaf,
      content,
      enabled,
      engine,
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
      const resolvedChunk = hit ? hit.chunkIndex : 0;
      const resolvedWord = hit ? hit.wordIndex : 0;
      await start(0, resolvedChunk, resolvedWord);
      return resolvedChunk;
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
    detectedEmotion,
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
