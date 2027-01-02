import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import {
  getPendingApkgFiles,
  getPendingBookFiles,
  getSystemIdleSeconds,
  isDesktopApp,
  isDesktopMainWindowFocused,
  markWatchedBookImported,
  openDesktopMicroReview,
  readLocalApkgFile,
  readLocalBookFile,
  sendDesktopNotification,
  setDesktopFocusHudAutoShow,
  setDesktopTrayTooltip,
  showDesktopBunnyOverlay,
  subscribeDesktopOpenApkgFile,
  subscribeDesktopOpenBookFile,
  subscribeDesktopWatchedBooksFound,
  type WatchedBookCandidate,
} from "@/lib/desktop";
import { localBookPayloadToFile } from "@/lib/desktopBooks";
import {
  localApkgPayloadToFile,
  queueDesktopApkgFile,
} from "@/lib/desktopFlashcards";
import { parseBookFile } from "@/lib/bookParser";
import { friendlyErrorMessage } from "@/lib/errors";
import {
  DESKTOP_PREFS_EVENT,
  findNewlyDueTodos,
  formatTrayPomodoroTooltip,
  readDesktopPrefs,
  shouldAutoPausePomodoro,
  type DesktopCompanionPrefs,
} from "@/lib/desktopCompanion";
import {
  computeNextIntervalMs,
  isSnoozed,
  type BunnyCadence,
} from "@/lib/bunny";

function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Headless background companion active only inside the Windows Tauri shell.
 * Coordinates:
 * - Live Pomodoro countdown in the Windows system tray tooltip
 * - Native Windows Toast notifications for Pomodoro transitions & due tasks
 * - OS idle detection (`GetLastInputInfo`) to auto-pause unattended work timers
 * - Desktop-wide Margin Bunny peeks when Marginalia is minimized/unfocused
 */
