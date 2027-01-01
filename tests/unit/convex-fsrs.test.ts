import { describe, expect, it } from "vitest";
import {
  computeEndOfStudyDayMs,
  computeStudyDayKey,
  formatIntervalLabel,
  previewCardRatings,
  reviewCardWithFsrs,
  sanitizeSteps,
  type DeckScheduleConfig,
  type StoredCardSchedule,
} from "../../convex/fsrsEngine";

const DEFAULT_CFG: DeckScheduleConfig = {
  desiredRetention: 0.9,
  learningSteps: ["1m", "10m"],
  relearningSteps: ["10m"],
  maximumInterval: 36500,
  enableFuzz: false,
};

function makeNewCard(nowMs: number): StoredCardSchedule {
  return {
    cardId: "card_1",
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

    // Easy graduates a new card immediately into review queue
    expect(previews[4].state).toBe("review");
    expect(previews[4].queue).toBe("review");
    expect(previews[4].reps).toBe(1);
    expect(previews[4].intervalLabel.length).toBeGreaterThan(0);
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

  it("honors timezone offset and 4 AM rollover hour for Anki study day keys", () => {
    // 2027-01-02 02:30 IST (UTC+5:30 = +330m) is 2027-01-01 21:00 UTC -> before 4 AM rollover => still 2027-01-01
    const beforeRollover = Date.UTC(2027, 0, 1, 21, 0, 0);
    expect(computeStudyDayKey(beforeRollover, 330, 4)).toBe("2027-01-01");

    // 2027-01-02 04:30 IST is 2027-01-01 23:00 UTC -> past 4 AM rollover => 2027-01-02
    const afterRollover = Date.UTC(2027, 0, 1, 23, 0, 0);
    expect(computeStudyDayKey(afterRollover, 330, 4)).toBe("2027-01-02");

    // End of study day is strictly in the future and <= 24h away
    const endMs = computeEndOfStudyDayMs(afterRollover, 330, 4);
    expect(endMs).toBeGreaterThan(afterRollover);
    expect(endMs - afterRollover).toBeLessThanOrEqual(86_400_000);
  });
});
