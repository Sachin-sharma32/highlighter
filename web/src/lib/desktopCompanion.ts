export interface DesktopCompanionPrefs {
  nativeToastsEnabled: boolean;
  desktopBunnyEnabled: boolean;
  autoShowFocusHud: boolean;
  autoPauseOnIdle: boolean;
  idleThresholdMinutes: number;
  microReviewOnBreak: boolean;
  microReviewCadenceMinutes: number;
  microReviewSessionSize: number;
}

export const DEFAULT_DESKTOP_PREFS: DesktopCompanionPrefs = {
  nativeToastsEnabled: true,
  desktopBunnyEnabled: true,
  autoShowFocusHud: true,
  autoPauseOnIdle: true,
  idleThresholdMinutes: 5,
  microReviewOnBreak: true,
  microReviewCadenceMinutes: 0,
  microReviewSessionSize: 5,
};

const STORAGE_KEY = "marginalia.desktopPrefs.v1";
export const DESKTOP_PREFS_EVENT = "marginalia:desktop-prefs-changed";

function clampIdleMinutes(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DESKTOP_PREFS.idleThresholdMinutes;
  return Math.max(1, Math.min(60, Math.round(n)));
}

function clampMicroReviewCadence(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(15, Math.min(240, Math.round(n)));
}

function clampMicroReviewSize(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DESKTOP_PREFS.microReviewSessionSize;
  return Math.max(1, Math.min(25, Math.round(n)));
}

export function readDesktopPrefs(): DesktopCompanionPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DESKTOP_PREFS };
    const parsed = JSON.parse(raw) as Partial<DesktopCompanionPrefs>;
    return {
      nativeToastsEnabled:
        typeof parsed.nativeToastsEnabled === "boolean"
          ? parsed.nativeToastsEnabled
          : DEFAULT_DESKTOP_PREFS.nativeToastsEnabled,
      desktopBunnyEnabled:
        typeof parsed.desktopBunnyEnabled === "boolean"
          ? parsed.desktopBunnyEnabled
          : DEFAULT_DESKTOP_PREFS.desktopBunnyEnabled,
      autoShowFocusHud:
        typeof parsed.autoShowFocusHud === "boolean"
          ? parsed.autoShowFocusHud
          : DEFAULT_DESKTOP_PREFS.autoShowFocusHud,
      autoPauseOnIdle:
        typeof parsed.autoPauseOnIdle === "boolean"
          ? parsed.autoPauseOnIdle
          : DEFAULT_DESKTOP_PREFS.autoPauseOnIdle,
      idleThresholdMinutes: clampIdleMinutes(parsed.idleThresholdMinutes),
      microReviewOnBreak:
        typeof parsed.microReviewOnBreak === "boolean"
          ? parsed.microReviewOnBreak
          : DEFAULT_DESKTOP_PREFS.microReviewOnBreak,
      microReviewCadenceMinutes: clampMicroReviewCadence(
        parsed.microReviewCadenceMinutes,
      ),
      microReviewSessionSize: clampMicroReviewSize(
        parsed.microReviewSessionSize,
      ),
    };
  } catch {
    return { ...DEFAULT_DESKTOP_PREFS };
  }
}

export function writeDesktopPrefs(
  patch: Partial<DesktopCompanionPrefs>,
): DesktopCompanionPrefs {
  const next: DesktopCompanionPrefs = {
    ...readDesktopPrefs(),
    ...patch,
    ...(patch.idleThresholdMinutes !== undefined
      ? { idleThresholdMinutes: clampIdleMinutes(patch.idleThresholdMinutes) }
      : {}),
    ...(patch.microReviewCadenceMinutes !== undefined
      ? {
          microReviewCadenceMinutes: clampMicroReviewCadence(
            patch.microReviewCadenceMinutes,
          ),
        }
      : {}),
    ...(patch.microReviewSessionSize !== undefined
      ? {
          microReviewSessionSize: clampMicroReviewSize(
            patch.microReviewSessionSize,
          ),
        }
      : {}),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private mode failures.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<DesktopCompanionPrefs>(DESKTOP_PREFS_EVENT, {
        detail: next,
      }),
    );
  }
  return next;
}

export function formatTrayPomodoroTooltip(params: {
  status: "idle" | "running" | "paused";
  phase: "work" | "rest";
  remainingMs: number;
}): string {
  if (params.status === "idle") return "Marginalia";
  const totalSec = Math.max(0, Math.ceil(params.remainingMs / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  const label =
    params.status === "paused"
      ? "Paused"
      : params.phase === "rest"
        ? "Rest"
        : "Focus";
  return `Marginalia · ${m}:${s} ${label}`;
}

export function shouldAutoPausePomodoro(params: {
  autoPauseOnIdle: boolean;
  idleSeconds: number;
  thresholdMinutes: number;
  status: "idle" | "running" | "paused";
  phase: "work" | "rest";
}): boolean {
  if (!params.autoPauseOnIdle) return false;
  if (params.status !== "running" || params.phase !== "work") return false;
  const thresholdSec = Math.max(60, Math.round(params.thresholdMinutes) * 60);
  return params.idleSeconds >= thresholdSec;
}

export interface DueTodoCandidate {
  _id: string;
  text: string;
  done: boolean;
  dueAt?: number;
}

const DUE_WINDOW_MS = 10 * 60 * 1_000;

/**
 * Returns uncompleted todos that became due within the recent lookback window
 * and have not yet been notified for their current `dueAt` timestamp.
 */
export function findNewlyDueTodos(
  todos: DueTodoCandidate[],
  nowMs: number,
  notifiedKeys: ReadonlySet<string>,
): Array<{ todo: DueTodoCandidate; key: string }> {
  const results: Array<{ todo: DueTodoCandidate; key: string }> = [];
  for (const todo of todos) {
    if (todo.done || typeof todo.dueAt !== "number") continue;
    if (todo.dueAt > nowMs) continue;
    if (nowMs - todo.dueAt > DUE_WINDOW_MS) continue;
    const key = `${todo._id}:${todo.dueAt}`;
    if (notifiedKeys.has(key)) continue;
    results.push({ todo, key });
  }
  return results;
}
