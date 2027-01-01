import type { GenericMutationCtx, GenericQueryCtx } from "convex/server";
import type { DataModel, Id } from "./_generated/dataModel";
import { appError } from "./errors";

type ReadCtx = GenericQueryCtx<DataModel> | GenericMutationCtx<DataModel>;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export function isAllowedRasterImageMime(contentType?: string | null): boolean {
  if (!contentType) return false;
  const base = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return ALLOWED_IMAGE_MIME_TYPES.has(base);
}

/** Allow only http:// and https:// URLs (blocks javascript:, data:, vbscript:, file:, etc.). */
export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function assertSafeHttpUrl(raw: string, label = "URL"): string {
  const trimmed = raw.trim();
  if (!isSafeHttpUrl(trimmed)) {
    throw appError(
      "INVALID_INPUT",
      `${label} must start with https:// or http://.`,
    );
  }
  return trimmed;
}

function isPrivateOrLoopbackHost(rawHost: string): boolean {
  // Strip IPv6 brackets from URL.hostname (e.g. "[::1]" -> "::1").
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    return true;
  }

  // Reject decimal / hex / octal single-number IP encodings (e.g. 2130706433, 0x7f000001).
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/.test(host)) {
    return true;
  }

  // IPv4-mapped IPv6: both dotted (::ffff:127.0.0.1) and WHATWG URL hex form (::ffff:7f00:1)
  const v4MappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  let ipToCheck = host;
  if (v4MappedDotted) {
    ipToCheck = v4MappedDotted[1];
  } else if (v4MappedHex) {
    const hi = parseInt(v4MappedHex[1], 16);
    const lo = parseInt(v4MappedHex[2], 16);
    ipToCheck = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }

  // IPv4 private, loopback, link-local, CGNAT, and unspecified ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ipToCheck);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 ULA (fc00::/7), link-local (fe80::/10)
  if (/^(fc|fd|fe[89ab])[0-9a-f]*:/i.test(host)) {
    return true;
  }

  return false;
}

export function isSafePublicUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    return !isPrivateOrLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function assertSafePublicUrl(raw: string, label = "URL"): string {
  const trimmed = raw.trim();
  if (!isSafePublicUrl(trimmed)) {
    throw appError(
      "INVALID_INPUT",
      `${label} must be a public http:// or https:// address.`,
    );
  }
  return trimmed;
}

/** Validate a Web Push endpoint URL (must be HTTPS and public). */
export function assertSafePushEndpoint(raw: string): string {
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== "https:" ||
      isPrivateOrLoopbackHost(parsed.hostname)
    ) {
      throw new Error("Invalid endpoint");
    }
    return trimmed;
  } catch {
    throw appError("INVALID_INPUT", "Invalid push notification endpoint URL.");
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function randomHex(byteCount = 24): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function assertOwnsCollections(
  ctx: ReadCtx,
  userId: Id<"users">,
  collectionId?: Id<"collections"> | null,
  collectionIds?: Id<"collections">[],
): Promise<void> {
  const toCheck = new Set<Id<"collections">>();
  if (collectionId) toCheck.add(collectionId);
  if (collectionIds) {
    for (const id of collectionIds) toCheck.add(id);
  }
  for (const id of toCheck) {
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId || col.archivedAt !== undefined) {
      throw appError(
        "NOT_FOUND",
        "That collection no longer exists. Refresh the page and try again.",
      );
    }
  }
}

/**
 * Normalize highlight collection fields so `collectionId` and `collectionIds`
 * always stay aligned across web, extension, and MCP writes.
 */
export function normalizeHighlightCollections(
  collectionId?: Id<"collections"> | null,
  collectionIds?: Id<"collections">[],
): {
  collectionId?: Id<"collections">;
  collectionIds?: Id<"collections">[];
} {
  if (collectionIds !== undefined) {
    const deduped = Array.from(new Set(collectionIds));
    return {
      collectionId: deduped[0] ?? undefined,
      collectionIds: deduped.length > 0 ? deduped : undefined,
    };
  }
  if (collectionId === null) {
    return { collectionId: undefined, collectionIds: undefined };
  }
  if (collectionId !== undefined) {
    return { collectionId, collectionIds: [collectionId] };
  }
  return {};
}

export function highlightMatchesCollection(
  h: {
    collectionId?: Id<"collections">;
    collectionIds?: Id<"collections">[];
  },
  collectionId: Id<"collections">,
): boolean {
  if (h.collectionId === collectionId) return true;
  return (
    Array.isArray(h.collectionIds) && h.collectionIds.includes(collectionId)
  );
}

export function promoteRemainingCollectionIds(
  currentPrimary: Id<"collections"> | undefined,
  currentList: Id<"collections">[] | undefined,
  removedId: Id<"collections">,
): {
  changed: boolean;
  collectionId: Id<"collections"> | undefined;
  collectionIds: Id<"collections">[] | undefined;
} {
  const nextList = currentList
    ? currentList.filter((cid) => cid !== removedId)
    : undefined;
  const listChanged =
    currentList !== undefined &&
    nextList !== undefined &&
    nextList.length !== currentList.length;
  const primaryChanged = currentPrimary === removedId;

  if (!listChanged && !primaryChanged) {
    return {
      changed: false,
      collectionId: currentPrimary,
      collectionIds: currentList,
    };
  }

  const nextPrimary = primaryChanged ? nextList?.[0] : currentPrimary;
  return {
    changed: true,
    collectionId: nextPrimary,
    collectionIds: nextList && nextList.length > 0 ? nextList : undefined,
  };
}

export function assertValidClip(args: {
  sourceType?: "web" | "youtube";
  youtubeVideoId?: string;
  clipStart?: number;
  clipEnd?: number;
}): void {
  if (args.sourceType !== "youtube") return;
  if (!args.youtubeVideoId?.trim()) {
    throw appError(
      "INVALID_INPUT",
      "We couldn’t identify the YouTube video for this clip. Please reload the page and try again.",
    );
  }
  if (args.clipStart === undefined || args.clipEnd === undefined) {
    throw appError(
      "INVALID_INPUT",
      "Mark both the start and end of the clip before saving.",
    );
  }
  if (
    !Number.isFinite(args.clipStart) ||
    !Number.isFinite(args.clipEnd) ||
    args.clipStart < 0 ||
    args.clipEnd <= args.clipStart
  ) {
    throw appError(
      "INVALID_INPUT",
      "The clip’s end time needs to be after its start time.",
    );
  }
}

/** Read a fetch Response body up to `maxBytes` to avoid unbounded memory usage. */
export async function readResponseTextLimited(
  res: Response,
  maxBytes: number,
): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let result = "";
  try {
    while (bytesRead < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      const remaining = maxBytes - bytesRead;
      if (value.byteLength <= remaining) {
        result += decoder.decode(value, { stream: true });
        bytesRead += value.byteLength;
      } else {
        result += decoder.decode(value.subarray(0, remaining), {
          stream: false,
        });
        bytesRead = maxBytes;
        break;
      }
    }
    result += decoder.decode();
    return result;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