export function DesktopCompanion() {
  const runningInDesktop = isDesktopApp();
  const navigate = useNavigate();
  const { isAuthenticated } = useConvexAuth();
  const [prefs, setPrefs] = useState<DesktopCompanionPrefs>(() =>
    readDesktopPrefs(),
  );

  const todayKey = getLocalDateKey();
  const pomodoro = useQuery(
    api.pomodoro.getState,
    runningInDesktop ? { todayKey } : "skip",
  );
  const todos = useQuery(api.todos.list, runningInDesktop ? {} : "skip");
  const bunnyConfig = useQuery(
    api.bunny.getConfig,
    runningInDesktop ? {} : "skip",
  );
  const tzOffsetMinutes = -new Date().getTimezoneOffset();
  const flashcardDecks = useQuery(
    api.flashcards.listDecks,
    runningInDesktop && isAuthenticated ? { tzOffsetMinutes } : "skip",
  );
  const totalDueFlashcards = (flashcardDecks ?? []).reduce(
    (sum, d) => sum + d.newCount + d.learningCount + d.reviewCount,
    0,
  );
  const totalDueFlashcardsRef = useRef(0);
  useEffect(() => {
    totalDueFlashcardsRef.current = totalDueFlashcards;
  }, [totalDueFlashcards]);
  const pauseTimer = useMutation(api.pomodoro.pause);
  const createBook = useMutation(api.books.createBook);
  const addChapter = useMutation(api.books.addChapter);

  const importingPathsRef = useRef<Set<string>>(new Set());

  const importLocalBookFromPath = useCallback(
    async (
      path: string,
      opts?: { navigateAfter?: boolean; watchedFingerprint?: string },
    ) => {
      const key = path.trim().toLowerCase();
      if (!key || importingPathsRef.current.has(key)) return;
      importingPathsRef.current.add(key);
      try {
        const payload = await readLocalBookFile(path);
        const file = localBookPayloadToFile(payload);
        const parsed = await parseBookFile(file);

        const bookId = await createBook({
          title: parsed.title,
          author: parsed.author,
          format: parsed.format,
          chapterCount: parsed.chapters.length,
          totalChars: parsed.totalChars,
        });

        for (let i = 0; i < parsed.chapters.length; i++) {
          const ch = parsed.chapters[i]!;
          await addChapter({
            bookId,
            index: ch.index,
            title: ch.title,
            html: ch.html,
            plainText: ch.plainText,
          });
        }

        if (opts?.watchedFingerprint) {
          await markWatchedBookImported(path, opts.watchedFingerprint);
        }

        const route = `/books/${encodeURIComponent(bookId)}`;
        if (opts?.navigateAfter) {
          toast.success(
            `Opened “${parsed.title}” (${parsed.chapters.length} chapters)`,
          );
          navigate(route);
        } else {
          toast.success(`Imported “${parsed.title}” from Books folder`, {
            action: {
              label: "Read",
              onClick: () => navigate(route),
            },
          });
        }
      } catch (err) {
        if (opts?.navigateAfter) {
          toast.error(
            friendlyErrorMessage(
              err,
              "Could not open this book in Marginalia.",
            ),
          );
        }
      } finally {
        importingPathsRef.current.delete(key);
      }
    },
    [addChapter, createBook, navigate],
  );

  const prevPomodoroRef = useRef<{
    phase: "work" | "rest";
    status: "idle" | "running" | "paused";
    timerVersion: number;
  } | null>(null);
  const notifiedTodoKeysRef = useRef<Set<string>>(new Set());
  const idlePausedVersionRef = useRef<number | null>(null);

  // Sync prefs live when toggled in Settings
  useEffect(() => {
    if (!runningInDesktop) return;
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<DesktopCompanionPrefs>).detail;
      setPrefs(detail ?? readDesktopPrefs());
    };
    window.addEventListener(DESKTOP_PREFS_EVENT, onChange);
    return () => window.removeEventListener(DESKTOP_PREFS_EVENT, onChange);
  }, [runningInDesktop]);

  // 0. Sync auto-show floating Pomodoro pill preference to Rust window controller
  useEffect(() => {
    if (!runningInDesktop) return;
    void setDesktopFocusHudAutoShow(prefs.autoShowFocusHud).catch(() => {});
  }, [prefs.autoShowFocusHud, runningInDesktop]);

  // 1. Live Windows system tray tooltip with Pomodoro countdown
  useEffect(() => {
    if (!runningInDesktop || !pomodoro) return;

    const updateTooltip = () => {
      const totalMs =
        (pomodoro.phase === "work"
          ? pomodoro.workMinutes
          : pomodoro.restMinutes) * 60_000;
      const remainingMs =
        pomodoro.status === "running" && pomodoro.endsAt
          ? Math.max(0, pomodoro.endsAt - Date.now())
          : (pomodoro.remainingMs ?? totalMs);
      void setDesktopTrayTooltip(
        formatTrayPomodoroTooltip({
          status: pomodoro.status,
          phase: pomodoro.phase,
          remainingMs,
        }),
      );
    };

    updateTooltip();
    if (pomodoro.status !== "running") return;

    const id = window.setInterval(updateTooltip, 1_000);
    return () => window.clearInterval(id);
  }, [pomodoro, runningInDesktop]);

  // 2. Native Windows Toast notifications + desktop Bunny on Pomodoro transitions
  useEffect(() => {
    if (!runningInDesktop || !pomodoro) return;
    const prev = prevPomodoroRef.current;
    prevPomodoroRef.current = {
      phase: pomodoro.phase,
      status: pomodoro.status,
      timerVersion: pomodoro.timerVersion,
    };
    if (!prev || prev.timerVersion === pomodoro.timerVersion) return;

    // Work -> Rest
    if (
      prev.status === "running" &&
      prev.phase === "work" &&
      pomodoro.phase === "rest" &&
      pomodoro.status === "running"
    ) {
      if (prefs.nativeToastsEnabled) {
        void sendDesktopNotification(
          "Focus session complete",
          `Session #${pomodoro.completedToday} done — starting your ${pomodoro.restMinutes}m rest.`,
        );
      }
      if (
        prefs.desktopBunnyEnabled &&
        bunnyConfig &&
        bunnyConfig.cadence !== "off" &&
        !isSnoozed(bunnyConfig.snoozedUntil)
      ) {
        void isDesktopMainWindowFocused().then((focused) => {
          if (!focused) {
            void showDesktopBunnyOverlay("break");
          }
        });
      }
      if (prefs.microReviewOnBreak && totalDueFlashcardsRef.current > 0) {
        void openDesktopMicroReview({
          reason: "break",
          activate: false,
        }).catch(() => {});
      }
    }

    // Rest -> Idle work
    if (
      prev.status === "running" &&
      prev.phase === "rest" &&
      pomodoro.phase === "work" &&
      pomodoro.status === "idle" &&
      prefs.nativeToastsEnabled
    ) {
      void sendDesktopNotification(
        "Rest complete",
        `Ready for your next ${pomodoro.workMinutes}m focus session.`,
      );
    }
  }, [
    bunnyConfig,
    pomodoro,
    prefs.desktopBunnyEnabled,
    prefs.microReviewOnBreak,
    prefs.nativeToastsEnabled,
    runningInDesktop,
  ]);

  // 3. Native Windows Toast alerts for due tasks
  useEffect(() => {
    if (!runningInDesktop || !prefs.nativeToastsEnabled || !todos) return;

    const checkDue = () => {
      const newlyDue = findNewlyDueTodos(
        todos,
        Date.now(),
        notifiedTodoKeysRef.current,
      );
      for (const { todo, key } of newlyDue) {
        notifiedTodoKeysRef.current.add(key);
        void sendDesktopNotification("Marginalia Task Due", todo.text);
      }
    };

    checkDue();
    const id = window.setInterval(checkDue, 20_000);
    return () => window.clearInterval(id);
  }, [prefs.nativeToastsEnabled, runningInDesktop, todos]);

  // 4. OS Idle detection (GetLastInputInfo) -> auto-pause unattended focus timer
  useEffect(() => {
    if (
      !runningInDesktop ||
      !prefs.autoPauseOnIdle ||
      !pomodoro ||
      pomodoro.status !== "running" ||
      pomodoro.phase !== "work"
    ) {
      return;
    }

    const checkIdle = async () => {
      if (idlePausedVersionRef.current === pomodoro.timerVersion) return;
      const idleSeconds = await getSystemIdleSeconds();
      if (
        shouldAutoPausePomodoro({
          autoPauseOnIdle: prefs.autoPauseOnIdle,
          idleSeconds,
          thresholdMinutes: prefs.idleThresholdMinutes,
          status: pomodoro.status,
          phase: pomodoro.phase,
        })
      ) {
        idlePausedVersionRef.current = pomodoro.timerVersion;
        try {
          await pauseTimer({});
          if (prefs.nativeToastsEnabled) {
            void sendDesktopNotification(
              "Pomodoro paused (away)",
              `Paused automatically after ${prefs.idleThresholdMinutes} min of inactivity.`,
            );
          }
        } catch {
          /* ignore */
        }
      }
    };

    const id = window.setInterval(() => void checkIdle(), 15_000);
    return () => window.clearInterval(id);
  }, [
    pauseTimer,
    pomodoro,
    prefs.autoPauseOnIdle,
    prefs.idleThresholdMinutes,
    prefs.nativeToastsEnabled,
    runningInDesktop,
  ]);

  // 5. Desktop-wide Margin Bunny ambient nudges when main window is unfocused/minimized
  useEffect(() => {
    if (!runningInDesktop || !prefs.desktopBunnyEnabled || !bunnyConfig) return;
    const cadence = bunnyConfig.cadence as BunnyCadence;
    if (cadence === "off" || cadence === "break-only") return;
    if (isSnoozed(bunnyConfig.snoozedUntil)) return;
    const enabledCount = bunnyConfig.reminders.filter((r) => r.enabled).length;
    if (enabledCount === 0) return;

    let timer: number | null = null;
    let cancelled = false;

    const scheduleNext = () => {
      if (cancelled) return;
      const delay = computeNextIntervalMs(cadence);
      if (delay === null) return;
      timer = window.setTimeout(async () => {
        if (cancelled) return;
        const focused = await isDesktopMainWindowFocused();
        if (!focused && !isSnoozed(bunnyConfig.snoozedUntil)) {
          await showDesktopBunnyOverlay("reminder").catch(() => {});
        }
        scheduleNext();
      }, delay);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [bunnyConfig, prefs.desktopBunnyEnabled, runningInDesktop]);

  // 6. Native Windows file associations (.epub/.txt/.md) & watched Books folder auto-import
  useEffect(() => {
    if (!runningInDesktop || !isAuthenticated) return;
    let cancelled = false;

    void getPendingBookFiles().then(async (paths) => {
      if (cancelled) return;
      for (let i = 0; i < paths.length; i++) {
        await importLocalBookFromPath(paths[i]!, {
          navigateAfter: i === paths.length - 1,
        });
      }
    });

    let unlistenOpen: (() => void) | null = null;
    let unlistenWatched: (() => void) | null = null;

    void subscribeDesktopOpenBookFile((path) => {
      void importLocalBookFromPath(path, { navigateAfter: true });
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenOpen = fn;
    });

    void subscribeDesktopWatchedBooksFound(
      (candidates: WatchedBookCandidate[]) => {
        void (async () => {
          for (const candidate of candidates) {
            if (cancelled) break;
            await importLocalBookFromPath(candidate.path, {
              navigateAfter: false,
              watchedFingerprint: candidate.fingerprint,
            });
          }
        })();
      },
    ).then((fn) => {
      if (cancelled) fn();
      else unlistenWatched = fn;
    });

    return () => {
      cancelled = true;
      unlistenOpen?.();
      unlistenWatched?.();
    };
  }, [importLocalBookFromPath, isAuthenticated, runningInDesktop]);

  // 7. Native Windows .apkg / .colpkg file associations -> open Anki import modal
  useEffect(() => {
    if (!runningInDesktop || !isAuthenticated) return;
    let cancelled = false;

    const handleApkgPath = async (rawPath: string) => {
      try {
        const payload = await readLocalApkgFile(rawPath);
        if (cancelled) return;
        const file = localApkgPayloadToFile(payload);
        try {
          window.localStorage.setItem("marginalia:review-tab", "anki");
        } catch {
          /* ignore */
        }
        queueDesktopApkgFile(file);
        navigate("/review");
      } catch (err) {
        toast.error(
          friendlyErrorMessage(
            err,
            "Could not open that Anki package in Marginalia.",
          ),
        );
      }
    };

    void getPendingApkgFiles().then(async (paths) => {
      if (cancelled || paths.length === 0) return;
      await handleApkgPath(paths[0]!);
    });

    let unlistenApkg: (() => void) | null = null;
    void subscribeDesktopOpenApkgFile((path) => {
      void handleApkgPath(path);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenApkg = fn;
    });

    return () => {
      cancelled = true;
      unlistenApkg?.();
    };
  }, [isAuthenticated, navigate, runningInDesktop]);

  // 8. Optional periodic Micro-Review nudges when cards are due & user isn't in Pomodoro focus
  useEffect(() => {
    if (
      !runningInDesktop ||
      !isAuthenticated ||
      prefs.microReviewCadenceMinutes <= 0
    ) {
      return;
    }
    const intervalMs = prefs.microReviewCadenceMinutes * 60_000;
    const id = window.setInterval(() => {
      if (totalDueFlashcardsRef.current <= 0) return;
      if (pomodoro?.status === "running" && pomodoro.phase === "work") return;
      void openDesktopMicroReview({
        reason: "scheduled",
        activate: false,
      }).catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [
    isAuthenticated,
    pomodoro?.phase,
    pomodoro?.status,
    prefs.microReviewCadenceMinutes,
    runningInDesktop,
  ]);

  return null;
}
