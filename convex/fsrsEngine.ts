import {
  ConvertStepUnitToMinutes,
  dateChrono,
  defineChrono,
  defineMiddleware,
  defineScheduler,
  Rating,
  State,
  type Grade,
  type StepUnit,
} from "ts-fsrs";
import {
  learningStepFieldsSchema,
  learningStepsConfigSchema,
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from "ts-fsrs/middlewares";
import {
  clipFSRS6Parameters,
  FSRS6_DEFAULT_WEIGHTS,
  FSRS6Model,
  migrateFSRS6Parameters,
} from "ts-fsrs/models/fsrs-6";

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
  /** Minutes east of UTC (JS `-getTimezoneOffset()`). Defaults to 0 (UTC). */
  tzOffsetMinutes?: number;
  /** Local hour (0–23) when a new Anki study day begins. Defaults to 4 (4:00 AM). */
  rolloverHour?: number;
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
const MS_PER_DAY = 86_400_000;
const MINUTES_PER_DAY = 1440;
const SECONDS_PER_MINUTE = 60;
const FSRS6_S_MIN = 0.001;
const FSRS6_S_MAX = 36500;

function clampTzOffset(tzOffsetMinutes?: number): number {
  return tzOffsetMinutes !== undefined && Number.isFinite(tzOffsetMinutes)
    ? Math.max(-840, Math.min(840, tzOffsetMinutes))
    : 0;
}

function clampRolloverHour(rolloverHour?: number): number {
  return rolloverHour !== undefined && Number.isFinite(rolloverHour)
    ? Math.max(0, Math.min(23, Math.floor(rolloverHour)))
    : 4;
}

/**
 * Compute integer Anki study-day index for a timestamp given the user's
 * timezone offset and daily rollover hour. Two timestamps in the same Anki
 * study day always share the exact same index.
 */
export function computeStudyDayIndex(
  ms: number,
  tzOffsetMinutes = 0,
  rolloverHour = 4,
): number {
  const safeOffset = clampTzOffset(tzOffsetMinutes);
  const safeRollover = clampRolloverHour(rolloverHour);
  const shiftedMs = ms + safeOffset * 60_000 - safeRollover * 3_600_000;
  return Math.floor(shiftedMs / MS_PER_DAY);
}

/**
 * Sanitize learning/relearning step strings.
 * Preserves legacy fallback behavior for undefined/invalid-only inputs;
 * for explicit empty arrays (`[]`), use `resolveConfiguredSteps`.
 */
export function sanitizeSteps(
  steps: string[] | undefined,
  fallback: string[],
): StepUnit[] {
  const cleaned = (steps ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter((s) => VALID_STEP_RE.test(s) && Number.parseFloat(s) > 0);
  return (cleaned.length > 0 ? cleaned : fallback) as StepUnit[];
}

/**
 * Resolve configured learning/relearning steps while honoring an explicit
 * empty array (`[]`), which in Anki FSRS-6 lets FSRS manage short-term
 * intervals without fixed steps.
 */
function resolveConfiguredSteps(
  steps: string[] | undefined,
  fallback: string[],
): StepUnit[] {
  if (steps === undefined) return fallback as StepUnit[];
  if (steps.length === 0) return [];
  const cleaned = steps
    .map((s) => s.trim().toLowerCase())
    .filter((s) => VALID_STEP_RE.test(s) && Number.parseFloat(s) > 0);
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

/**
 * Anki-accurate study-day chrono: computes elapsed days using the user's
 * local timezone offset + rollover hour (matching Anki Desktop's day boundary)
 * rather than UTC midnight, and clamps negative differences to 0 so clock
 * skew or multi-device sync can never throw an FSRS validation error.
 */
const studyDayChronoConfigSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "marginalia",
    validate(value: unknown) {
      const obj =
        typeof value === "object" && value !== null
          ? (value as Record<string, unknown>)
          : {};
      return {
        value: {
          fractionalDays: Boolean(obj.fractionalDays),
          tzOffsetMinutes: clampTzOffset(
            typeof obj.tzOffsetMinutes === "number"
              ? obj.tzOffsetMinutes
              : undefined,
          ),
          rolloverHour: clampRolloverHour(
            typeof obj.rolloverHour === "number" ? obj.rolloverHour : undefined,
          ),
        },
      };
    },
  },
};

const studyDayChrono = defineChrono({
  schema: {
    time: dateChrono.schema.time,
    config:
      studyDayChronoConfigSchema as unknown as typeof dateChrono.schema.config,
    card: dateChrono.schema.card,
    revlog: dateChrono.schema.revlog,
  },
  normalize: dateChrono.normalize,
  defaultValue: dateChrono.defaultValue,
  create({ config }) {
    const cfg = config as unknown as {
      fractionalDays: boolean;
      tzOffsetMinutes: number;
      rolloverHour: number;
    };
    return {
      now: () => new Date(),
      compare: (left: Date, right: Date) => {
        const l = left.getTime();
        const r = right.getTime();
        return l < r ? -1 : l > r ? 1 : 0;
      },
      difference: (from: Date, to: Date) => {
        if (cfg.fractionalDays) {
          return Math.max(0, (to.getTime() - from.getTime()) / MS_PER_DAY);
        }
        const fromDay = computeStudyDayIndex(
          from.getTime(),
          cfg.tzOffsetMinutes,
          cfg.rolloverHour,
        );
        const toDay = computeStudyDayIndex(
          to.getTime(),
          cfg.tzOffsetMinutes,
          cfg.rolloverHour,
        );
        return Math.max(0, toDay - fromDay);
      },
      add: (from: Date, days: number) =>
        new Date(from.getTime() + days * MS_PER_DAY),
    };
  },
});

interface AnkiStepSchedule {
  scheduledMinutes: number;
  nextStep: number;
}

interface ResolvedAnkiSteps {
  steps: Partial<Record<Grade, AnkiStepSchedule>>;
  hasSteps: boolean;
  stepIntervals: Partial<Record<Grade, number>>;
  overridesStep: Partial<Record<Grade, boolean>>;
}

const resolvedAnkiStepsSymbol = Symbol("marginalia.anki-learning-steps");

/**
 * Exact Anki learning & relearning step rules:
 * - Step 0 with 1 step: Hard = 1.5x step (capped at step + 1d), Good graduates.
 * - Step 0 with 2+ steps: Hard = avg(step[0], step[1]), Good = step[1].
 * - Step >= 1: Hard repeats the CURRENT step (Anki rule), Again resets to step[0],
 *   Good advances to step[i+1] or graduates to Review when at the last step.
 * - Day-length steps (e.g. "1d", "2d") remain in Learning/Relearning until the
 *   final step is passed (instead of prematurely graduating at >= 1d).
 * - Empty steps (`[]`) let FSRS-6 schedule intervals directly.
 */
function calculateAnkiLearningSteps(
  config: {
    learningSteps: readonly StepUnit[];
    relearningSteps: readonly StepUnit[];
  },
  state: State,
  learningStep: number,
): Partial<Record<Grade, AnkiStepSchedule>> {
  const steps =
    state === State.Relearning || state === State.Review
      ? config.relearningSteps
      : config.learningSteps;
  const stepsLength = steps.length;
  if (stepsLength === 0) return {};

  const firstMinutes = ConvertStepUnitToMinutes(steps[0]);
  if (state === State.Review) {
    if (firstMinutes <= 0) return {};
    return {
      [Rating.Again]: {
        scheduledMinutes: firstMinutes,
        nextStep: 0,
      },
    };
  }

  // Clamp if the user shortened the deck's learningSteps while cards were mid-learning.
  const stepIdx = Math.max(0, Math.min(learningStep, stepsLength - 1));
  const currentMinutes = ConvertStepUnitToMinutes(steps[stepIdx]);

  let hardMinutes: number;
  if (stepIdx === 0) {
    if (stepsLength === 1) {
      hardMinutes = Math.min(
        firstMinutes * 1.5,
        firstMinutes + MINUTES_PER_DAY,
      );
    } else {
      const secondMinutes = ConvertStepUnitToMinutes(steps[1]);
      hardMinutes = (firstMinutes + secondMinutes) / 2;
    }
  } else {
    // Anki Desktop: on step 2+, Hard repeats the current learning step.
    hardMinutes = currentMinutes;
  }

  const result: Partial<Record<Grade, AnkiStepSchedule>> = {
    [Rating.Again]: {
      scheduledMinutes: firstMinutes,
      nextStep: 0,
    },
    [Rating.Hard]: {
      scheduledMinutes: hardMinutes,
      nextStep: stepIdx,
    },
  };

  if (stepIdx + 1 < stepsLength) {
    const nextMinutes = ConvertStepUnitToMinutes(steps[stepIdx + 1]);
    if (nextMinutes > 0) {
      result[Rating.Good] = {
        scheduledMinutes: nextMinutes,
        nextStep: stepIdx + 1,
      };
    }
  }

  return result;
}

function nextLearningState(state: State): State {
  if (state === State.New) return State.Learning;
  if (state === State.Review) return State.Relearning;
  return state;
}

const GRADES: readonly Grade[] = [
  Rating.Again,
  Rating.Hard,
  Rating.Good,
  Rating.Easy,
];

function resolveAnkiLearningSteps(ctx: {
  candidate: Record<symbol, unknown> & {
    nextInterval: (memoryState: unknown, desiredRetention: number) => number;
    findGrade: (memoryState: unknown) => Grade | undefined;
  };
  input: { card: { state: State; learningStep: number } };
  config: {
    learningSteps: readonly StepUnit[];
    relearningSteps: readonly StepUnit[];
    graduatingInterval: number;
    allowModelOverride: boolean;
  };
}): ResolvedAnkiSteps {
  const cached = ctx.candidate[resolvedAnkiStepsSymbol] as
    | ResolvedAnkiSteps
    | undefined;
  if (cached) return cached;

  const { card } = ctx.input;
  const { config } = ctx;
  const stepList =
    card.state === State.Relearning || card.state === State.Review
      ? config.relearningSteps
      : config.learningSteps;
  const steps = calculateAnkiLearningSteps(
    config,
    card.state,
    card.learningStep,
  );
  const stepIntervals: Partial<Record<Grade, number>> = {};

  for (const grade of GRADES) {
    const step = steps[grade];
    if (!step) continue;
    const minutes =
      Math.round(Math.max(0, step.scheduledMinutes) * SECONDS_PER_MINUTE) /
      SECONDS_PER_MINUTE;
    if (minutes > 0) {
      stepIntervals[grade] = minutes / MINUTES_PER_DAY;
    }
  }

  const resolved: ResolvedAnkiSteps = {
    steps,
    hasSteps: stepList.length > 0,
    stepIntervals,
    overridesStep: {},
  };
  ctx.candidate[resolvedAnkiStepsSymbol] = resolved;

  const prevNextInterval = ctx.candidate.nextInterval;
  ctx.candidate.nextInterval = (memoryState, desiredRetention) => {
    const grade = ctx.candidate.findGrade(memoryState);
    if (grade === undefined) {
      return prevNextInterval(memoryState, desiredRetention);
    }
    const stepInterval = resolved.stepIntervals[grade];
    let interval: number;
    if (grade === Rating.Again) {
      if (stepInterval === undefined) {
        interval = prevNextInterval(memoryState, desiredRetention);
      } else {
        interval = config.allowModelOverride
          ? Math.max(
              stepInterval,
              Math.min(
                prevNextInterval(memoryState, desiredRetention),
                config.graduatingInterval,
              ),
            )
          : stepInterval;
      }
    } else if (stepInterval === undefined) {
      const modelInterval = prevNextInterval(memoryState, desiredRetention);
      interval = resolved.hasSteps
        ? Math.max(modelInterval, config.graduatingInterval)
        : modelInterval;
    } else {
      interval = config.allowModelOverride
        ? Math.max(
            stepInterval,
            prevNextInterval(memoryState, desiredRetention),
          )
        : stepInterval;
    }
    resolved.overridesStep[grade] =
      stepInterval !== undefined && interval !== stepInterval;
    return interval;
  };

  return resolved;
}

const ankiLearningStepsMiddleware = defineMiddleware({
  name: Symbol("marginalia.anki-learning-steps"),
  schema: {
    config: learningStepsConfigSchema,
    card: learningStepFieldsSchema,
    revlog: learningStepFieldsSchema,
  },
  defaultValue: {
    card() {
      return { learningStep: 0 };
    },
  },
  handlers: {
    nextInterval(ctx, next) {
      if (!ctx.config.enableShortTerm) {
        next();
        return;
      }
      const resolved = resolveAnkiLearningSteps(ctx as never);
      next();
      const { grade } = ctx.input;
      const stepInterval = resolved.stepIntervals[grade];
      if (stepInterval !== undefined && !resolved.overridesStep[grade]) {
        ctx.scheduledDays = stepInterval;
      }
    },
    review(ctx, next) {
      const resolved = ctx.config.enableShortTerm
        ? resolveAnkiLearningSteps(ctx as never)
        : undefined;
      next();
      const { card, grade } = ctx.input;
      const { graduatingInterval } = ctx.config;
      const scheduledDays = ctx.scheduledDays;
      const step =
        resolved?.stepIntervals[grade] !== undefined
          ? resolved.steps[grade]
          : undefined;
      ctx.result.revlog.learningStep = card.learningStep;
      ctx.result.card.learningStep = 0;

      // Stay in Learning/Relearning whenever an explicit step was applied
      // (including interday steps like "1d" / "2d") OR the interval is sub-day.
      const staysInLearning =
        (step !== undefined && !resolved?.overridesStep[grade]) ||
        (grade === Rating.Again && resolved?.overridesStep[grade] === true) ||
        (scheduledDays !== undefined && scheduledDays < graduatingInterval);

      if (staysInLearning) {
        ctx.result.card.state = nextLearningState(card.state);
        ctx.result.card.scheduleStatus = "learning";
        if (step) {
          ctx.result.card.learningStep = Math.max(0, step.nextStep);
        }
      }
    },
    rollback(ctx, next) {
      next();
      ctx.result.card.learningStep = ctx.input.revlog.learningStep;
    },
  },
});

const FSRS6SchedulerDef = defineScheduler({
  model: FSRS6Model,
  chrono: studyDayChrono,
})
  .use(schedulerDesiredRetentionMiddleware)
  .use(schedulerFuzzingMiddleware)
  .use(schedulerStatsMiddleware)
  .use(schedulerScheduledDaysMiddleware)
  .use(ankiLearningStepsMiddleware)
  .use(schedulerMaximumIntervalMiddleware)
  .use(schedulerMonotonicIntervalMiddleware);

function resolveFsrsWeights(
  rawWeights: number[] | undefined,
  numRelearningSteps: number,
): number[] {
  if (
    rawWeights &&
    (rawWeights.length === 17 ||
      rawWeights.length === 19 ||
      rawWeights.length === 21) &&
    rawWeights.every((w) => Number.isFinite(w))
  ) {
    try {
      const migrated = migrateFSRS6Parameters(rawWeights);
      return clipFSRS6Parameters(migrated, numRelearningSteps, true);
    } catch {
      return [...FSRS6_DEFAULT_WEIGHTS];
    }
  }
  return [...FSRS6_DEFAULT_WEIGHTS];
}

function createDeckScheduler(cfg: DeckScheduleConfig) {
  const desiredRetention = Number.isFinite(cfg.desiredRetention)
    ? Math.max(0.7, Math.min(0.99, cfg.desiredRetention))
    : 0.9;
  const maximumInterval = Number.isFinite(cfg.maximumInterval)
    ? Math.max(1, Math.min(36500, Math.round(cfg.maximumInterval)))
    : 36500;
  const learningSteps = resolveConfiguredSteps(cfg.learningSteps, [
    "1m",
    "10m",
  ]);
  const relearningSteps = resolveConfiguredSteps(cfg.relearningSteps, ["10m"]);
  const weights = resolveFsrsWeights(cfg.fsrsWeights, relearningSteps.length);
  const tzOffsetMinutes = clampTzOffset(cfg.tzOffsetMinutes);
  const rolloverHour = clampRolloverHour(cfg.rolloverHour);

  return FSRS6SchedulerDef.create({
    config: {
      weights,
      enableShortTerm: true,
      numRelearningSteps: relearningSteps.length,
      fractionalDays: false,
      tzOffsetMinutes,
      rolloverHour,
      desiredRetention,
      enableFuzz: Boolean(cfg.enableFuzz),
      maximumInterval,
      clearStatsOnForget: true,
      learningSteps,
      relearningSteps,
      graduatingInterval: 1,
      allowModelOverride: false,
    } as never,
  });
}

function toFsrsCard(stored: StoredCardSchedule, now: Date) {
  const nowMs = now.getTime();
  const scheduleStatus: "new" | "learning" | "review" =
    stored.state === "new"
      ? "new"
      : stored.state === "review"
        ? "review"
        : "learning";

  const rawS =
    Number.isFinite(stored.stability) && stored.stability > 0
      ? stored.stability
      : 0;
  const rawD =
    Number.isFinite(stored.difficulty) && stored.difficulty > 0
      ? stored.difficulty
      : 0;

  // FSRS-6 requires either uninitialized (s=0, d=0) OR valid bounds
  // (s in [0.001, 36500], d in [1, 10]). Repair partial/tiny imported states
  // defensively so a single malformed card can never crash the review queue.
  let stability = 0;
  let difficulty = 0;
  if (stored.state !== "new" && (rawS > 0 || rawD > 0)) {
    const fallbackS = Math.max(
      0.5,
      Number.isFinite(stored.scheduledDays) ? stored.scheduledDays : 1,
    );
    stability = Math.max(
      FSRS6_S_MIN,
      Math.min(FSRS6_S_MAX, rawS > 0 ? rawS : fallbackS),
    );
    difficulty = Math.max(1, Math.min(10, rawD > 0 ? rawD : 5));
  }

  const safeDueAt = Number.isFinite(stored.dueAt) ? stored.dueAt : nowMs;
  let lastReviewAt: Date | null = null;
  if (stored.state !== "new") {
    if (
      stored.lastReviewAt !== undefined &&
      Number.isFinite(stored.lastReviewAt)
    ) {
      lastReviewAt = new Date(Math.min(stored.lastReviewAt, nowMs));
    } else {
      // Imported learning/relearning cards without lastReviewAt: anchor <= now
      // so elapsedDays is never negative even when dueAt is in the future.
      lastReviewAt = new Date(Math.min(safeDueAt, nowMs));
    }
  }

  return {
    cardId: stored.cardId || "card",
    scheduleStatus,
    dueAt: new Date(safeDueAt),
    lastReviewAt,
    stability,
    difficulty,
    state: stateToEnum(stored.state),
    reps: Math.max(
      0,
      Math.floor(Number.isFinite(stored.reps) ? stored.reps : 0),
    ),
    lapses: Math.max(
      0,
      Math.floor(Number.isFinite(stored.lapses) ? stored.lapses : 0),
    ),
    learningStep: Math.max(
      0,
      Math.floor(
        Number.isFinite(stored.learningStep) ? stored.learningStep : 0,
      ),
    ),
    scheduledDays: Math.max(
      0,
      Number.isFinite(stored.scheduledDays) ? stored.scheduledDays : 0,
    ),
  };
}

export function formatIntervalLabel(diffMs: number): string {
  const sec = Math.max(0, Math.round(diffMs / 1000));
  if (sec < 60) return `${Math.max(1, sec)}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  const days = diffMs / MS_PER_DAY;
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

function buildOutcome(
  stored: StoredCardSchedule,
  grade: ReviewGrade,
  nowMs: number,
  resultCard: {
    state: State;
    dueAt: Date;
    lastReviewAt: Date | null;
    stability: number;
    difficulty: number;
    scheduledDays: number;
    learningStep: number;
    reps: number;
    lapses: number;
  },
): ScheduledOutcome {
  const nextState = enumToState(resultCard.state);
  const rawDueAt = resultCard.dueAt.getTime();
  const dueAt =
    Number.isFinite(rawDueAt) && rawDueAt > nowMs ? rawDueAt : nowMs + 60_000;
  const lastReviewAt = resultCard.lastReviewAt?.getTime() ?? nowMs;
  const elapsedDays =
    stored.lastReviewAt !== undefined && Number.isFinite(stored.lastReviewAt)
      ? Math.max(0, (nowMs - stored.lastReviewAt) / MS_PER_DAY)
      : 0;
  const stability =
    Number.isFinite(resultCard.stability) && resultCard.stability > 0
      ? Math.max(FSRS6_S_MIN, Math.min(FSRS6_S_MAX, resultCard.stability))
      : FSRS6_S_MIN;
  const difficulty =
    Number.isFinite(resultCard.difficulty) && resultCard.difficulty > 0
      ? Math.max(1, Math.min(10, resultCard.difficulty))
      : 5;

  return {
    grade,
    state: nextState,
    queue: stateToQueue(nextState),
    dueAt,
    stability,
    difficulty,
    scheduledDays: Math.max(
      0,
      Number.isFinite(resultCard.scheduledDays) ? resultCard.scheduledDays : 0,
    ),
    learningStep: Math.max(0, Math.floor(resultCard.learningStep)),
    reps: Math.max(0, Math.floor(resultCard.reps)),
    lapses: Math.max(0, Math.floor(resultCard.lapses)),
    lastReviewAt,
    elapsedDays,
    intervalLabel: formatIntervalLabel(dueAt - nowMs),
  };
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
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const now = new Date(safeNowMs);
  const card = toFsrsCard(stored, now);
  const out = {} as Record<ReviewGrade, ScheduledOutcome>;

  for (const grade of [1, 2, 3, 4] as const) {
    const result = scheduler.review({
      card,
      grade: gradeToRating(grade),
      now,
    });
    out[grade] = buildOutcome(stored, grade, safeNowMs, result.card);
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
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const now = new Date(safeNowMs);
  const card = toFsrsCard(stored, now);
  const result = scheduler.review({
    card,
    grade: gradeToRating(grade),
    now,
  });

  return buildOutcome(stored, grade, safeNowMs, result.card);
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
  const safeOffset = clampTzOffset(tzOffsetMinutes);
  const safeRollover = clampRolloverHour(rolloverHour);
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
  const safeOffset = clampTzOffset(tzOffsetMinutes);
  const safeRollover = clampRolloverHour(rolloverHour);
  const shifted = new Date(
    nowMs + safeOffset * 60_000 - safeRollover * 3_600_000,
  );
  shifted.setUTCHours(24, 0, 0, 0);
  return shifted.getTime() - safeOffset * 60_000 + safeRollover * 3_600_000;
}
