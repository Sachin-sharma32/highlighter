import { describe, expect, it } from "vitest";
import {
  computeEndOfStudyDayMs,
  computeStudyDayIndex,
  computeStudyDayKey,
  formatIntervalLabel,
  previewCardRatings,
  reviewCardWithFsrs,
  sanitizeSteps,
  type DeckScheduleConfig,
  type ReviewGrade,
  type StoredCardSchedule,
} from "../../convex/fsrsEngine";

const DEFAULT_CFG: DeckScheduleConfig = {
  desiredRetention: 0.9,
  learningSteps: ["1m", "10m"],
  relearningSteps: ["10m"],
  maximumInterval: 36500,
  enableFuzz: false,
};

function makeNewCard(nowMs: number, id = "card_1"): StoredCardSchedule {
  return {
    cardId: id,
    state: "new",
    dueAt: nowMs,
    stability: 0,
    difficulty: 0,
    scheduledDays: 0,
    learningStep: 0,
    reps: 0,
    lapses: 0,
  };
}

describe("convex/fsrsEngine", () => {
  it("sanitizes learning step strings and falls back when invalid", () => {
    expect(sanitizeSteps([" 1m ", "10M", "bad", "2h", ""], ["5m"])).toEqual([
      "1m",
      "10m",
      "2h",
    ]);
    expect(sanitizeSteps(["invalid", "xyz"], ["1m", "10m"])).toEqual([
      "1m",
      "10m",
    ]);
    expect(sanitizeSteps(["0m"], ["1m", "10m"])).toEqual(["1m", "10m"]);
    expect(sanitizeSteps(undefined, ["10m"])).toEqual(["10m"]);
  });

  it("formats interval labels cleanly across seconds, minutes, hours, days, months, and years", () => {
    expect(formatIntervalLabel(5_000)).toBe("5s");
    expect(formatIntervalLabel(10 * 60_000)).toBe("10m");
    expect(formatIntervalLabel(3 * 3_600_000)).toBe("3h");
    expect(formatIntervalLabel(5 * 86_400_000)).toBe("5d");
    expect(formatIntervalLabel(90 * 86_400_000)).toMatch(/mo$/);
    expect(formatIntervalLabel(400 * 86_400_000)).toMatch(/y$/);
  });

  it("previews monotonic intervals for Again <= Hard <= Good <= Easy on a new card", () => {
    const now = Date.UTC(2027, 0, 15, 10, 0, 0);
    const previews = previewCardRatings(makeNewCard(now), DEFAULT_CFG, now);

    expect(previews[1].dueAt).toBeGreaterThan(now);
    expect(previews[1].dueAt).toBeLessThanOrEqual(previews[2].dueAt);
    expect(previews[2].dueAt).toBeLessThanOrEqual(previews[3].dueAt);
    expect(previews[3].dueAt).toBeLessThanOrEqual(previews[4].dueAt);

    // Exact Anki defaults for ["1m", "10m"]: Again=1m, Hard=5.5m (6m), Good=10m (step 1), Easy=review
    expect(previews[1].intervalLabel).toBe("1m");
    expect(previews[1].learningStep).toBe(0);
    expect(previews[2].intervalLabel).toBe("6m");
    expect(previews[2].learningStep).toBe(0);
    expect(previews[3].intervalLabel).toBe("10m");
    expect(previews[3].learningStep).toBe(1);
    expect(previews[4].state).toBe("review");
    expect(previews[4].queue).toBe("review");
    expect(previews[4].reps).toBe(1);
  });

  it("matches Anki Hard rule on step >= 1 (repeats current step) and single-step 1.5x cap", () => {
    const t0 = Date.UTC(2027, 0, 15, 10, 0, 0);
    // Step 0 -> Good -> Step 1 (10m)
    const step1 = reviewCardWithFsrs(makeNewCard(t0), DEFAULT_CFG, 3, t0);
    expect(step1.state).toBe("learning");
    expect(step1.learningStep).toBe(1);

    const t1 = step1.dueAt;
    const pStep1 = previewCardRatings(
      { ...makeNewCard(t0), ...step1 },
      DEFAULT_CFG,
      t1,
    );
    // On step 1 (10m), Anki Hard repeats the current 10m step (not 5.5m!)
    expect(pStep1[1].intervalLabel).toBe("1m");
    expect(pStep1[1].learningStep).toBe(0);
    expect(pStep1[2].intervalLabel).toBe("10m");
    expect(pStep1[2].learningStep).toBe(1);
    expect(pStep1[2].state).toBe("learning");
    expect(pStep1[3].state).toBe("review");
    expect(pStep1[4].state).toBe("review");
    expect(pStep1[4].dueAt).toBeGreaterThan(pStep1[3].dueAt);

    // Single-step 5d: Hard = min(5d * 1.5, 5d + 1d) = 6d
    const singleDayCfg: DeckScheduleConfig = {
      ...DEFAULT_CFG,
      learningSteps: ["5d"],
    };
    const pSingle = previewCardRatings(makeNewCard(t0), singleDayCfg, t0);
    expect(pSingle[1].intervalLabel).toBe("5d");
    expect(pSingle[2].intervalLabel).toBe("6d");
    expect(pSingle[2].state).toBe("learning");
  });

  it("keeps interday learning steps (e.g. 1d) in learning state until final step graduates", () => {
    const t0 = Date.UTC(2027, 0, 15, 10, 0, 0);
    const dayStepCfg: DeckScheduleConfig = {
      ...DEFAULT_CFG,
      learningSteps: ["1m", "10m", "1d"],
    };
    const s1 = reviewCardWithFsrs(makeNewCard(t0), dayStepCfg, 3, t0);
    expect(s1.state).toBe("learning");
    expect(s1.learningStep).toBe(1);
    expect(s1.intervalLabel).toBe("10m");

    const s2 = reviewCardWithFsrs(
      { ...makeNewCard(t0), ...s1 },
      dayStepCfg,
      3,
      s1.dueAt,
    );
    expect(s2.state).toBe("learning");
    expect(s2.queue).toBe("learning");
    expect(s2.learningStep).toBe(2);
    expect(s2.intervalLabel).toBe("1d");

    // Passing the final 1d step graduates to review
    const s3 = reviewCardWithFsrs(
      { ...makeNewCard(t0), ...s2 },
      dayStepCfg,
      3,
      s2.dueAt,
    );
    expect(s3.state).toBe("review");
    expect(s3.queue).toBe("review");
    expect(s3.learningStep).toBe(0);
  });

  it("honors explicit empty learningSteps/relearningSteps (FSRS-native scheduling)", () => {
    const t0 = Date.UTC(2027, 0, 15, 10, 0, 0);
    const emptyCfg: DeckScheduleConfig = {
      ...DEFAULT_CFG,
      learningSteps: [],
      relearningSteps: [],
    };
    const good = reviewCardWithFsrs(makeNewCard(t0), emptyCfg, 3, t0);
    expect(good.state).toBe("review");
    expect(good.scheduledDays).toBeGreaterThanOrEqual(1);

    // Lapsing with empty relearning steps increments lapses and schedules via FSRS
    const lapsed = reviewCardWithFsrs(
      { ...makeNewCard(t0), ...good },
      emptyCfg,
      1,
      good.dueAt,
    );
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.state).toBe("review");
    expect(lapsed.dueAt).toBeGreaterThan(good.dueAt);
  });

  it("transitions new -> review on Easy and increments lapses on Again after graduating", () => {
    const t0 = Date.UTC(2027, 0, 1, 9, 0, 0);
    const graduated = reviewCardWithFsrs(makeNewCard(t0), DEFAULT_CFG, 4, t0);
    expect(graduated.state).toBe("review");
    expect(graduated.reps).toBe(1);
    expect(graduated.lapses).toBe(0);
    expect(graduated.stability).toBeGreaterThan(0);
    expect(graduated.difficulty).toBeGreaterThanOrEqual(1);
    expect(graduated.difficulty).toBeLessThanOrEqual(10);

    // Simulate reviewing again 5 days later and lapsing (Again = 1)
    const t1 = t0 + 5 * 86_400_000;
    const lapsed = reviewCardWithFsrs(
      {
        cardId: "card_1",
        state: graduated.state,
        dueAt: graduated.dueAt,
        stability: graduated.stability,
        difficulty: graduated.difficulty,
        scheduledDays: graduated.scheduledDays,
        learningStep: graduated.learningStep,
        reps: graduated.reps,
        lapses: graduated.lapses,
        lastReviewAt: graduated.lastReviewAt,
      },
      DEFAULT_CFG,
      1,
      t1,
    );
    expect(lapsed.state).toBe("relearning");
    expect(lapsed.queue).toBe("learning");
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.elapsedDays).toBeCloseTo(5, 3);
  });

  it("honors timezone offset and 4 AM rollover hour for Anki study day keys and FSRS elapsed days", () => {
    // 2027-01-02 02:30 IST (UTC+5:30 = +330m) is 2027-01-01 21:00 UTC -> before 4 AM rollover => still 2027-01-01
    const beforeRollover = Date.UTC(2027, 0, 1, 21, 0, 0);
    expect(computeStudyDayKey(beforeRollover, 330, 4)).toBe("2027-01-01");

    // 2027-01-02 04:30 IST is 2027-01-01 23:00 UTC -> past 4 AM rollover => 2027-01-02
    const afterRollover = Date.UTC(2027, 0, 1, 23, 0, 0);
    expect(computeStudyDayKey(afterRollover, 330, 4)).toBe("2027-01-02");
    expect(
      computeStudyDayIndex(afterRollover, 330, 4) -
        computeStudyDayIndex(beforeRollover, 330, 4),
    ).toBe(1);

    const endMs = computeEndOfStudyDayMs(afterRollover, 330, 4);
    expect(endMs).toBeGreaterThan(afterRollover);
    expect(endMs - afterRollover).toBeLessThanOrEqual(86_400_000);

    const istCfg: DeckScheduleConfig = {
      ...DEFAULT_CFG,
      tzOffsetMinutes: 330,
      rolloverHour: 4,
    };

    // 10-minute learning step crossing 00:00 UTC (5:25 AM -> 5:35 AM IST) must
    // match a same-UTC-day 10m step (elapsedDays = 0, not 1!)
    const tCross1 = Date.UTC(2027, 0, 1, 23, 55, 0);
    const tCross2 = Date.UTC(2027, 0, 2, 0, 5, 0);
    const crossStep1 = reviewCardWithFsrs(
      makeNewCard(tCross1),
      istCfg,
      3,
      tCross1,
    );
    const crossGrad = reviewCardWithFsrs(
      { ...makeNewCard(tCross1), ...crossStep1 },
      istCfg,
      3,
      tCross2,
    );

    const tSame1 = Date.UTC(2027, 0, 1, 10, 0, 0);
    const tSame2 = Date.UTC(2027, 0, 1, 10, 10, 0);
    const sameStep1 = reviewCardWithFsrs(
      makeNewCard(tSame1),
      istCfg,
      3,
      tSame1,
    );
    const sameGrad = reviewCardWithFsrs(
      { ...makeNewCard(tSame1), ...sameStep1 },
      istCfg,
      3,
      tSame2,
    );
    expect(crossGrad.stability).toBeCloseTo(sameGrad.stability, 6);
    expect(crossGrad.scheduledDays).toBe(sameGrad.scheduledDays);

    // Review card from 10:00 AM IST Jan 1 reviewed next study day at 5:00 AM IST Jan 2
    // (same UTC day!) must match 10:00 AM IST Jan 2 (elapsedDays = 1, not 0!)
    const tMorn1 = Date.UTC(2027, 0, 1, 4, 30, 0); // 10:00 AM IST Jan 1
    const tEarlyNext = Date.UTC(2027, 0, 1, 23, 30, 0); // 5:00 AM IST Jan 2
    const tLateNext = Date.UTC(2027, 0, 2, 4, 30, 0); // 10:00 AM IST Jan 2
    const revCard: StoredCardSchedule = {
      cardId: "c_ist",
      state: "review",
      dueAt: tMorn1 + 86_400_000,
      lastReviewAt: tMorn1,
      stability: 2.3,
      difficulty: 5.2,
      scheduledDays: 1,
      learningStep: 0,
      reps: 2,
      lapses: 0,
    };
    const rEarly = reviewCardWithFsrs(revCard, istCfg, 3, tEarlyNext);
    const rLate = reviewCardWithFsrs(revCard, istCfg, 3, tLateNext);
    expect(rEarly.stability).toBeCloseTo(rLate.stability, 6);
    expect(rEarly.scheduledDays).toBe(rLate.scheduledDays);
  });

  it("defensively handles malformed imported states, clock skew, and custom FSRS weights without crashing", () => {
    const t0 = Date.UTC(2027, 0, 15, 10, 0, 0);

    // 1. Imported learning card with no lastReviewAt and future dueAt
    const futureLearn: StoredCardSchedule = {
      cardId: "c_imp_learn",
      state: "learning",
      dueAt: t0 + 2 * 86_400_000,
      lastReviewAt: undefined,
      stability: 0,
      difficulty: 0,
      scheduledDays: 0,
      learningStep: 0,
      reps: 1,
      lapses: 0,
    };
    expect(() =>
      previewCardRatings(futureLearn, DEFAULT_CFG, t0),
    ).not.toThrow();

    // 2. Clock skew: lastReviewAt > nowMs
    const skewed: StoredCardSchedule = {
      cardId: "c_skew",
      state: "review",
      dueAt: t0,
      lastReviewAt: t0 + 3 * 86_400_000,
      stability: 5,
      difficulty: 5,
      scheduledDays: 5,
      learningStep: 0,
      reps: 3,
      lapses: 0,
    };
    const pSkew = previewCardRatings(skewed, DEFAULT_CFG, t0);
    expect(pSkew[3].dueAt).toBeGreaterThan(t0);

    // 3. Partial memory state (s > 0, d = 0) and tiny stability (< 0.001)
    const partial: StoredCardSchedule = {
      cardId: "c_partial",
      state: "review",
      dueAt: t0,
      lastReviewAt: t0 - 5 * 86_400_000,
      stability: 0.0002,
      difficulty: 0,
      scheduledDays: 5,
      learningStep: 0,
      reps: 2,
      lapses: 0,
    };
    const pPartial = previewCardRatings(partial, DEFAULT_CFG, t0);
    expect(Number.isFinite(pPartial[3].stability)).toBe(true);
    expect(pPartial[3].difficulty).toBeGreaterThanOrEqual(1);
    expect(pPartial[3].difficulty).toBeLessThanOrEqual(10);

    // 4. Out-of-bounds custom 21-param weights (e.g. decay = 0) must be clipped safely
    const badWeightsCfg: DeckScheduleConfig = {
      ...DEFAULT_CFG,
      fsrsWeights: new Array(21).fill(0),
    };
    const pWeights = previewCardRatings(makeNewCard(t0), badWeightsCfg, t0);
    expect(Number.isFinite(pWeights[4].dueAt)).toBe(true);
    expect(pWeights[4].dueAt).toBeGreaterThan(t0);

    // 5. LearningStep exceeding shortened learningSteps array
    const highStep: StoredCardSchedule = {
      cardId: "c_high_step",
      state: "learning",
      dueAt: t0,
      lastReviewAt: t0 - 60_000,
      stability: 2.3,
      difficulty: 5,
      scheduledDays: 0,
      learningStep: 5,
      reps: 3,
      lapses: 0,
    };
    const pHigh = previewCardRatings(highStep, DEFAULT_CFG, t0);
    expect(pHigh[1].state).toBe("learning");
    expect(pHigh[1].learningStep).toBe(0);
    expect(pHigh[3].state).toBe("review");
  });

  it("matches preview and actual outcomes bit-for-bit with fuzz enabled across an 800-card multi-year simulation", () => {
    const fuzzCfg: DeckScheduleConfig = {
      ...DEFAULT_CFG,
      enableFuzz: true,
      tzOffsetMinutes: 330,
      rolloverHour: 4,
    };
    let seed = 1337;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < 800; i++) {
      let now = Date.UTC(2027, 0, 1, 6, 0, 0) + i * 3_600_000;
      let card = makeNewCard(now, `german_card_${i}`);

      for (let rev = 0; rev < 12; rev++) {
        const previews = previewCardRatings(card, fuzzCfg, now);
        expect(previews[1].dueAt).toBeLessThanOrEqual(previews[2].dueAt);
        expect(previews[2].dueAt).toBeLessThanOrEqual(previews[3].dueAt);
        expect(previews[3].dueAt).toBeLessThanOrEqual(previews[4].dueAt);

        const r = rand();
        const grade: ReviewGrade =
          r < 0.12 ? 1 : r < 0.25 ? 2 : r < 0.85 ? 3 : 4;
        const actual = reviewCardWithFsrs(card, fuzzCfg, grade, now);

        expect(actual.dueAt).toBe(previews[grade].dueAt);
        expect(actual.stability).toBe(previews[grade].stability);
        expect(actual.difficulty).toBe(previews[grade].difficulty);
        expect(actual.intervalLabel).toBe(previews[grade].intervalLabel);
        expect(actual.stability).toBeGreaterThanOrEqual(0.001);
        expect(actual.stability).toBeLessThanOrEqual(36500);
        expect(actual.difficulty).toBeGreaterThanOrEqual(1);
        expect(actual.difficulty).toBeLessThanOrEqual(10);

        card = {
          cardId: card.cardId,
          state: actual.state,
          dueAt: actual.dueAt,
          stability: actual.stability,
          difficulty: actual.difficulty,
          scheduledDays: actual.scheduledDays,
          learningStep: actual.learningStep,
          reps: actual.reps,
          lapses: actual.lapses,
          lastReviewAt: actual.lastReviewAt,
        };
        now = actual.dueAt + Math.floor(rand() * 12 * 3_600_000);
      }
    }
  });
});
