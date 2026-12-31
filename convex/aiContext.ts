import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import { noteContentToText } from "./noteFormat";

export function formatClipTimestamp(seconds?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const getNoteForAi = internalQuery({
  args: {
    userId: v.id("users"),
    id: v.id("notes"),
  },
  handler: async (ctx, { userId, id }) => {
    const note = await ctx.db.get(id);
    if (!note || note.userId !== userId) return null;
    if (note.type === "whiteboard") {
      return {
        id: note._id,
        title: note.title || "Untitled whiteboard",
        type: "whiteboard" as const,
        text: "[Whiteboard canvas]",
      };
    }
    return {
      id: note._id,
      title: note.title || "Untitled note",
      type: "note" as const,
      text: noteContentToText(note.content, "note").slice(0, 14000),
    };
  },
});

export const getHighlightForAi = internalQuery({
  args: {
    userId: v.id("users"),
    id: v.id("highlights"),
  },
  handler: async (ctx, { userId, id }) => {
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId) return null;

    // Include sibling highlights/clips from the same source URL or video.
    const sameSource = await ctx.db
      .query("highlights")
      .withIndex("by_user_url", (q) => q.eq("userId", userId).eq("url", h.url))
      .collect();

    const siblings = sameSource
      .filter((row) => row._id !== h._id)
      .slice(0, 10)
      .map((row) => ({
        text: row.text,
        note: row.note,
        tags: row.tags,
        clipStart: row.clipStart,
        clipEnd: row.clipEnd,
        transcript: row.transcript?.slice(0, 1500),
      }));

    return {
      id: h._id,
      url: h.url,
      title: h.title,
      author: h.author,
      text: h.text,
      textContext: h.textContext,
      anchorPrefix: h.anchorPrefix,
      anchorSuffix: h.anchorSuffix,
      note: h.note,
      tags: h.tags,
      isInbox: !h.collectionId,
      sourceType: h.sourceType ?? "web",
      youtubeVideoId: h.youtubeVideoId,
      clipStart: h.clipStart,
      clipEnd: h.clipEnd,
      youtubeChannelTitle: h.youtubeChannelTitle,
      transcript: h.transcript?.slice(0, 6000),
      siblings,
    };
  },
});

function isSafePublicUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 1114111
        ? String.fromCodePoint(code)
        : " ";
    });
}

function extractReadableTextFromHtml(html: string): string {
  // Prefer <article> or <main> if present to reduce navigation/footer noise.
  const articleMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  let target = articleMatch ? articleMatch[1] : html;

  target = target
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|noscript|svg|nav|footer|header|aside|form|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|br)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return decodeHtmlEntities(target)
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

const MAX_WEBPAGE_CHARS = 7500;
const WEBPAGE_TIMEOUT_MS = 4500;

/**
 * Best-effort fetch of a public webpage's readable text to give supporting
 * background context for a highlighted passage. Returns null silently if the
 * site blocks scraping, times out, or isn't HTML/text.
 */
export async function fetchWebPageText(url: string): Promise<string | null> {
  if (!isSafePublicUrl(url)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBPAGE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Accept: "text/html,text/plain;q=0.9,*/*;q=0.1",
        "User-Agent": "Marginalia-Reader/1.0",
      },
    });
    if (!res.ok) return null;

    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (
      !contentType.includes("text/html") &&
      !contentType.includes("text/plain")
    ) {
      return null;
    }

    const raw = await res.text();
    const cleaned = contentType.includes("text/plain")
      ? raw.trim()
      : extractReadableTextFromHtml(raw);
    if (cleaned.length < 40) return null;

    return cleaned.slice(0, MAX_WEBPAGE_CHARS);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
