import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EX_LIBRIS_MARKS,
  INK_FLOURISH_EVENT,
  isDogEared,
  isMidnightOilActive,
  matchesColophonQuery,
  readDogEars,
  toggleDogEar,
  triggerInkFlourish,
} from "../../web/src/lib/easterEggs";

describe("web/src/lib/easterEggs", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("exposes all classic Ex Libris ornaments including the Margin Hare", () => {
    const ids = EX_LIBRIS_MARKS.map((m) => m.id);
    expect(ids).toEqual(["manicule", "pilcrow", "fleuron", "aldus", "hare"]);
  });

  it("matches Colophon trigger queries without surfacing on empty or unrelated input", () => {
    expect(matchesColophonQuery("")).toBe(false);
    expect(matchesColophonQuery("co")).toBe(false);
    expect(matchesColophonQuery("tasks")).toBe(false);
    expect(matchesColophonQuery("colophon")).toBe(true);
    expect(matchesColophonQuery("COLOPH")).toBe(true);
    expect(matchesColophonQuery("ex libris")).toBe(true);
    expect(matchesColophonQuery("imprint")).toBe(true);
    expect(matchesColophonQuery("marginalia")).toBe(true);
  });

  it("activates Midnight Oil Mode only between 00:00 and 03:59 in dark mode", () => {
    const midnight = new Date(2027, 0, 2, 0, 15, 0);
    const threeAm = new Date(2027, 0, 2, 3, 59, 0);
    const fourAm = new Date(2027, 0, 2, 4, 0, 0);
    const evening = new Date(2027, 0, 2, 23, 30, 0);

    expect(isMidnightOilActive(midnight, "dark", "")).toBe(true);
    expect(isMidnightOilActive(threeAm, "dark", "")).toBe(true);
    expect(isMidnightOilActive(midnight, "light", "")).toBe(false);
    expect(isMidnightOilActive(fourAm, "dark", "")).toBe(false);
    expect(isMidnightOilActive(evening, "dark", "")).toBe(false);
    // Live preview query works only in dark mode
    expect(isMidnightOilActive(evening, "dark", "?midnight=1")).toBe(true);
    expect(isMidnightOilActive(evening, "light", "?midnight=1")).toBe(false);
  });

  it("toggles and persists paper dog-ears per item safely", () => {
    expect(isDogEared("hl:123")).toBe(false);
    expect(toggleDogEar("hl:123")).toBe(true);
    expect(isDogEared("hl:123")).toBe(true);
    expect(readDogEars()).toEqual(["hl:123"]);

    expect(toggleDogEar("hl:456")).toBe(true);
    expect(readDogEars()).toEqual(["hl:456", "hl:123"]);

    expect(toggleDogEar("hl:123")).toBe(false);
    expect(isDogEared("hl:123")).toBe(false);
    expect(isDogEared("hl:456")).toBe(true);

    // Recovers cleanly from corrupted localStorage
    localStorage.setItem("marginalia.dogEars", "{not-json");
    expect(readDogEars()).toEqual([]);
  });

  it("dispatches the ink flourish custom event cleanly", () => {
    const listener = vi.fn();
    window.addEventListener(INK_FLOURISH_EVENT, listener);
    triggerInkFlourish("pomodoro");
    expect(listener).toHaveBeenCalledTimes(1);
    const evt = listener.mock.calls[0]?.[0] as CustomEvent<{ reason: string }>;
    expect(evt.detail.reason).toBe("pomodoro");
    window.removeEventListener(INK_FLOURISH_EVENT, listener);
  });
});
