import { getYouTubeVideoId } from "../lib/youtube";
import type { PageContextSnapshot } from "../lib/messages";

const MAX_PAGE_TEXT = 14_000;
const MAX_SELECTION_TEXT = 2_000;

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "CANVAS",
  "NAV",
  "FOOTER",
  "HEADER",
  "ASIDE",
  "IFRAME",
]);

function extractReadableText(root: Element): string {
  const parts: string[] = [];
  let length = 0;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest("#marginalia-host, #marginalia-todo-host")) {
        return NodeFilter.FILTER_REJECT;
      }
      let cur: HTMLElement | null = parent;
      while (cur && cur !== document.body) {
        if (SKIP_TAGS.has(cur.tagName)) return NodeFilter.FILTER_REJECT;
        if (cur.getAttribute("aria-hidden") === "true") {
          return NodeFilter.FILTER_REJECT;
        }
        cur = cur.parentElement;
      }
      const value = node.nodeValue?.trim();
      if (!value) return NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let current = walker.nextNode();
  while (current && length < MAX_PAGE_TEXT) {
    const cleaned = (current.nodeValue ?? "").replace(/\s+/g, " ").trim();
    if (cleaned) {
      parts.push(cleaned);
      length += cleaned.length + 1;
    }
    current = walker.nextNode();
  }

  return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, MAX_PAGE_TEXT);
}

/**
 * Extracts active tab context safely without mutating the page DOM.
 * Works across articles, docs, PDF HTML views, and YouTube watch pages.
 */
export function collectPageContext(): PageContextSnapshot {
  const url = location.href;
  const title = document.title || url;
  const isYouTube = Boolean(getYouTubeVideoId(url));

  const selection = (window.getSelection()?.toString() ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SELECTION_TEXT);

  let currentTimeSeconds: number | undefined;
  if (isYouTube) {
    const video = document.querySelector<HTMLVideoElement>("video");
    if (video && Number.isFinite(video.currentTime) && video.currentTime >= 0) {
      currentTimeSeconds = Math.floor(video.currentTime);
    }
  }

  const root =
    document.querySelector("article") ??
    document.querySelector("main") ??
    document.querySelector('[role="main"]') ??
    document.body;

  const text = root ? extractReadableText(root) : "";

  return {
    url,
    title,
    text,
    selection,
    isYouTube,
    ...(currentTimeSeconds !== undefined ? { currentTimeSeconds } : {}),
  };
}
