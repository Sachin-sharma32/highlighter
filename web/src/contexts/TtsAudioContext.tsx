import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  useAction,
  useConvex,
  useConvexAuth,
  useMutation,
  useQuery,
} from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { extractNoteSpeechBlocks } from "@/lib/noteParagraphs";
import {
  buildCleanBookChapterHtml,
  buildSpeechQueue,
  extractBookSpeechData,
  type BookWordBookmarkMeta,
  type FlatSpeechChunk,
} from "@/lib/tts/bookSpeech";
import {
  clearNoteResumePosition,
  readNoteResumeMap,
  saveNoteResumePosition,
  type NoteTtsResumeMap,
} from "@/lib/tts/resumeStore";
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
  shouldUseDeviceSpeechFallback,
  speakChunkWithDeviceSpeech,
  supportsDeviceSpeech,
} from "@/lib/tts/deviceSpeech";
import { isDesktopApp, synthesizeLocalTts } from "@/lib/desktop";
import {
  LOCAL_TTS_PREFS_EVENT,
  readLocalTtsPrefs,
  type LocalTtsPrefs,
} from "@/lib/localTtsStore";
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
  type ChunkDomMap,
} from "@/lib/tts/wordHighlight";
import { getOffsetsFromRange } from "@/lib/bookHighlights";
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

export type TtsNoteSource = {
  kind: "note";
  noteId: Id<"notes">;
  title: string;
  route: string;
};

export type TtsBookSource = {
  kind: "book";
  bookId: Id<"books">;
  bookTitle: string;
  bookAuthor?: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  route: string;
};

export type TtsSource = TtsNoteSource | TtsBookSource;

export function getTtsSourceKey(source: TtsSource | null): string | null {
  if (!source) return null;
  if (source.kind === "note") return `note:${source.noteId}`;
  return `book:${source.bookId}:${source.chapterIndex}`;
}

export type TtsViewAttachment = {
  key: string;
  getRoot: () => HTMLElement | null;
  onWordRange?: (range: Range) => void;
  getPageHint?: () => number | undefined;
  getScrollPct?: () => number | undefined;
  onChapterAdvance?: (nextChapterIndex: number) => void;
};

type SpokenBookWord = {
  bookId: Id<"books">;
  chapterIndex: number;
  chapterTitle: string;
  wordText: string;
  snippet: string;
  startOffset: number;
  endOffset: number;
  scrollPct: number;
  pageHint?: number;
};

export type PlayNoteParams = {
  noteId: Id<"notes">;
  title: string;
  content: string;
  route: string;
  startParagraph?: number;
  startChunk?: number;
  seekWordIdx?: number;
};

export type PlayBookChapterParams = {
  bookId: Id<"books">;
  bookTitle: string;
  bookAuthor?: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterCount: number;
  fullChapterHtml: string;
  startParagraph?: number;
  startChunk?: number;
  seekWordIdx?: number;
};

export type PlayBookFromRangeParams = Omit<
  PlayBookChapterParams,
  "startParagraph" | "startChunk" | "seekWordIdx"
> & {
  root: HTMLElement;
  targetRange: Range;
};

export type TtsJumpRequest = {
  bookId: Id<"books">;
  chapterIndex: number;
  seq: number;
};

type TtsConfigResult = ReturnType<typeof useQuery<typeof api.tts.getConfig>>;

export type TtsAudioContextValue = {
  source: TtsSource | null;
  status: TtsStatus;
  paragraphIndex: number;
  paragraphCount: number;
  chunkIndex: number;
  loadProgress: number | null;
  speed: number;
  backend: KokoroBackend | null;
  error: string | null;
  isReadingTitle: boolean;
  activeProvider: ActiveTtsProvider;
  ttsConfig: TtsConfigResult;
  noteResumeMap: NoteTtsResumeMap;
  jumpRequest: TtsJumpRequest | null;
  isSourceVisible: boolean;
  playNote: (params: PlayNoteParams) => Promise<void>;
  playBookChapter: (params: PlayBookChapterParams) => Promise<void>;
  playBookFromRange: (params: PlayBookFromRangeParams) => Promise<number>;
  togglePlayPause: () => void;
  pause: () => void;
  stop: () => void;
  prevParagraph: () => void;
  nextParagraph: () => void;
  setSpeed: (speed: number) => void;
  registerView: (attachment: TtsViewAttachment) => void;
  unregisterView: (key: string, attachment: TtsViewAttachment) => void;
  refreshViewDomMaps: (key: string) => void;
  focusCurrentWord: () => void;
  requestJumpToActiveBook: () => void;
  clearJumpRequest: (seq: number) => void;
  clearLastSpokenBookWord: (bookId: Id<"books">) => void;
  updateNoteSourceTitle: (noteId: Id<"notes">, title: string) => void;
  stopIfSourceMatches: (match: {
    kind: "note" | "book";
    ids: string[];
  }) => void;
  clearNoteResume: (noteId: string) => void;
};

const TtsAudioContext = createContext<TtsAudioContextValue | null>(null);

