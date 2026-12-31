import { useCallback, useEffect, useRef, useState } from "react";
import {
  extractNoteParagraphs,
  splitParagraphIntoChunks,
} from "@/lib/noteParagraphs";
import {
  getKokoroBackend,
  isKokoroLoaded,
  loadKokoro,
  synthesizeChunk,
  type KokoroBackend,
} from "@/lib/tts/kokoroClient";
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
};

function buildQueue(paragraphs: string[]): {
  chunks: FlatChunk[];
  paragraphStartIndex: number[];
} {
  const chunks: FlatChunk[] = [];
  const paragraphStartIndex: number[] = [];

  for (let p = 0; p < paragraphs.length; p++) {
    paragraphStartIndex.push(chunks.length);
    const pieces = splitParagraphIntoChunks(paragraphs[p]);
    for (const text of pieces) {
      chunks.push({ paragraphIndex: p, text });
    }
  }

  return { chunks, paragraphStartIndex };
}

export function useNoteTts({
  noteId,
  title,
  content,
  getContent,
  enabled = true,
}: {
  noteId: string | null;
  title: string;
  content: string;
  getContent?: () => string;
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

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const sessionIdRef = useRef(0);
  const chunksRef = useRef<FlatChunk[]>([]);
  const paragraphStartRef = useRef<number[]>([]);
  const currentChunkIdxRef = useRef(0);
  const speedRef = useRef(speed);
  const blobCacheRef = useRef<Map<string, Blob>>(new Map());
  const inflightRef = useRef<Map<string, Promise<Blob>>>(new Map());
  const isPlayingRef = useRef(false);
  const playFromChunkRef = useRef<
    ((chunkIdx: number, sessionId: number) => Promise<void>) | null
  >(null);

  const revokeActiveUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const getOrSynthesize = useCallback((text: string): Promise<Blob> => {
    const cached = blobCacheRef.current.get(text);
    if (cached) {
      // Refresh LRU ordering.
      blobCacheRef.current.delete(text);
      blobCacheRef.current.set(text, cached);
      return Promise.resolve(cached);
    }

    const existing = inflightRef.current.get(text);
    if (existing) return existing;

    const promise = synthesizeChunk(text)
      .then((blob) => {
        inflightRef.current.delete(text);
        blobCacheRef.current.set(text, blob);
        while (blobCacheRef.current.size > MAX_CACHED_CHUNKS) {
          const oldestKey = blobCacheRef.current.keys().next().value;
          if (oldestKey === undefined) break;
          blobCacheRef.current.delete(oldestKey);
        }
        return blob;
      })
      .catch((err) => {
        inflightRef.current.delete(text);
        throw err;
      });

    inflightRef.current.set(text, promise);
    return promise;
  }, []);

  const stop = useCallback(() => {
    sessionIdRef.current += 1;
    isPlayingRef.current = false;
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
  }, [revokeActiveUrl]);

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
    async (chunkIdx: number, sessionId: number) => {
      const chunks = chunksRef.current;
      if (sessionIdRef.current !== sessionId) return;

      if (chunkIdx < 0 || chunkIdx >= chunks.length) {
        stop();
        return;
      }

      currentChunkIdxRef.current = chunkIdx;
      const chunk = chunks[chunkIdx];
      setParagraphIndex(chunk.paragraphIndex);
      setError(null);

      // Show "Starting…" only when this chunk isn't already ready in cache.
      if (!blobCacheRef.current.has(chunk.text)) {
        setStatus("synthesizing");
      }

      let blob: Blob;
      try {
        blob = await getOrSynthesize(chunk.text);
      } catch (err) {
        if (sessionIdRef.current !== sessionId) return;
        setStatus("error");
        setError(
          err instanceof Error ? err.message : "Could not generate audio.",
        );
        return;
      }

      if (sessionIdRef.current !== sessionId) return;

      // Immediately prefetch the next chunk (and look ahead by one if cached)
      // while the current sentence plays so transitions stay seamless.
      const nextChunk = chunks[chunkIdx + 1];
      if (nextChunk) {
        void getOrSynthesize(nextChunk.text).catch(() => {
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

      audio.onended = () => {
        if (sessionIdRef.current !== sessionId) return;
        void playFromChunkRef.current?.(chunkIdx + 1, sessionId);
      };
      audio.onerror = () => {
        if (sessionIdRef.current !== sessionId) return;
        setStatus("error");
        setError("Playback failed for this section.");
      };

      try {
        await audio.play();
        if (sessionIdRef.current !== sessionId) return;
        isPlayingRef.current = true;
        setStatus("playing");
      } catch (err) {
        if (sessionIdRef.current !== sessionId) return;
        // If autoplay or decode failed, show paused or error cleanly.
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          setStatus("paused");
        } else {
          setStatus("error");
          setError(
            err instanceof Error ? err.message : "Audio playback blocked.",
          );
        }
      }
    },
    [applySpeedToAudio, getOrSynthesize, revokeActiveUrl, stop],
  );

  useEffect(() => {
    playFromChunkRef.current = playFromChunk;
  }, [playFromChunk]);

  const start = useCallback(
    async (startParagraph = 0) => {
      if (!enabled) return;

      const sourceContent = getContent ? getContent() : content;
      const paragraphs = extractNoteParagraphs(title, sourceContent);
      if (paragraphs.length === 0) return;

      const { chunks, paragraphStartIndex } = buildQueue(paragraphs);
      if (chunks.length === 0) return;

      // Cancel any prior playback run.
      const sessionId = ++sessionIdRef.current;
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
      }
      revokeActiveUrl();

      chunksRef.current = chunks;
      paragraphStartRef.current = paragraphStartIndex;
      setParagraphCount(paragraphs.length);
      setError(null);

      const safeParagraph = Math.max(
        0,
        Math.min(startParagraph, paragraphs.length - 1),
      );
      const startChunk = paragraphStartIndex[safeParagraph] ?? 0;
      setParagraphIndex(safeParagraph);

      if (!isKokoroLoaded()) {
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
      await playFromChunk(startChunk, sessionId);
    },
    [content, enabled, getContent, playFromChunk, revokeActiveUrl, title],
  );

  const togglePlayPause = useCallback(() => {
    if (status === "idle" || status === "error") {
      void start(status === "error" ? paragraphIndex : 0);
      return;
    }

    if (status === "playing") {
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
  }, [applySpeedToAudio, paragraphIndex, playFromChunk, start, status]);

  const nextParagraph = useCallback(() => {
    if (chunksRef.current.length === 0) return;
    const currentChunk = chunksRef.current[currentChunkIdxRef.current];
    const nextPara = (currentChunk?.paragraphIndex ?? paragraphIndex) + 1;
    if (nextPara >= paragraphStartRef.current.length) return;

    const targetChunk = paragraphStartRef.current[nextPara];
    if (targetChunk === undefined) return;

    const sessionId = ++sessionIdRef.current;
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
    }
    revokeActiveUrl();
    void playFromChunk(targetChunk, sessionId);
  }, [paragraphIndex, playFromChunk, revokeActiveUrl]);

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

  // Stop narration when switching notes or turning off (e.g., whiteboard).
  useEffect(() => {
    stop();
  }, [noteId, enabled, stop]);

  // Clean up audio element and object URL on unmount.
  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current = null;
      }
      revokeActiveUrl();
    };
  }, [revokeActiveUrl]);

  return {
    status,
    paragraphIndex,
    paragraphCount,
    loadProgress,
    speed,
    backend,
    error,
    start,
    togglePlayPause,
    stop,
    nextParagraph,
    setSpeed,
  };
}
