import {
  dateChrono,
  defineScheduler,
  Rating,
  State,
  type Grade,
  type StepUnit,
} from "ts-fsrs";
import {
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from "ts-fsrs/middlewares";
import { FSRS6_DEFAULT_WEIGHTS, FSRS6Model } from "ts-fsrs/models/fsrs-6";

export type CardStateName = "new" | "learning" | "review" | "relearning";
export type CardQueueName =
  | "new"
  | "learning"
  | "review"
  | "suspended"
  | "buried";
export type ReviewGrade = 1 | 2 | 3 | 4;

export interface DeckScheduleConfig {
  desiredRetention: number;
  learningSteps: string[];
  relearningSteps: string[];
  maximumInterval: number;
  enableFuzz: boolean;
  fsrsWeights?: number[];
}

export interface StoredCardSchedule {
  cardId: string;
  state: CardStateName;
  dueAt: number;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningStep: number;
  reps: number;
  lapses: number;
  lastReviewAt?: number;
}

export interface ScheduledOutcome {
  grade: ReviewGrade;
  state: CardStateName;
  queue: CardQueueName;
  dueAt: number;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningStep: number;
  reps: number;
  lapses: number;
  lastReviewAt: number;
  elapsedDays: number;
  intervalLabel: string;
}

const VALID_STEP_RE = /^\d+(?:\.\d+)?[mhd]$/;

export function sanitizeSteps(
  steps: string[] | undefined,
  fallback: string[],
): StepUnit[] {
  const cleaned = (steps ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter((s) => VALID_STEP_RE.test(s));
  return (cleaned.length > 0 ? cleaned : fallback) as StepUnit[];
}

function stateToEnum(name: CardStateName): State {
  switch (name) {
    case "new":
      return State.New;
    case "learning":
      return State.Learning;
    case "review":
      return State.Review;
    case "relearning":
      return State.Relearning;
  }
}

function enumToState(state: State): CardStateName {
  switch (state) {
    case State.New:
      return "new";
    case State.Learning:
      return "learning";
    case State.Review:
      return "review";
    case State.Relearning:
      return "relearning";
  }
}

function stateToQueue(state: CardStateName): CardQueueName {
  if (state === "new") return "new";
  if (state === "review") return "review";
  return "learning";
}

function gradeToRating(grade: ReviewGrade): Grade {
  switch (grade) {
    case 1:
      return Rating.Again;
    case 2:
      return Rating.Hard;
    case 3:
      return Rating.Good;
    case 4:
      return Rating.Easy;
  }
}

const FSRS6SchedulerDef = defineScheduler({
  model: FSRS6Model,
  chrono: dateChrono,
})
  .use(schedulerDesiredRetentionMiddleware)
  .use(schedulerFuzzingMiddleware)
  .use(schedulerStatsMiddleware)
  .use(schedulerScheduledDaysMiddleware)
  .use(schedulerLearningStepsMiddleware)
  .use(schedulerMaximumIntervalMiddleware)
  .use(schedulerMonotonicIntervalMiddleware);

function createDeckScheduler(cfg: DeckScheduleConfig) {
  const desiredRetention = Number.isFinite(cfg.desiredRetention)
    ? Math.max(0.7, Math.min(0.99, cfg.desiredRetention))
    : 0.9;
  const maximumInterval = Number.isFinite(cfg.maximumInterval)
    ? Math.max(1, Math.min(36500, Math.round(cfg.maximumInterval)))
    : 36500;
  const learningSteps = sanitizeSteps(cfg.learningSteps, ["1m", "10m"]);
  const relearningSteps = sanitizeSteps(cfg.relearningSteps, ["10m"]);
  const weights =
    cfg.fsrsWeights &&
    cfg.fsrsWeights.length === FSRS6_DEFAULT_WEIGHTS.length &&
    cfg.fsrsWeights.every((w) => Number.isFinite(w))
      ? cfg.fsrsWeights
      : [...FSRS6_DEFAULT_WEIGHTS];

  return FSRS6SchedulerDef.create({
    config: {
      weights,
      enableShortTerm: true,
      numRelearningSteps: relearningSteps.length,
      fractionalDays: false,
      desiredRetention,
      enableFuzz: Boolean(cfg.enableFuzz),
      maximumInterval,
      clearStatsOnForget: true,
      learningSteps,
      relearningSteps,
      graduatingInterval: 1,
      allowModelOverride: false,
    },
  });
}

function toFsrsCard(stored: StoredCardSchedule, now: Date) {
  const scheduleStatus: "new" | "learning" | "review" =
    stored.state === "new"
      ? "new"
      : stored.state === "review"
        ? "review"
        : "learning";
  return {
    cardId: stored.cardId,
    scheduleStatus,
    dueAt: new Date(stored.dueAt || now.getTime()),
    lastReviewAt:
      stored.lastReviewAt !== undefined && Number.isFinite(stored.lastReviewAt)
        ? new Date(stored.lastReviewAt)
        : null,
    stability:
      Number.isFinite(stored.stability) && stored.stability > 0
        ? stored.stability
        : 0,
    difficulty:
      Number.isFinite(stored.difficulty) && stored.difficulty > 0
        ? Math.max(1, Math.min(10, stored.difficulty))
        : 0,
    state: stateToEnum(stored.state),
    reps: Math.max(0, Math.floor(stored.reps)),
    lapses: Math.max(0, Math.floor(stored.lapses)),
    learningStep: Math.max(0, Math.floor(stored.learningStep)),
    scheduledDays: Math.max(0, stored.scheduledDays),
  };
}

export function formatIntervalLabel(diffMs: number): string {
  const sec = Math.max(0, Math.round(diffMs / 1000));
  if (sec < 60) return `${Math.max(1, sec)}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  const days = diffMs / 86_400_000;
  if (days < 30) {
    const rounded = Math.max(1, Math.round(days));
    return `${rounded}d`;
  }
  if (days < 365) {
    const mo = days / 30.4375;
    return mo < 10 ? `${mo.toFixed(1)}mo` : `${Math.round(mo)}mo`;
  }
  const yr = days / 365.25;
  return yr < 10 ? `${yr.toFixed(1)}y` : `${Math.round(yr)}y`;
}

/**
 * Compute preview intervals for all 4 Anki buttons (Again, Hard, Good, Easy)
 * without mutating the card.
 */
export function previewCardRatings(
  stored: StoredCardSchedule,
  cfg: DeckScheduleConfig,
  nowMs: number,
): Record<ReviewGrade, ScheduledOutcome> {
  const scheduler = createDeckScheduler(cfg);
  const now = new Date(nowMs);
  const card = toFsrsCard(stored, now);
  const out = {} as Record<ReviewGrade, ScheduledOutcome>;

  for (const grade of [1, 2, 3, 4] as const) {
    const result = scheduler.review({
      card,
      grade: gradeToRating(grade),
      now,
    });
    const nextState = enumToState(result.card.state);
    const dueAt = result.card.dueAt.getTime();
    const lastReviewAt = result.card.lastReviewAt?.getTime() ?? nowMs;
    const elapsedDays =
      stored.lastReviewAt !== undefined
        ? Math.max(0, (nowMs - stored.lastReviewAt) / 86_400_000)
        : 0;
    out[grade] = {
      grade,
      state: nextState,
      queue: stateToQueue(nextState),
      dueAt,
      stability: result.card.stability,
      difficulty: result.card.difficulty,
      scheduledDays: result.card.scheduledDays,
      learningStep: result.card.learningStep,
      reps: result.card.reps,
      lapses: result.card.lapses,
      lastReviewAt,
      elapsedDays,
      intervalLabel: formatIntervalLabel(dueAt - nowMs),
    };
  }

  return out;
}

/** Apply a single rating (1=Again, 2=Hard, 3=Good, 4=Easy) via FSRS-6. */
export function reviewCardWithFsrs(
  stored: StoredCardSchedule,
  cfg: DeckScheduleConfig,
  grade: ReviewGrade,
  nowMs: number,
): ScheduledOutcome {
  const scheduler = createDeckScheduler(cfg);
  const now = new Date(nowMs);
  const card = toFsrsCard(stored, now);
  const result = scheduler.review({
    card,
    grade: gradeToRating(grade),
    now,
  });
  const nextState = enumToState(result.card.state);
  const dueAt = result.card.dueAt.getTime();
  const elapsedDays =
    stored.lastReviewAt !== undefined
      ? Math.max(0, (nowMs - stored.lastReviewAt) / 86_400_000)
      : 0;

  return {
    grade,
    state: nextState,
    queue: stateToQueue(nextState),
    dueAt,
    stability: result.card.stability,
    difficulty: result.card.difficulty,
    scheduledDays: result.card.scheduledDays,
    learningStep: result.card.learningStep,
    reps: result.card.reps,
    lapses: result.card.lapses,
    lastReviewAt: result.card.lastReviewAt?.getTime() ?? nowMs,
    elapsedDays,
    intervalLabel: formatIntervalLabel(dueAt - nowMs),
  };
}

/**
 * Compute Anki-style study-day key (YYYY-MM-DD) honoring the user's timezone
 * offset (JS `getTimezoneOffset()` negated = minutes east of UTC) and daily
 * rollover hour (default 4 AM so late-night reviews stay in the same day).
 */
export function computeStudyDayKey(
  nowMs: number,
  tzOffsetMinutes: number,
  rolloverHour = 4,
): string {
  const safeOffset = Number.isFinite(tzOffsetMinutes)
    ? Math.max(-840, Math.min(840, tzOffsetMinutes))
    : 0;
  const safeRollover = Number.isFinite(rolloverHour)
    ? Math.max(0, Math.min(23, Math.floor(rolloverHour)))
    : 4;
  const shiftedMs = nowMs + safeOffset * 60_000 - safeRollover * 3_600_000;
  const d = new Date(shiftedMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Compute the end timestamp (ms epoch) of the current study day (for day-learning cards & daily rollover). */
export function computeEndOfStudyDayMs(
  nowMs: number,
  tzOffsetMinutes: number,
  rolloverHour = 4,
): number {
  const safeOffset = Number.isFinite(tzOffsetMinutes)
    ? Math.max(-840, Math.min(840, tzOffsetMinutes))
    : 0;
  const safeRollover = Number.isFinite(rolloverHour)
    ? Math.max(0, Math.min(23, Math.floor(rolloverHour)))
    : 4;
  const shifted = new Date(
    nowMs + safeOffset * 60_000 - safeRollover * 3_600_000,
  );
  shifted.setUTCHours(24, 0, 0, 0);
  return shifted.getTime() - safeOffset * 60_000 + safeRollover * 3_600_000;
}
