import { useState } from "react";
import { ExternalLink, Globe, PlayCircle } from "lucide-react";
import { sourceUrl, type DetailHighlight } from "./lib";

function formatDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatSavedDate(ts?: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatClipRange(start?: number, end?: number): string | null {
  if (typeof start !== "number" || typeof end !== "number") return null;
  const fmt = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60);
    return `${mins}:${String(secs).padStart(2, "0")}`;
  };
  return `${fmt(start)}–${fmt(end)}`;
}

export function SourceMetadata({ highlight }: { highlight: DetailHighlight }) {
  const [faviconFailed, setFaviconFailed] = useState(false);
  const url = sourceUrl(highlight);
  const domain = formatDomain(url);
  const isYoutube = highlight.sourceType === "youtube";
  const clipRange = isYoutube
    ? formatClipRange(highlight.clipStart, highlight.clipEnd)
    : null;
  const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`;

  return (
    <div className="mb-6 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-3">
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded border border-rule bg-paper-2">
          {isYoutube ? (
            <PlayCircle size={12} className="text-rose-500" />
          ) : faviconFailed ? (
            <Globe size={11} className="text-ink-4" />
          ) : (
            <img
              src={faviconUrl}
              alt=""
              width={14}
              height={14}
              className="h-3.5 w-3.5 object-contain"
              onError={() => setFaviconFailed(true)}
            />
          )}
        </span>

        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-ink-2 transition-colors hover:text-accent-2"
        >
          {domain}
        </a>

        <span className="text-rule-2">·</span>

        <span className="rounded-full border border-rule bg-paper-2 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.06em] text-ink-3">
          {isYoutube
            ? clipRange
              ? `Clip ${clipRange}`
              : "YouTube clip"
            : "Highlight"}
        </span>

        {highlight.createdAt ? (
          <>
            <span className="text-rule-2">·</span>
            <span className="font-mono text-[10.5px] text-ink-4">
              {formatSavedDate(highlight.createdAt)}
            </span>
          </>
        ) : null}
      </div>

      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="group inline-flex items-baseline gap-1.5 text-[15px] font-medium leading-snug text-ink transition-colors hover:text-accent-2"
      >
        <span>{highlight.title || domain}</span>
        <ExternalLink
          size={12}
          className="shrink-0 translate-y-[1px] text-ink-4 transition-colors group-hover:text-accent-2"
        />
      </a>

      {(highlight.author || highlight.youtubeChannelTitle) && (
        <div className="text-xs text-ink-4">
          by {highlight.author || highlight.youtubeChannelTitle}
        </div>
      )}
    </div>
  );
}
