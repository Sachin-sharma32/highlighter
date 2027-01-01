import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import {
  assertSafeHttpUrl,
  assertSafePublicUrl,
  assertSafePushEndpoint,
  assertValidClip,
  constantTimeEqual,
  highlightMatchesCollection,
  isAllowedRasterImageMime,
  isSafeHttpUrl,
  isSafePublicUrl,
  normalizeHighlightCollections,
  promoteRemainingCollectionIds,
  randomHex,
  readResponseTextLimited,
  sha256Hex,
} from "../../convex/validators";

describe("convex/validators", () => {
  describe("MIME and URL safety", () => {
    it("allows raster image MIME types and rejects SVG / HTML / empty", () => {
      expect(isAllowedRasterImageMime("image/png")).toBe(true);
      expect(isAllowedRasterImageMime("image/jpeg; charset=binary")).toBe(true);
      expect(isAllowedRasterImageMime("IMAGE/WEBP")).toBe(true);
      expect(isAllowedRasterImageMime("image/svg+xml")).toBe(false);
      expect(isAllowedRasterImageMime("text/html")).toBe(false);
      expect(isAllowedRasterImageMime(null)).toBe(false);
      expect(isAllowedRasterImageMime(undefined)).toBe(false);
    });

    it("allows http/https URLs and blocks javascript/data/file URLs", () => {
      expect(isSafeHttpUrl("https://example.com/path")).toBe(true);
      expect(isSafeHttpUrl("http://localhost:5173/test")).toBe(true);
      expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
      expect(isSafeHttpUrl("data:text/html,<h1>x</h1>")).toBe(false);
      expect(isSafeHttpUrl("file:///etc/passwd")).toBe(false);
      expect(isSafeHttpUrl("not a url")).toBe(false);

      expect(assertSafeHttpUrl("  https://example.com  ")).toBe(
        "https://example.com",
      );
      expect(() => assertSafeHttpUrl("javascript:void(0)")).toThrow();
    });

    it("blocks private, loopback, link-local, CGNAT, and encoded SSRF hosts", () => {
      expect(isSafePublicUrl("https://api.example.com/v1")).toBe(true);
      expect(isSafePublicUrl("http://93.184.216.34/page")).toBe(true);

      const blocked = [
        "http://localhost:3210",
        "http://127.0.0.1:8080",
        "http://0.0.0.0",
        "http://10.0.0.1/internal",
        "http://172.16.0.5/",
        "http://172.31.255.254/",
        "http://192.168.1.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://100.64.0.1/",
        "http://[::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://[fc00::1]/",
        "http://[fe80::1]/",
        "http://2130706433/",
        "http://0x7f000001/",
        "http://service.internal/",
        "http://printer.local/",
        "ftp://example.com/file",
      ];
      for (const url of blocked) {
        expect(isSafePublicUrl(url), `expected blocked: ${url}`).toBe(false);
      }

      expect(assertSafePublicUrl("https://example.com")).toBe(
        "https://example.com",
      );
      expect(() =>
        assertSafePublicUrl("http://169.254.169.254/latest/meta-data/"),
      ).toThrow();
    });

    it("requires HTTPS and public host for Web Push endpoints", () => {
      expect(
        assertSafePushEndpoint("https://fcm.googleapis.com/fcm/send/abc"),
      ).toBe("https://fcm.googleapis.com/fcm/send/abc");
      expect(() =>
        assertSafePushEndpoint("http://fcm.googleapis.com/fcm/send/abc"),
      ).toThrow();
      expect(() => assertSafePushEndpoint("https://localhost/push")).toThrow();
    });
  });

  describe("crypto & hashing helpers", () => {
    it("produces deterministic lowercase SHA-256 hex", async () => {
      const hash = await sha256Hex("marginalia");
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(await sha256Hex("marginalia")).toBe(hash);
      expect(await sha256Hex("other")).not.toBe(hash);
    });

    it("generates cryptographically random hex strings of expected length", () => {
      const a = randomHex(16);
      const b = randomHex(16);
      expect(a).toMatch(/^[0-9a-f]{32}$/);
      expect(a).not.toBe(b);
    });

    it("compares strings in constant time", () => {
      expect(constantTimeEqual("secret123", "secret123")).toBe(true);
      expect(constantTimeEqual("secret123", "secret124")).toBe(false);
      expect(constantTimeEqual("short", "longer")).toBe(false);
    });
  });

  describe("collection normalization & promotion", () => {
    const c1 = "col_1" as Id<"collections">;
    const c2 = "col_2" as Id<"collections">;
    const c3 = "col_3" as Id<"collections">;

    it("normalizes single, multi, and null collection inputs", () => {
      expect(normalizeHighlightCollections(c1)).toEqual({
        collectionId: c1,
        collectionIds: [c1],
      });
      expect(normalizeHighlightCollections(null)).toEqual({
        collectionId: undefined,
        collectionIds: undefined,
      });
      expect(normalizeHighlightCollections(undefined, [c1, c2, c1])).toEqual({
        collectionId: c1,
        collectionIds: [c1, c2],
      });
      expect(normalizeHighlightCollections(undefined, [])).toEqual({
        collectionId: undefined,
        collectionIds: undefined,
      });
    });

    it("matches highlights by primary or secondary collectionIds", () => {
      expect(highlightMatchesCollection({ collectionId: c1 }, c1)).toBe(true);
      expect(
        highlightMatchesCollection(
          { collectionId: c1, collectionIds: [c1, c2] },
          c2,
        ),
      ).toBe(true);
      expect(highlightMatchesCollection({ collectionId: c1 }, c3)).toBe(false);
    });

    it("promotes the next collection when removing the primary collection", () => {
      expect(promoteRemainingCollectionIds(c1, [c1, c2], c1)).toEqual({
        changed: true,
        collectionId: c2,
        collectionIds: [c2],
      });
      expect(promoteRemainingCollectionIds(c1, [c1], c1)).toEqual({
        changed: true,
        collectionId: undefined,
        collectionIds: undefined,
      });
      expect(promoteRemainingCollectionIds(c1, [c1, c2], c3)).toEqual({
        changed: false,
        collectionId: c1,
        collectionIds: [c1, c2],
      });
    });
  });

  describe("YouTube clip validation and bounded response reads", () => {
    it("validates YouTube clips and ignores web highlights", () => {
      expect(() => assertValidClip({ sourceType: "web" })).not.toThrow();
      expect(() =>
        assertValidClip({
          sourceType: "youtube",
          youtubeVideoId: "dQw4w9WgXcQ",
          clipStart: 10,
          clipEnd: 45,
        }),
      ).not.toThrow();

      expect(() =>
        assertValidClip({
          sourceType: "youtube",
          youtubeVideoId: "",
          clipStart: 10,
          clipEnd: 45,
        }),
      ).toThrow();
      expect(() =>
        assertValidClip({
          sourceType: "youtube",
          youtubeVideoId: "abc",
          clipStart: 45,
          clipEnd: 45,
        }),
      ).toThrow();
      expect(() =>
        assertValidClip({
          sourceType: "youtube",
          youtubeVideoId: "abc",
          clipStart: -5,
          clipEnd: 10,
        }),
      ).toThrow();
    });

    it("truncates streamed fetch responses cleanly at maxBytes", async () => {
      const res = new Response("0123456789abcdefghij");
      const text = await readResponseTextLimited(res, 10);
      expect(text).toBe("0123456789");
    });
  });
});
