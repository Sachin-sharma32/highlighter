import { beforeEach, describe, expect, it } from "vitest";
import {
  readMarginaliaTarget,
  stripMarginaliaTarget,
  withMarginaliaTarget,
} from "../../extension/src/lib/urls";
import {
  buildDefaultClipRange,
  formatClipTime,
  getYouTubeVideoId,
  isYouTubeWatchUrl,
  youtubeWatchUrl,
} from "../../extension/src/lib/youtube";
import {
  findAnchoredRange,
  rangeOffsets,
} from "../../extension/src/content/anchor";

describe("extension/src/lib/urls", () => {
  it("appends, reads, and strips #marginalia target while preserving other hash params", () => {
    const base = "https://example.com/article?ref=1#section=intro";
    const targeted = withMarginaliaTarget(base, "hl_abc123");
    expect(targeted).toBe(
      "https://example.com/article?ref=1#section=intro&marginalia=hl_abc123",
    );
    expect(readMarginaliaTarget(targeted)).toBe("hl_abc123");
    expect(stripMarginaliaTarget(targeted)).toBe(base);
  });

  it("replaces an existing marginalia hash without duplicating it", () => {
    const once = withMarginaliaTarget("https://example.com/post", "first");
    const twice = withMarginaliaTarget(once, "second");
    expect(twice).toBe("https://example.com/post#marginalia=second");
    expect(readMarginaliaTarget(twice)).toBe("second");
    expect(stripMarginaliaTarget(twice)).toBe("https://example.com/post");
  });

  it("handles malformed URLs gracefully", () => {
    expect(readMarginaliaTarget("not-a-url#marginalia=id99")).toBe("id99");
    expect(stripMarginaliaTarget("not-a-url#marginalia=id99")).toBe(
      "not-a-url",
    );
    expect(stripMarginaliaTarget("")).toBe("");
  });
});

describe("extension/src/lib/youtube", () => {
  it("extracts video IDs from watch, mobile, youtu.be, embed, and shorts URLs", () => {
    expect(
      getYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    ).toBe("dQw4w9WgXcQ");
    expect(getYouTubeVideoId("https://m.youtube.com/watch?v=abc123XYZ")).toBe(
      "abc123XYZ",
    );
    expect(getYouTubeVideoId("https://youtu.be/shortId99?t=12")).toBe(
      "shortId99",
    );
    expect(getYouTubeVideoId("https://www.youtube.com/embed/emb123")).toBe(
      "emb123",
    );
    expect(getYouTubeVideoId("https://www.youtube.com/shorts/sht456")).toBe(
      "sht456",
    );
    expect(getYouTubeVideoId("https://example.com/watch?v=nope")).toBeNull();
    expect(isYouTubeWatchUrl("https://youtu.be/abc")).toBe(true);
    expect(isYouTubeWatchUrl("https://example.com")).toBe(false);
  });

  it("builds watch URLs, default clip windows, and formatted timestamps", () => {
    expect(youtubeWatchUrl("vid123", 85.9)).toBe(
      "https://www.youtube.com/watch?v=vid123&t=85s",
    );
    expect(buildDefaultClipRange(10, 50)).toEqual({ start: 0, end: 40 });
    expect(buildDefaultClipRange(45, 50)).toEqual({ start: 15, end: 50 });
    expect(formatClipTime(0)).toBe("0:00");
    expect(formatClipTime(95)).toBe("1:35");
    expect(formatClipTime(3661)).toBe("1:01:01");
  });
});

describe("extension/src/content/anchor", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("computes offsets and re-anchors highlights accurately across DOM nodes", () => {
    document.body.innerHTML = `
      <article>
        <p id="p1">First paragraph with repeated phrase: keep it simple.</p>
        <p id="p2">Second paragraph with repeated phrase: keep it simple. Followed by unique ending.</p>
      </article>
      <div id="marginalia-host">DO_NOT_INCLUDE_SHADOW_HOST</div>
    `;

    const p2Text = document.getElementById("p2")!.firstChild as Text;
    const raw = p2Text.textContent!;
    const idx = raw.indexOf("keep it simple.");
    const range = document.createRange();
    range.setStart(p2Text, idx);
    range.setEnd(p2Text, idx + "keep it simple.".length);

    const offsets = rangeOffsets(range);
    expect(offsets).not.toBeNull();
    // Should exclude #marginalia-host content
    expect(offsets!.documentText).not.toContain("DO_NOT_INCLUDE_SHADOW_HOST");

    // 1. Exact offset match
    const restoredExact = findAnchoredRange({
      text: "keep it simple.",
      anchorStart: offsets!.start,
      anchorEnd: offsets!.end,
    });
    expect(restoredExact?.toString()).toBe("keep it simple.");
    expect(restoredExact?.startContainer).toBe(p2Text);

    // 2. Disambiguate second occurrence even when DOM shifts (stale offsets) via prefix/suffix
    const banner = document.createElement("div");
    banner.textContent = "Breaking news banner prepended at top of page. ";
    document.body.prepend(banner);

    const restoredShifted = findAnchoredRange({
      text: "keep it simple.",
      anchorPrefix: "Second paragraph with repeated phrase: ",
      anchorSuffix: " Followed by unique ending.",
      anchorStart: offsets!.start,
      anchorEnd: offsets!.end,
    });
    expect(restoredShifted?.toString()).toBe("keep it simple.");
    expect(restoredShifted?.startContainer).toBe(p2Text);
  });
});