export function TtsAudioProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useConvexAuth();
  const convex = useConvex();

  const [source, setSource] = useState<TtsSource | null>(null);
  const [status, setStatus] = useState<TtsStatus>("idle");
  const [paragraphIndex, setParagraphIndex] = useState(0);
  const [paragraphCount, setParagraphCount] = useState(0);
  const [chunkIndex, setChunkIndex] = useState(0);
  const [loadProgress, setLoadProgress] = useState<number | null>(null);
  const [speed, setSpeedState] = useState<number>(readSavedSpeed);
  const [backend, setBackend] = useState<KokoroBackend | null>(
    getKokoroBackend,
  );
  const [error, setError] = useState<string | null>(null);
  const [isReadingTitle, setIsReadingTitle] = useState(false);
  const [activeProvider, setActiveProvider] =
    useState<ActiveTtsProvider>("kokoro");
  const [localTtsPrefs, setLocalTtsPrefs] = useState<LocalTtsPrefs>(() =>
    readLocalTtsPrefs(),
  );
  const [noteResumeMap, setNoteResumeMap] =
    useState<NoteTtsResumeMap>(readNoteResumeMap);
  const [jumpRequest, setJumpRequest] = useState<TtsJumpRequest | null>(null);
  const [isSourceVisible, setIsSourceVisible] = useState(false);

  const ttsConfig = useQuery(api.tts.getConfig, isAuthenticated ? {} : "skip");
  const synthesizeCloud = useAction(api.tts.synthesize);
  const updateBookProgress = useMutation(api.books.updateProgress);
  const updateBookTtsProgress = useMutation(api.books.updateTtsProgress);
  const clearBookTtsProgress = useMutation(api.books.clearTtsProgress);
  const setBookBookmark = useMutation(api.books.setBookmark);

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

  const sourceRef = useRef<TtsSource | null>(null);
  const statusRef = useRef<TtsStatus>("idle");
  const paragraphIndexRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const deviceSpeechCancelRef = useRef<(() => void) | null>(null);
  const usingDeviceSpeechRef = useRef(false);
  const deviceSpeechWordIdxRef = useRef(0);
  const sessionIdRef = useRef(0);
  const chunksRef = useRef<FlatSpeechChunk[]>([]);
  const chunkDomMapsRef = useRef<ChunkDomMap[]>([]);
  const mappedRootRef = useRef<HTMLElement | null>(null);
  const bookWordBookmarksRef = useRef<
    Array<Array<BookWordBookmarkMeta | null>>
  >([]);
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
  const attachmentsRef = useRef<Map<string, TtsViewAttachment>>(new Map());
  const lastSpokenBookWordRef = useRef<SpokenBookWord | null>(null);
  const audioSpokenSinceManualBookmarkRef = useRef(false);
  const ttsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bgProgressSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const jumpSeqRef = useRef(0);

  const playFromChunkRef = useRef<
    (chunkIdx: number, sessionId: number, seekWordIdx?: number) => Promise<void>
  >(async () => {});

  const syncSourceVisibility = useCallback(() => {
    const key = getTtsSourceKey(sourceRef.current);
    setIsSourceVisible(Boolean(key && attachmentsRef.current.has(key)));
  }, []);

  const updateStatus = useCallback((next: TtsStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  useEffect(() => {
    sourceRef.current = source;
    syncSourceVisibility();
  }, [source, syncSourceVisibility]);
  useEffect(() => {
    paragraphIndexRef.current = paragraphIndex;
  }, [paragraphIndex]);

  useEffect(() => {
    const onLocalTtsPrefs = (e: Event) => {
      const detail = (e as CustomEvent<LocalTtsPrefs>).detail;
      setLocalTtsPrefs(detail ?? readLocalTtsPrefs());
      fallbackNotifiedRef.current = false;
    };
    window.addEventListener(LOCAL_TTS_PREFS_EVENT, onLocalTtsPrefs);
    return () =>
      window.removeEventListener(LOCAL_TTS_PREFS_EVENT, onLocalTtsPrefs);
  }, []);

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

  const cancelDeviceSpeech = useCallback(() => {
    if (deviceSpeechCancelRef.current) {
      deviceSpeechCancelRef.current();
      deviceSpeechCancelRef.current = null;
    }
  }, []);

  const clearPersistTimers = useCallback(() => {
    if (ttsSaveTimerRef.current) {
      clearTimeout(ttsSaveTimerRef.current);
      ttsSaveTimerRef.current = null;
    }
    if (bgProgressSaveTimerRef.current) {
      clearTimeout(bgProgressSaveTimerRef.current);
      bgProgressSaveTimerRef.current = null;
    }
  }, []);

  const getActiveAttachment = useCallback((): TtsViewAttachment | null => {
    const key = getTtsSourceKey(sourceRef.current);
    if (!key) return null;
    return attachmentsRef.current.get(key) ?? null;
  }, []);

  const ensureDomMapsForAttachment = useCallback(
    (attachment: TtsViewAttachment | null): ChunkDomMap[] => {
      if (!attachment || chunksRef.current.length === 0) {
        mappedRootRef.current = null;
        return [];
      }
      const root = attachment.getRoot();
      if (!root || !root.isConnected) {
        mappedRootRef.current = null;
        return [];
      }
      if (
        mappedRootRef.current !== root ||
        chunkDomMapsRef.current.length !== chunksRef.current.length
      ) {
        chunkDomMapsRef.current = buildChunkDomMaps(root, chunksRef.current);
        mappedRootRef.current = root;
      }
      return chunkDomMapsRef.current;
    },
    [],
  );

  const resolveCurrentBookWord = useCallback((): SpokenBookWord | null => {
    const src = sourceRef.current;
    if (!src || src.kind !== "book") return null;
    if (!audioSpokenSinceManualBookmarkRef.current) return null;

    const chunkIdx = currentChunkIdxRef.current;
    const chunkWords = bookWordBookmarksRef.current[chunkIdx];
    const audio = audioRef.current;
    const timings = activeTimingsRef.current;

    let wordIdx = lastHighlightedWordRef.current;
    if (audio && timings.length > 0) {
      const activeIdx = findActiveWordIndex(timings, audio.currentTime);
      if (activeIdx !== -1) wordIdx = activeIdx;
    }
    if (wordIdx < 0) wordIdx = 0;

    let meta = chunkWords?.[wordIdx] ?? null;
    if (!meta && chunkWords) {
      meta = chunkWords.find((w) => w !== null) ?? null;
    }

    if (meta) {
      const attachment = getActiveAttachment();
      const pageHint = attachment?.getPageHint?.();
      const scrollPct = attachment?.getScrollPct?.() ?? meta.scrollPct;
      const resolved: SpokenBookWord = {
        bookId: src.bookId,
        chapterIndex: src.chapterIndex,
        chapterTitle: src.chapterTitle,
        wordText: meta.wordText,
        snippet: meta.snippet,
        startOffset: meta.startOffset,
        endOffset: meta.endOffset,
        scrollPct,
        pageHint,
      };
      lastSpokenBookWordRef.current = resolved;
      return resolved;
    }

    if (lastSpokenBookWordRef.current?.bookId === src.bookId) {
      return lastSpokenBookWordRef.current;
    }
    return null;
  }, [getActiveAttachment]);

  const lastTtsFlushAtRef = useRef<number>(0);
  const lastSavedTtsKeyRef = useRef<string>("");
  const lastProgressFlushAtRef = useRef<number>(0);
  const lastSavedProgressKeyRef = useRef<string>("");

  const persistBookTtsPosition = useCallback(
    (
      bookId: Id<"books">,
      chIdx: number,
      paraIdx: number,
      chunkIdx: number,
      immediate = false,
    ) => {
      const key = `${bookId}:${chIdx}:${paraIdx}:${chunkIdx}`;
      if (ttsSaveTimerRef.current) {
        clearTimeout(ttsSaveTimerRef.current);
        ttsSaveTimerRef.current = null;
      }
      if (lastSavedTtsKeyRef.current === key) return;

      const run = () => {
        if (lastSavedTtsKeyRef.current === key) return;
        lastSavedTtsKeyRef.current = key;
        lastTtsFlushAtRef.current = Date.now();
        void updateBookTtsProgress({
          id: bookId,
          chapterIndex: chIdx,
          paragraphIndex: paraIdx,
          chunkIndex: chunkIdx,
        }).catch(() => {
          lastSavedTtsKeyRef.current = "";
        });
      };

      // Flush immediately on pause/chapter-change/unload; while actively
      // listening, throttle Convex writes to at most once per 30s so every
      // spoken sentence doesn't trigger reactive re-queries on `books`.
      const BOOK_TTS_SYNC_INTERVAL_MS = 30_000;
      const elapsed = Date.now() - lastTtsFlushAtRef.current;
      if (immediate || elapsed >= BOOK_TTS_SYNC_INTERVAL_MS) {
        run();
      } else {
        ttsSaveTimerRef.current = setTimeout(
          run,
          BOOK_TTS_SYNC_INTERVAL_MS - elapsed,
        );
      }
    },
    [updateBookTtsProgress],
  );

  const persistBookReadingProgress = useCallback(
    (
      bookId: Id<"books">,
      chIdx: number,
      scrollPct: number,
      immediate = false,
    ) => {
      if (bgProgressSaveTimerRef.current) {
        clearTimeout(bgProgressSaveTimerRef.current);
        bgProgressSaveTimerRef.current = null;
      }
      const clamped = Math.max(0, Math.min(1, scrollPct));
      const key = `${bookId}:${chIdx}:${Math.round(clamped * 1000)}`;
      if (lastSavedProgressKeyRef.current === key) return;

      const run = () => {
        if (lastSavedProgressKeyRef.current === key) return;
        lastSavedProgressKeyRef.current = key;
        lastProgressFlushAtRef.current = Date.now();
        void updateBookProgress({
          id: bookId,
          currentChapter: chIdx,
          currentScrollPct: clamped,
        }).catch(() => {
          lastSavedProgressKeyRef.current = "";
        });
      };

      const BOOK_PROGRESS_SYNC_INTERVAL_MS = 30_000;
      const elapsed = Date.now() - lastProgressFlushAtRef.current;
      if (immediate || elapsed >= BOOK_PROGRESS_SYNC_INTERVAL_MS) {
        run();
      } else {
        bgProgressSaveTimerRef.current = setTimeout(
          run,
          BOOK_PROGRESS_SYNC_INTERVAL_MS - elapsed,
        );
      }
    },
    [updateBookProgress],
  );

  const persistBookAutoBookmark = useCallback(
    (spoken: SpokenBookWord | null) => {
      if (!spoken) return;
      void setBookBookmark({
        id: spoken.bookId,
        chapterIndex: spoken.chapterIndex,
        chapterTitle: spoken.chapterTitle,
        wordText: spoken.wordText,
        snippet: spoken.snippet,
        startOffset: spoken.startOffset,
        endOffset: spoken.endOffset,
        pageHint: spoken.pageHint,
      }).catch(() => {
        // Ignore transient/archived errors.
      });
    },
    [setBookBookmark],
  );

  const persistCurrentCheckpoint = useCallback(
    (opts?: { includeBookmark?: boolean; includeProgress?: boolean }) => {
      const src = sourceRef.current;
      const st = statusRef.current;
      if (!src || st === "idle") return;

      if (src.kind === "book") {
        persistBookTtsPosition(
          src.bookId,
          src.chapterIndex,
          paragraphIndexRef.current,
          currentChunkIdxRef.current,
          true,
        );
        const spoken = resolveCurrentBookWord();
        if (opts?.includeBookmark !== false && spoken) {
          persistBookAutoBookmark(spoken);
        }
        if (opts?.includeProgress !== false) {
          const attachment = getActiveAttachment();
          const scrollPct =
            attachment?.getScrollPct?.() ?? spoken?.scrollPct ?? 0;
          persistBookReadingProgress(
            src.bookId,
            src.chapterIndex,
            scrollPct,
            true,
          );
        }
      } else if (src.kind === "note") {
        setNoteResumeMap((prev) =>
          saveNoteResumePosition(
            prev,
            src.noteId,
            paragraphIndexRef.current,
            currentChunkIdxRef.current,
          ),
        );
      }
    },
    [
      getActiveAttachment,
      persistBookAutoBookmark,
      persistBookReadingProgress,
      persistBookTtsPosition,
      resolveCurrentBookWord,
    ],
  );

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
        if (audio && timings.length > 0) {
          const wordIdx = findActiveWordIndex(timings, audio.currentTime);
          if (wordIdx !== -1 && wordIdx !== lastHighlightedWordRef.current) {
            lastHighlightedWordRef.current = wordIdx;
            audioSpokenSinceManualBookmarkRef.current = true;

            const attachment = getActiveAttachment();
            const src = sourceRef.current;

            if (attachment) {
              const maps = ensureDomMapsForAttachment(attachment);
              const domMap = maps[chunkIdx];
              applyTtsHighlight(domMap, wordIdx, {
                scroll: !attachment.onWordRange,
                onWordRange: (range) => {
                  const root = attachment.getRoot();
                  if (src?.kind === "book" && root) {
                    const info = getOffsetsFromRange(root, range);
                    if (info) {
                      const meta =
                        bookWordBookmarksRef.current[chunkIdx]?.[wordIdx];
                      lastSpokenBookWordRef.current = {
                        bookId: src.bookId,
                        chapterIndex: src.chapterIndex,
                        chapterTitle: src.chapterTitle,
                        ...info,
                        scrollPct:
                          attachment.getScrollPct?.() ?? meta?.scrollPct ?? 0,
                        pageHint: attachment.getPageHint?.(),
                      };
                    }
                  }
                  attachment.onWordRange?.(range);
                },
              });
            } else {
              // No matching view is currently mounted; keep DOM clean while
              // still tracking exact book word position in the background.
              clearTtsHighlight();
              if (src?.kind === "book") {
                const meta = bookWordBookmarksRef.current[chunkIdx]?.[wordIdx];
                if (meta) {
                  lastSpokenBookWordRef.current = {
                    bookId: src.bookId,
                    chapterIndex: src.chapterIndex,
                    chapterTitle: src.chapterTitle,
                    wordText: meta.wordText,
                    snippet: meta.snippet,
                    startOffset: meta.startOffset,
                    endOffset: meta.endOffset,
                    scrollPct: meta.scrollPct,
                  };
                }
              }
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [cancelRaf, ensureDomMapsForAttachment, getActiveAttachment],
  );

  const googleVoice = ttsConfig?.google.voice ?? "";
  const azureVoice = ttsConfig?.azure.voice ?? "";
  const useDesktopLocalOverride = isDesktopApp() && localTtsPrefs.overrideCloud;

  const cacheKeyFor = useCallback(
    (text: string) => {
      if (useDesktopLocalOverride) {
        if (localTtsPrefs.activeModelId === "kokoro-82m") {
          return `kokoro:${localTtsPrefs.kokoroVoice}:${text}`;
        }
        return `local:${localTtsPrefs.activeModelId}:${localTtsPrefs.orpheusVoice}:${localTtsPrefs.f5RefAudioPath}:${text}`;
      }
      if (preferredEngine === "kokoro" || !canTryCloud) {
        return `kokoro:${localTtsPrefs.kokoroVoice}:${text}`;
      }
      return `${preferredEngine}:${googleVoice}:${azureVoice}:${text}`;
    },
    [
      azureVoice,
      canTryCloud,
      googleVoice,
      localTtsPrefs.activeModelId,
      localTtsPrefs.f5RefAudioPath,
      localTtsPrefs.kokoroVoice,
      localTtsPrefs.orpheusVoice,
      preferredEngine,
      useDesktopLocalOverride,
    ],
  );

  const getOrSynthesize = useCallback(
    (text: string, sessionId?: number): Promise<Blob> => {
      const key = cacheKeyFor(text);
      const cached = blobCacheRef.current.get(key);
      if (cached) {
        blobCacheRef.current.delete(key);
        blobCacheRef.current.set(key, cached);
        return Promise.resolve(cached);
      }

      const existing = inflightRef.current.get(key);
      if (existing) return existing;

      const synthPromise = (async (): Promise<Blob> => {
        if (
          useDesktopLocalOverride &&
          localTtsPrefs.activeModelId !== "kokoro-82m"
        ) {
          try {
            const res = await synthesizeLocalTts({
              modelId: localTtsPrefs.activeModelId,
              text,
              voice:
                localTtsPrefs.activeModelId === "f5-tts"
                  ? undefined
                  : localTtsPrefs.orpheusVoice,
              refAudioPath:
                localTtsPrefs.activeModelId === "f5-tts"
                  ? localTtsPrefs.f5RefAudioPath || undefined
                  : undefined,
              refText:
                localTtsPrefs.activeModelId === "f5-tts"
                  ? localTtsPrefs.f5RefText || undefined
                  : undefined,
            });
            providerCacheRef.current.set(
              key,
              localTtsPrefs.activeModelId === "f5-tts" ? "f5-tts" : "orpheus",
            );
            return base64ToBlob(res.audioBase64, res.mimeType || "audio/wav");
          } catch (err) {
            if (!fallbackNotifiedRef.current) {
              fallbackNotifiedRef.current = true;
              toast.info(
                err instanceof Error
                  ? `${err.message} Falling back to Kokoro.`
                  : "Local model unavailable — falling back to Kokoro.",
              );
            }
          }
        }

        if (!useDesktopLocalOverride && canTryCloud) {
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
            updateStatus("loading-model");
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
        return synthesizeChunk(text, localTtsPrefs.kokoroVoice);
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
    [
      cacheKeyFor,
      canTryCloud,
      localTtsPrefs.activeModelId,
      localTtsPrefs.f5RefAudioPath,
      localTtsPrefs.f5RefText,
      localTtsPrefs.kokoroVoice,
      localTtsPrefs.orpheusVoice,
      preferredEngine,
      synthesizeCloud,
      updateStatus,
      useDesktopLocalOverride,
    ],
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

  const resetPlaybackState = useCallback(() => {
    sessionIdRef.current += 1;
    isPlayingRef.current = false;
    cancelRaf();
    cancelDeviceSpeech();
    usingDeviceSpeechRef.current = false;
    deviceSpeechWordIdxRef.current = 0;
    clearPersistTimers();
    clearTtsHighlight();
    activeTimingsRef.current = [];
    lastHighlightedWordRef.current = -1;
    chunksRef.current = [];
    chunkDomMapsRef.current = [];
    mappedRootRef.current = null;
    bookWordBookmarksRef.current = [];
    paragraphStartRef.current = [];
    currentChunkIdxRef.current = 0;
    lastSpokenBookWordRef.current = null;
    audioSpokenSinceManualBookmarkRef.current = false;
    setIsReadingTitle(false);
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    revokeActiveUrl();
    sourceRef.current = null;
    setSource(null);
    updateStatus("idle");
    setParagraphIndex(0);
    setParagraphCount(0);
    setChunkIndex(0);
    setLoadProgress(null);
    setError(null);
  }, [
    cancelDeviceSpeech,
    cancelRaf,
    clearPersistTimers,
    revokeActiveUrl,
    updateStatus,
  ]);

  const stop = useCallback(() => {
    const src = sourceRef.current;
    if (src?.kind === "book") {
      // If the book isn't open on screen, preserve the listener's bookmark &
      // reading progress up to the last spoken word before stopping!
      const isAttached = Boolean(getActiveAttachment());
      if (!isAttached) {
        const spoken = resolveCurrentBookWord();
        if (spoken) {
          persistBookAutoBookmark(spoken);
          persistBookReadingProgress(
            src.bookId,
            src.chapterIndex,
            spoken.scrollPct,
            true,
          );
        }
      }
      lastSavedTtsKeyRef.current = "";
      lastTtsFlushAtRef.current = 0;
      void clearBookTtsProgress({ id: src.bookId }).catch(() => {
        // Ignore transient/archived errors.
      });
    } else if (src?.kind === "note") {
      setNoteResumeMap((prev) => clearNoteResumePosition(prev, src.noteId));
    }
    resetPlaybackState();
  }, [
    clearBookTtsProgress,
    getActiveAttachment,
    persistBookAutoBookmark,
    persistBookReadingProgress,
    resetPlaybackState,
    resolveCurrentBookWord,
  ]);

  const applySpeedToAudio = useCallback((nextSpeed: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = nextSpeed;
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

  const advanceBookToNextChapter = useCallback(
    async (bookSource: TtsBookSource, sessionId: number) => {
      const originAttachment = attachmentsRef.current.get(
        `book:${bookSource.bookId}:${bookSource.chapterIndex}`,
      );
      let nextIdx = bookSource.chapterIndex + 1;
      while (nextIdx < bookSource.chapterCount) {
        if (sessionIdRef.current !== sessionId) return;

        let chapterDoc: {
          index: number;
          title: string;
          html: string;
          plainText: string;
        } | null;
        try {
          chapterDoc = await convex.query(api.books.getChapter, {
            bookId: bookSource.bookId,
            index: nextIdx,
          });
        } catch {
          chapterDoc = null;
        }
        if (sessionIdRef.current !== sessionId) return;
        if (!chapterDoc) {
          resetPlaybackState();
          return;
        }

        const fullHtml = buildCleanBookChapterHtml(
          chapterDoc.html,
          chapterDoc.title,
        );
        const speechData = extractBookSpeechData(fullHtml);
        if (speechData.chunks.length === 0) {
          nextIdx += 1;
          continue;
        }

        // Notify mounted BookReader if it was viewing the chapter that just finished.
        originAttachment?.onChapterAdvance?.(nextIdx);

        const nextSource: TtsBookSource = {
          ...bookSource,
          chapterIndex: nextIdx,
          chapterTitle: chapterDoc.title,
        };
        sourceRef.current = nextSource;
        setSource(nextSource);

        chunksRef.current = speechData.chunks;
        paragraphStartRef.current = speechData.paragraphStartIndex;
        bookWordBookmarksRef.current = speechData.wordBookmarks;
        chunkDomMapsRef.current = [];
        mappedRootRef.current = null;
        setParagraphCount(speechData.blocks.length);
        setParagraphIndex(0);
        setChunkIndex(0);
        setError(null);

        persistBookReadingProgress(bookSource.bookId, nextIdx, 0, true);
        persistBookTtsPosition(bookSource.bookId, nextIdx, 0, 0, true);

        await playFromChunkRef.current(0, sessionId);
        return;
      }

      // Finished the final chapter of the book!
      if (sessionIdRef.current !== sessionId) return;
      persistBookReadingProgress(
        bookSource.bookId,
        Math.max(0, bookSource.chapterCount - 1),
        1,
        true,
      );
      lastSavedTtsKeyRef.current = "";
      lastTtsFlushAtRef.current = 0;
      void clearBookTtsProgress({ id: bookSource.bookId }).catch(() => {});
      const finishedTitle = bookSource.bookTitle;
      resetPlaybackState();
      toast.success(`Finished listening to “${finishedTitle}”`);
    },
    [
      clearBookTtsProgress,
      convex,
      persistBookReadingProgress,
      persistBookTtsPosition,
      resetPlaybackState,
    ],
  );

  const playFromChunk = useCallback(
    async (chunkIdx: number, sessionId: number, seekWordIdx?: number) => {
      const chunks = chunksRef.current;
      if (sessionIdRef.current !== sessionId) return;

      if (chunkIdx < 0 || chunkIdx >= chunks.length) {
        const src = sourceRef.current;
        if (src?.kind === "book") {
          await advanceBookToNextChapter(src, sessionId);
        } else if (src?.kind === "note") {
          setNoteResumeMap((prev) => clearNoteResumePosition(prev, src.noteId));
          resetPlaybackState();
        } else {
          resetPlaybackState();
        }
        return;
      }

      cancelRaf();
      cancelDeviceSpeech();
      currentChunkIdxRef.current = chunkIdx;
      setChunkIndex(chunkIdx);
      const chunk = chunks[chunkIdx];
      paragraphIndexRef.current = chunk.paragraphIndex;
      setParagraphIndex(chunk.paragraphIndex);
      setIsReadingTitle(chunk.source === "title");
      setError(null);

      const src = sourceRef.current;
      if (src?.kind === "book") {
        audioSpokenSinceManualBookmarkRef.current = true;
        persistBookTtsPosition(
          src.bookId,
          src.chapterIndex,
          chunk.paragraphIndex,
          chunkIdx,
        );
        // Keep book reading progress synced even when BookReader is closed.
        const meta =
          bookWordBookmarksRef.current[chunkIdx]?.[seekWordIdx ?? 0] ??
          bookWordBookmarksRef.current[chunkIdx]?.find((w) => w !== null) ??
          null;
        if (meta) {
          const attachment = getActiveAttachment();
          const scrollPct = attachment?.getScrollPct?.() ?? meta.scrollPct;
          lastSpokenBookWordRef.current = {
            bookId: src.bookId,
            chapterIndex: src.chapterIndex,
            chapterTitle: src.chapterTitle,
            wordText: meta.wordText,
            snippet: meta.snippet,
            startOffset: meta.startOffset,
            endOffset: meta.endOffset,
            scrollPct,
            pageHint: attachment?.getPageHint?.(),
          };
          if (!attachment) {
            persistBookReadingProgress(src.bookId, src.chapterIndex, scrollPct);
          }
        }
      }

      if (chunk.source !== "body" || chunk.skipHighlight) {
        clearTtsHighlight();
      }

      const playViaDeviceSpeech = () => {
        usingDeviceSpeechRef.current = true;
        deviceSpeechWordIdxRef.current = seekWordIdx ?? 0;
        lastHighlightedWordRef.current = -1;
        setActiveProvider("device");
        isPlayingRef.current = true;
        updateStatus("playing");

        deviceSpeechCancelRef.current = speakChunkWithDeviceSpeech({
          text: chunk.text,
          speed: speedRef.current,
          startWordIdx: seekWordIdx ?? 0,
          onStart: () => {
            if (sessionIdRef.current !== sessionId) return;
            isPlayingRef.current = true;
            updateStatus("playing");
          },
          onWord: (wordIdx) => {
            if (sessionIdRef.current !== sessionId || !isPlayingRef.current) {
              return;
            }
            deviceSpeechWordIdxRef.current = wordIdx;
            if (chunk.source !== "body" || chunk.skipHighlight) return;
            if (wordIdx === lastHighlightedWordRef.current) return;
            lastHighlightedWordRef.current = wordIdx;
            audioSpokenSinceManualBookmarkRef.current = true;

            const attachment = getActiveAttachment();
            const currentSrc = sourceRef.current;
            if (attachment) {
              const maps = ensureDomMapsForAttachment(attachment);
              const domMap = maps[chunkIdx];
              applyTtsHighlight(domMap, wordIdx, {
                scroll: !attachment.onWordRange,
                onWordRange: (range) => {
                  const root = attachment.getRoot();
                  if (currentSrc?.kind === "book" && root) {
                    const info = getOffsetsFromRange(root, range);
                    if (info) {
                      const meta =
                        bookWordBookmarksRef.current[chunkIdx]?.[wordIdx];
                      lastSpokenBookWordRef.current = {
                        bookId: currentSrc.bookId,
                        chapterIndex: currentSrc.chapterIndex,
                        chapterTitle: currentSrc.chapterTitle,
                        ...info,
                        scrollPct:
                          attachment.getScrollPct?.() ?? meta?.scrollPct ?? 0,
                        pageHint: attachment.getPageHint?.(),
                      };
                    }
                  }
                  attachment.onWordRange?.(range);
                },
              });
            } else if (currentSrc?.kind === "book") {
              clearTtsHighlight();
              const meta = bookWordBookmarksRef.current[chunkIdx]?.[wordIdx];
              if (meta) {
                lastSpokenBookWordRef.current = {
                  bookId: currentSrc.bookId,
                  chapterIndex: currentSrc.chapterIndex,
                  chapterTitle: currentSrc.chapterTitle,
                  wordText: meta.wordText,
                  snippet: meta.snippet,
                  startOffset: meta.startOffset,
                  endOffset: meta.endOffset,
                  scrollPct: meta.scrollPct,
                };
              }
            }
          },
          onEnd: () => {
            if (sessionIdRef.current !== sessionId) return;
            deviceSpeechCancelRef.current = null;
            void playFromChunkRef.current(chunkIdx + 1, sessionId);
          },
          onError: (msg) => {
            if (sessionIdRef.current !== sessionId) return;
            deviceSpeechCancelRef.current = null;
            isPlayingRef.current = false;
            clearTtsHighlight();
            setIsReadingTitle(false);
            updateStatus("error");
            setError(msg);
          },
        });
      };

      // On iOS Safari / iPadOS PWA without an active cloud voice, use Apple's
      // native on-device speech synthesis instead of loading the heavy Kokoro
      // ONNX runtime (which hits Safari's WebContent Jetsam RAM cap and crashes
      // the tab with "A problem repeatedly occurred").
      if (
        shouldUseDeviceSpeechFallback() &&
        !canTryCloud &&
        !useDesktopLocalOverride
      ) {
        playViaDeviceSpeech();
        return;
      }

      usingDeviceSpeechRef.current = false;

      if (!blobCacheRef.current.has(cacheKeyFor(chunk.text))) {
        updateStatus("synthesizing");
      }

      let blob: Blob;
      try {
        blob = await getOrSynthesize(chunk.text, sessionId);
      } catch (err) {
        if (sessionIdRef.current !== sessionId) return;
        // Graceful fallback to built-in device speech if Kokoro / local worker fails.
        if (supportsDeviceSpeech()) {
          if (!fallbackNotifiedRef.current) {
            fallbackNotifiedRef.current = true;
            toast.info(
              "Switched to built-in device voice for smooth playback.",
            );
          }
          playViaDeviceSpeech();
          return;
        }
        clearTtsHighlight();
        setIsReadingTitle(false);
        updateStatus("error");
        setError(
          err instanceof Error ? err.message : "Could not generate audio.",
        );
        return;
      }

      if (sessionIdRef.current !== sessionId) return;
      setActiveProvider(
        providerCacheRef.current.get(cacheKeyFor(chunk.text)) ?? "kokoro",
      );

      const timings = await getOrComputeTimings(chunk.text, blob);
      if (sessionIdRef.current !== sessionId) return;
      activeTimingsRef.current = timings;

      // Prefetch the next chunk while current chunk plays.
      const nextChunk = chunks[chunkIdx + 1];
      if (nextChunk) {
        void getOrSynthesize(nextChunk.text, sessionId)
          .then((nextBlob) => getOrComputeTimings(nextChunk.text, nextBlob))
          .catch(() => {
            // Prefetch errors surface if/when we advance to that chunk.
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
        void playFromChunkRef.current(chunkIdx + 1, sessionId);
      };
      audio.onerror = () => {
        if (sessionIdRef.current !== sessionId) return;
        cancelRaf();
        clearTtsHighlight();
        setIsReadingTitle(false);
        updateStatus("error");
        setError("Playback failed for this section.");
      };

      try {
        await audio.play();
        if (sessionIdRef.current !== sessionId) return;
        isPlayingRef.current = true;
        updateStatus("playing");
        startHighlightLoop(chunkIdx, sessionId);
      } catch (err) {
        if (sessionIdRef.current !== sessionId) return;
        cancelRaf();
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          updateStatus("paused");
        } else {
          clearTtsHighlight();
          setIsReadingTitle(false);
          updateStatus("error");
          setError(
            err instanceof Error ? err.message : "Audio playback blocked.",
          );
        }
      }
    },
    [
      advanceBookToNextChapter,
      applySpeedToAudio,
      cacheKeyFor,
      canTryCloud,
      cancelDeviceSpeech,
      cancelRaf,
      ensureDomMapsForAttachment,
      getActiveAttachment,
      getOrComputeTimings,
      getOrSynthesize,
      persistBookReadingProgress,
      persistBookTtsPosition,
      resetPlaybackState,
      revokeActiveUrl,
      startHighlightLoop,
      updateStatus,
      useDesktopLocalOverride,
    ],
  );

  useEffect(() => {
    playFromChunkRef.current = playFromChunk;
  }, [playFromChunk]);

  const startPreparedQueue = useCallback(
    async ({
      nextSource,
      chunks,
      paragraphStartIndex,
      paragraphCount: nextParagraphCount,
      wordBookmarks,
      startParagraph = 0,
      startChunkOverride,
      seekWordIdx,
    }: {
      nextSource: TtsSource;
      chunks: FlatSpeechChunk[];
      paragraphStartIndex: number[];
      paragraphCount: number;
      wordBookmarks: Array<Array<BookWordBookmarkMeta | null>>;
      startParagraph?: number;
      startChunkOverride?: number;
      seekWordIdx?: number;
    }) => {
      if (chunks.length === 0) return;

      // Gracefully save the previous source's checkpoint/bookmark if switching
      // to a different note or a different book.
      const prev = sourceRef.current;
      const isDifferentItem =
        prev !== null &&
        (prev.kind !== nextSource.kind ||
          (prev.kind === "note" &&
            nextSource.kind === "note" &&
            prev.noteId !== nextSource.noteId) ||
          (prev.kind === "book" &&
            nextSource.kind === "book" &&
            prev.bookId !== nextSource.bookId));
      if (isDifferentItem) {
        persistCurrentCheckpoint({
          includeBookmark: true,
          includeProgress: true,
        });
      }

      const sessionId = ++sessionIdRef.current;
      isPlayingRef.current = false;
      cancelRaf();
      cancelDeviceSpeech();
      clearPersistTimers();
      clearTtsHighlight();
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
      }
      revokeActiveUrl();

      // Synchronously create the shared <audio> element inside the tap/click
      // gesture so mobile Safari allows subsequent async cloud MP3 playback.
      if (!audioRef.current && typeof Audio !== "undefined") {
        const a = new Audio();
        a.setAttribute("playsinline", "true");
        audioRef.current = a;
      }

      sourceRef.current = nextSource;
      setSource(nextSource);
      chunksRef.current = chunks;
      paragraphStartRef.current = paragraphStartIndex;
      bookWordBookmarksRef.current = wordBookmarks;
      chunkDomMapsRef.current = [];
      mappedRootRef.current = null;
      lastSpokenBookWordRef.current = null;
      audioSpokenSinceManualBookmarkRef.current = false;
      fallbackNotifiedRef.current = false;
      setParagraphCount(nextParagraphCount);
      setError(null);

      const safeParagraph = Math.max(
        0,
        Math.min(startParagraph, Math.max(0, nextParagraphCount - 1)),
      );
      const startChunk =
        startChunkOverride !== undefined
          ? Math.max(0, Math.min(chunks.length - 1, startChunkOverride))
          : (paragraphStartIndex[safeParagraph] ?? 0);
      const initialPara = chunks[startChunk]?.paragraphIndex ?? safeParagraph;
      paragraphIndexRef.current = initialPara;
      currentChunkIdxRef.current = startChunk;
      setParagraphIndex(initialPara);
      setChunkIndex(startChunk);
      setIsReadingTitle(chunks[startChunk]?.source === "title");

      // Immediately highlight the clicked word while audio synthesizes/loads.
      const attachment = attachmentsRef.current.get(
        getTtsSourceKey(nextSource) ?? "",
      );
      if (attachment) {
        const maps = ensureDomMapsForAttachment(attachment);
        if (seekWordIdx !== undefined && maps[startChunk]) {
          applyTtsHighlight(maps[startChunk], seekWordIdx, {
            scroll: !attachment.onWordRange,
            onWordRange: attachment.onWordRange,
          });
        }
      }

      const preferIosDeviceSpeech =
        shouldUseDeviceSpeechFallback() &&
        !canTryCloud &&
        !useDesktopLocalOverride;

      if (!preferIosDeviceSpeech && !canTryCloud && !isKokoroLoaded()) {
        updateStatus("loading-model");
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
          if (supportsDeviceSpeech()) {
            if (!fallbackNotifiedRef.current) {
              fallbackNotifiedRef.current = true;
              toast.info(
                "Using built-in device voice for reliable playback on this browser.",
              );
            }
          } else {
            setIsReadingTitle(false);
            updateStatus("error");
            setError(
              err instanceof Error
                ? err.message
                : "Failed to load Kokoro voice model.",
            );
            return;
          }
        }
      }

      if (sessionIdRef.current !== sessionId) return;
      await playFromChunk(startChunk, sessionId, seekWordIdx);
    },
    [
      canTryCloud,
      cancelDeviceSpeech,
      cancelRaf,
      clearPersistTimers,
      ensureDomMapsForAttachment,
      persistCurrentCheckpoint,
      playFromChunk,
      revokeActiveUrl,
      updateStatus,
      useDesktopLocalOverride,
    ],
  );

  const playNote = useCallback(
    async ({
      noteId,
      title,
      content,
      route,
      startParagraph = 0,
      startChunk,
      seekWordIdx,
    }: PlayNoteParams) => {
      const blocks = extractNoteSpeechBlocks(title, content);
      if (blocks.length === 0) return;
      const { chunks, paragraphStartIndex } = buildSpeechQueue(blocks);
      if (chunks.length === 0) return;

      await startPreparedQueue({
        nextSource: {
          kind: "note",
          noteId,
          title: title.trim() || "Untitled note",
          route,
        },
        chunks,
        paragraphStartIndex,
        paragraphCount: blocks.length,
        wordBookmarks: [],
        startParagraph,
        startChunkOverride: startChunk,
        seekWordIdx,
      });
    },
    [startPreparedQueue],
  );

  const playBookChapter = useCallback(
    async ({
      bookId,
      bookTitle,
      bookAuthor,
      chapterIndex,
      chapterTitle,
      chapterCount,
      fullChapterHtml,
      startParagraph = 0,
      startChunk,
      seekWordIdx,
    }: PlayBookChapterParams) => {
      const speechData = extractBookSpeechData(fullChapterHtml);
      if (speechData.chunks.length === 0) return;

      await startPreparedQueue({
        nextSource: {
          kind: "book",
          bookId,
          bookTitle,
          bookAuthor,
          chapterIndex,
          chapterTitle,
          chapterCount,
          route: `/books/${encodeURIComponent(bookId)}`,
        },
        chunks: speechData.chunks,
        paragraphStartIndex: speechData.paragraphStartIndex,
        paragraphCount: speechData.blocks.length,
        wordBookmarks: speechData.wordBookmarks,
        startParagraph,
        startChunkOverride: startChunk,
        seekWordIdx,
      });
    },
    [startPreparedQueue],
  );

  const playBookFromRange = useCallback(
    async ({
      bookId,
      bookTitle,
      bookAuthor,
      chapterIndex,
      chapterTitle,
      chapterCount,
      fullChapterHtml,
      root,
      targetRange,
    }: PlayBookFromRangeParams): Promise<number> => {
      const speechData = extractBookSpeechData(fullChapterHtml);
      if (speechData.chunks.length === 0) return -1;

      const hit = findChunkAndWordForRange(
        root,
        speechData.chunks,
        targetRange,
      );
      if (!hit) return -1;

      await startPreparedQueue({
        nextSource: {
          kind: "book",
          bookId,
          bookTitle,
          bookAuthor,
          chapterIndex,
          chapterTitle,
          chapterCount,
          route: `/books/${encodeURIComponent(bookId)}`,
        },
        chunks: speechData.chunks,
        paragraphStartIndex: speechData.paragraphStartIndex,
        paragraphCount: speechData.blocks.length,
        wordBookmarks: speechData.wordBookmarks,
        startParagraph: 0,
        startChunkOverride: hit.chunkIndex,
        seekWordIdx: hit.wordIndex,
      });
      return hit.chunkIndex;
    },
    [startPreparedQueue],
  );

  const pause = useCallback(() => {
    if (statusRef.current !== "playing") return;
    cancelRaf();
    if (usingDeviceSpeechRef.current) {
      cancelDeviceSpeech();
    } else {
      audioRef.current?.pause();
    }
    isPlayingRef.current = false;
    updateStatus("paused");
    persistCurrentCheckpoint({ includeBookmark: true, includeProgress: true });
  }, [cancelDeviceSpeech, cancelRaf, persistCurrentCheckpoint, updateStatus]);

  const resume = useCallback(() => {
    if (statusRef.current === "error") {
      if (chunksRef.current.length > 0) {
        const sessionId = ++sessionIdRef.current;
        void playFromChunk(currentChunkIdxRef.current, sessionId);
      }
      return;
    }
    if (statusRef.current !== "paused") return;
    if (usingDeviceSpeechRef.current) {
      if (chunksRef.current.length > 0) {
        const sessionId = ++sessionIdRef.current;
        void playFromChunk(
          currentChunkIdxRef.current,
          sessionId,
          deviceSpeechWordIdxRef.current,
        );
      }
      return;
    }
    const audio = audioRef.current;
    if (audio && activeObjectUrlRef.current) {
      applySpeedToAudio(speedRef.current);
      void audio
        .play()
        .then(() => {
          isPlayingRef.current = true;
          updateStatus("playing");
          startHighlightLoop(currentChunkIdxRef.current, sessionIdRef.current);
        })
        .catch(() => {
          void playFromChunk(currentChunkIdxRef.current, sessionIdRef.current);
        });
    } else if (chunksRef.current.length > 0) {
      void playFromChunk(currentChunkIdxRef.current, sessionIdRef.current);
    }
  }, [applySpeedToAudio, playFromChunk, startHighlightLoop, updateStatus]);

  const togglePlayPause = useCallback(() => {
    if (statusRef.current === "playing") {
      pause();
      return;
    }
    if (statusRef.current === "paused" || statusRef.current === "error") {
      resume();
    }
  }, [pause, resume]);

  const prevParagraph = useCallback(() => {
    if (chunksRef.current.length === 0) return;
    const currentChunk = chunksRef.current[currentChunkIdxRef.current];
    const currentPara =
      currentChunk?.paragraphIndex ?? paragraphIndexRef.current;
    const targetPara =
      audioRef.current && audioRef.current.currentTime > 2.5
        ? currentPara
        : Math.max(0, currentPara - 1);
    const targetChunk = paragraphStartRef.current[targetPara];
    if (targetChunk === undefined) return;

    const sessionId = ++sessionIdRef.current;
    cancelRaf();
    cancelDeviceSpeech();
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
    }
    revokeActiveUrl();
    void playFromChunk(targetChunk, sessionId);
  }, [cancelDeviceSpeech, cancelRaf, playFromChunk, revokeActiveUrl]);

  const nextParagraph = useCallback(() => {
    if (chunksRef.current.length === 0) return;
    const currentChunk = chunksRef.current[currentChunkIdxRef.current];
    const nextPara =
      (currentChunk?.paragraphIndex ?? paragraphIndexRef.current) + 1;
    if (nextPara >= paragraphStartRef.current.length) {
      const src = sourceRef.current;
      if (src?.kind === "book" && src.chapterIndex + 1 < src.chapterCount) {
        const sessionId = ++sessionIdRef.current;
        cancelRaf();
        cancelDeviceSpeech();
        if (audioRef.current) {
          audioRef.current.onended = null;
          audioRef.current.onerror = null;
          audioRef.current.pause();
        }
        revokeActiveUrl();
        void advanceBookToNextChapter(src, sessionId);
      }
      return;
    }

    const targetChunk = paragraphStartRef.current[nextPara];
    if (targetChunk === undefined) return;

    const sessionId = ++sessionIdRef.current;
    cancelRaf();
    cancelDeviceSpeech();
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
    }
    revokeActiveUrl();
    void playFromChunk(targetChunk, sessionId);
  }, [
    advanceBookToNextChapter,
    cancelDeviceSpeech,
    cancelRaf,
    playFromChunk,
    revokeActiveUrl,
  ]);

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
      if (
        usingDeviceSpeechRef.current &&
        statusRef.current === "playing" &&
        chunksRef.current.length > 0
      ) {
        const sessionId = ++sessionIdRef.current;
        void playFromChunk(
          currentChunkIdxRef.current,
          sessionId,
          deviceSpeechWordIdxRef.current,
        );
      }
    },
    [applySpeedToAudio, playFromChunk],
  );

  const highlightActiveWordInAttachment = useCallback(
    (attachment: TtsViewAttachment) => {
      const st = statusRef.current;
      if (st !== "playing" && st !== "paused" && st !== "synthesizing") return;
      const chunkIdx = currentChunkIdxRef.current;
      const chunk = chunksRef.current[chunkIdx];
      if (!chunk || chunk.source !== "body" || chunk.skipHighlight) return;

      const maps = ensureDomMapsForAttachment(attachment);
      const domMap = maps[chunkIdx];
      if (!domMap || domMap.words.length === 0) return;

      let wordIdx = lastHighlightedWordRef.current;
      const audio = audioRef.current;
      if (audio && activeTimingsRef.current.length > 0) {
        const activeIdx = findActiveWordIndex(
          activeTimingsRef.current,
          audio.currentTime,
        );
        if (activeIdx !== -1) wordIdx = activeIdx;
      }
      if (wordIdx < 0 || wordIdx >= domMap.words.length) wordIdx = 0;

      applyTtsHighlight(domMap, wordIdx, {
        scroll: !attachment.onWordRange,
        onWordRange: attachment.onWordRange,
      });
    },
    [ensureDomMapsForAttachment],
  );

  const registerView = useCallback(
    (attachment: TtsViewAttachment) => {
      attachmentsRef.current.set(attachment.key, attachment);
      syncSourceVisibility();
      if (attachment.key === getTtsSourceKey(sourceRef.current)) {
        mappedRootRef.current = null;
        highlightActiveWordInAttachment(attachment);
      }
    },
    [highlightActiveWordInAttachment, syncSourceVisibility],
  );

  const unregisterView = useCallback(
    (key: string, attachment: TtsViewAttachment) => {
      if (attachmentsRef.current.get(key) === attachment) {
        attachmentsRef.current.delete(key);
        syncSourceVisibility();
        if (key === getTtsSourceKey(sourceRef.current)) {
          mappedRootRef.current = null;
          clearTtsHighlight();
        }
      }
    },
    [syncSourceVisibility],
  );

  const refreshViewDomMaps = useCallback(
    (key: string) => {
      if (key !== getTtsSourceKey(sourceRef.current)) return;
      const attachment = attachmentsRef.current.get(key);
      if (!attachment) return;
      mappedRootRef.current = null;
      lastHighlightedWordRef.current = -1;
      highlightActiveWordInAttachment(attachment);
    },
    [highlightActiveWordInAttachment],
  );

  const focusCurrentWord = useCallback(() => {
    const attachment = getActiveAttachment();
    if (!attachment) return;
    highlightActiveWordInAttachment(attachment);
  }, [getActiveAttachment, highlightActiveWordInAttachment]);

  const requestJumpToActiveBook = useCallback(() => {
    const src = sourceRef.current;
    if (!src || src.kind !== "book") return;
    jumpSeqRef.current += 1;
    setJumpRequest({
      bookId: src.bookId,
      chapterIndex: src.chapterIndex,
      seq: jumpSeqRef.current,
    });
  }, []);

  const clearJumpRequest = useCallback((seq: number) => {
    setJumpRequest((cur) => (cur && cur.seq === seq ? null : cur));
  }, []);

  const clearLastSpokenBookWord = useCallback((bookId: Id<"books">) => {
    if (lastSpokenBookWordRef.current?.bookId === bookId) {
      lastSpokenBookWordRef.current = null;
    }
    if (
      sourceRef.current?.kind === "book" &&
      sourceRef.current.bookId === bookId
    ) {
      audioSpokenSinceManualBookmarkRef.current = false;
    }
  }, []);

  const updateNoteSourceTitle = useCallback(
    (noteId: Id<"notes">, nextTitle: string) => {
      const clean = nextTitle.trim() || "Untitled note";
      setSource((prev) => {
        if (!prev || prev.kind !== "note" || prev.noteId !== noteId) {
          return prev;
        }
        if (prev.title === clean) return prev;
        const updated = { ...prev, title: clean };
        sourceRef.current = updated;
        return updated;
      });
    },
    [],
  );

  const stopIfSourceMatches = useCallback(
    ({ kind, ids }: { kind: "note" | "book"; ids: string[] }) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      if (kind === "note") {
        setNoteResumeMap((prev) => {
          let next = prev;
          for (const id of ids) {
            next = clearNoteResumePosition(next, id);
          }
          return next;
        });
      }
      const src = sourceRef.current;
      if (!src || src.kind !== kind) return;
      const activeId = src.kind === "note" ? src.noteId : src.bookId;
      if (idSet.has(activeId)) {
        resetPlaybackState();
      }
    },
    [resetPlaybackState],
  );

  const clearNoteResume = useCallback((noteId: string) => {
    setNoteResumeMap((prev) => clearNoteResumePosition(prev, noteId));
  }, []);

  // Stop audio cleanly if the user signs out.
  useEffect(() => {
    if (!isAuthenticated && sourceRef.current !== null) {
      resetPlaybackState();
    }
  }, [isAuthenticated, resetPlaybackState]);

  // Persist active book bookmark/TTS progress or note checkpoint on tab close or hide.
  useEffect(() => {
    const onUnload = () => {
      const st = statusRef.current;
      if (st === "playing" || st === "paused") {
        persistCurrentCheckpoint({
          includeBookmark: true,
          includeProgress: true,
        });
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        onUnload();
      }
    };
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [persistCurrentCheckpoint]);

  // Sync OS / headphone Media Session controls when available.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }
    const ms = navigator.mediaSession;
    if (!source || status === "idle") {
      try {
        ms.metadata = null;
        ms.playbackState = "none";
      } catch {
        // Ignore unsupported browser implementations.
      }
      return;
    }

    try {
      if (typeof MediaMetadata !== "undefined") {
        ms.metadata = new MediaMetadata({
          title:
            source.kind === "book"
              ? `${source.bookTitle} · Ch ${source.chapterIndex + 1}`
              : source.title,
          artist:
            source.kind === "book"
              ? source.bookAuthor || source.chapterTitle
              : "Marginalia Note",
          album: "Marginalia",
        });
      }
      ms.playbackState = status === "playing" ? "playing" : "paused";
      ms.setActionHandler("play", () => resume());
      ms.setActionHandler("pause", () => pause());
      ms.setActionHandler("previoustrack", () => prevParagraph());
      ms.setActionHandler("nexttrack", () => nextParagraph());
      ms.setActionHandler("seekbackward", (details) => {
        const audio = audioRef.current;
        if (!audio) return;
        const delta = details.seekOffset ?? 10;
        audio.currentTime = Math.max(0, audio.currentTime - delta);
      });
      ms.setActionHandler("seekforward", (details) => {
        const audio = audioRef.current;
        if (!audio || !Number.isFinite(audio.duration)) return;
        const delta = details.seekOffset ?? 10;
        audio.currentTime = Math.min(audio.duration, audio.currentTime + delta);
      });
      ms.setActionHandler("stop", () => stop());
    } catch {
      // Ignore partial MediaSession support.
    }

    return () => {
      try {
        ms.setActionHandler("play", null);
        ms.setActionHandler("pause", null);
        ms.setActionHandler("previoustrack", null);
        ms.setActionHandler("nexttrack", null);
        ms.setActionHandler("seekbackward", null);
        ms.setActionHandler("seekforward", null);
        ms.setActionHandler("stop", null);
      } catch {
        // Ignore cleanup errors.
      }
    };
  }, [nextParagraph, pause, prevParagraph, resume, source, status, stop]);

  // Clean up audio element on provider unmount.
  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      cancelRaf();
      cancelDeviceSpeech();
      clearPersistTimers();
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
  }, [cancelDeviceSpeech, cancelRaf, clearPersistTimers, revokeActiveUrl]);

  const value = useMemo<TtsAudioContextValue>(
    () => ({
      source,
      status,
      paragraphIndex,
      paragraphCount,
      chunkIndex,
      loadProgress,
      speed,
      backend,
      error,
      isReadingTitle,
      activeProvider,
      ttsConfig,
      noteResumeMap,
      jumpRequest,
      isSourceVisible,
      playNote,
      playBookChapter,
      playBookFromRange,
      togglePlayPause,
      pause,
      stop,
      prevParagraph,
      nextParagraph,
      setSpeed,
      registerView,
      unregisterView,
      refreshViewDomMaps,
      focusCurrentWord,
      requestJumpToActiveBook,
      clearJumpRequest,
      clearLastSpokenBookWord,
      updateNoteSourceTitle,
      stopIfSourceMatches,
      clearNoteResume,
    }),
    [
      activeProvider,
      backend,
      chunkIndex,
      clearJumpRequest,
      clearLastSpokenBookWord,
      clearNoteResume,
      error,
      focusCurrentWord,
      isReadingTitle,
      isSourceVisible,
      jumpRequest,
      loadProgress,
      nextParagraph,
      noteResumeMap,
      paragraphCount,
      paragraphIndex,
      pause,
      playBookChapter,
      playBookFromRange,
      playNote,
      prevParagraph,
      refreshViewDomMaps,
      registerView,
      requestJumpToActiveBook,
      setSpeed,
      source,
      speed,
      status,
      stop,
      stopIfSourceMatches,
      togglePlayPause,
      ttsConfig,
      unregisterView,
      updateNoteSourceTitle,
    ],
  );

  return (
    <TtsAudioContext.Provider value={value}>
      {children}
    </TtsAudioContext.Provider>
  );
}

export function useTtsAudio(): TtsAudioContextValue {
  const ctx = useContext(TtsAudioContext);
  if (!ctx) {
    throw new Error("useTtsAudio must be used within a TtsAudioProvider");
  }
  return ctx;
}
