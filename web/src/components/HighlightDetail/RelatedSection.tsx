import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAction, useQuery } from "convex/react";
import { ArrowUpRight, NotebookPen, Sparkles } from "lucide-react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useAppStore } from "@/store";
import { notePath } from "@/lib/routes";
import { HL_COLORS, type HighlightColor } from "./lib";

type RelatedHighlight = {
  _id: Id<"highlights">;
  title: string;
  text: string;
  url: string;
  color: string;
  collectionId?: Id<"collections">;
  createdAt: number;
  score: number;
  reason: string;
};

type RelatedNote = {
  _id: Id<"notes">;
  title: string;
  updatedAt: number;
  score: number;
  reason: string;
};

type SemanticResult = {
  mode: "semantic" | "fallback";
  fallbackReason: "no_key" | "rate_limited" | "unindexed" | null;
  highlights: RelatedHighlight[];
  notes: RelatedNote[];
};

export function RelatedSection({
  highlightId,
}: {
  highlightId: Id<"highlights">;
}) {
  const navigate = useNavigate();
  const setSelectedHighlight = useAppStore((s) => s.setSelectedHighlight);
  const openSettings = useAppStore((s) => s.openSettings);
  const aiStatus = useQuery(api.aiUsage.getStatus);
  const keywordRelated = useQuery(api.highlights.related, {
    id: highlightId,
  }) as { highlights: RelatedHighlight[]; notes: RelatedNote[] } | undefined;
  const findRelatedSemantic = useAction(api.embeddings.findRelatedSemantic);

  const [semantic, setSemantic] = useState<{
    forId: string;
    result: SemanticResult;
  } | null>(null);

  const canUseSemantic = Boolean(aiStatus?.embeddings?.active);

  useEffect(() => {
    if (!canUseSemantic) return;
    let cancelled = false;
    void findRelatedSemantic({ id: highlightId })
      .then((res) => {
        if (!cancelled) setSemantic({ forId: highlightId, result: res });
      })
      .catch(() => {
        // Silently fall back to instant keyword/tag scorer
      });
    return () => {
      cancelled = true;
    };
  }, [canUseSemantic, findRelatedSemantic, highlightId]);

  const currentSemantic =
    semantic?.forId === highlightId ? semantic.result : null;
  const usingSemantic = currentSemantic?.mode === "semantic";
  const displayHighlights = usingSemantic
    ? currentSemantic.highlights
    : (keywordRelated?.highlights ?? []);
  const displayNotes = usingSemantic
    ? currentSemantic.notes
    : (keywordRelated?.notes ?? []);

  const fallbackReason =
    currentSemantic?.fallbackReason ??
    aiStatus?.embeddings?.fallbackReason ??
    null;

  if (keywordRelated === undefined && !currentSemantic) return null;
  const hasHighlights = displayHighlights.length > 0;
  const hasNotes = displayNotes.length > 0;

  return (
    <section className="mt-10 border-t border-rule pt-7">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles size={13} className="text-accent-2" />
          <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.09em] text-ink-3">
            Related in your library
          </h2>
          {usingSemantic ? (
            <span
              title="Powered by Gemini gemini-embedding-001 vector search"
              className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[9.5px] text-emerald-700 dark:text-emerald-400"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Semantic AI
            </span>
          ) : (
            <button
              type="button"
              onClick={() => openSettings("ai")}
              title={
                fallbackReason === "rate_limited"
                  ? "Gemini embedding free limit reached — falling back to tags & keywords. Click to view usage."
                  : "Using tags, collections & keyword matching. Add a free Gemini key in Settings → AI & MCP to enable true semantic AI."
              }
              className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper-2 px-2 py-0.5 font-mono text-[9.5px] text-ink-4 transition-colors hover:border-rule-2 hover:text-ink-2"
            >
              {fallbackReason === "rate_limited"
                ? "Limit hit · Fallback"
                : "Keyword match"}
            </button>
          )}
        </div>
        {hasHighlights || hasNotes ? (
          <span className="font-mono text-[10px] text-ink-4">
            {displayHighlights.length + displayNotes.length} found
          </span>
        ) : null}
      </div>

      {!hasHighlights && !hasNotes ? (
        <p className="rounded-xl border border-dashed border-rule bg-paper-2/40 px-4 py-4 text-xs leading-relaxed text-ink-4">
          {usingSemantic
            ? "No semantically close highlights or notes yet. As your library grows, Marginalia automatically connects concepts here."
            : "No closely related highlights or notes yet. Adding tags, a collection, or a free Gemini key in Settings → AI & MCP helps Marginalia connect concepts."}
        </p>
      ) : (
        <div className="space-y-4">
          {hasHighlights && (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {displayHighlights.map((item) => {
                const barColor =
                  HL_COLORS[item.color as HighlightColor] ?? HL_COLORS.amber;
                return (
                  <button
                    key={item._id}
                    type="button"
                    onClick={() => setSelectedHighlight(item._id)}
                    className="group relative flex flex-col justify-between rounded-xl border border-rule bg-paper-2/55 p-3.5 pl-4 text-left transition-all hover:border-rule-2 hover:bg-paper-2"
                  >
                    <span
                      aria-hidden
                      className="absolute inset-y-3 left-0 w-[3px] rounded-r-full"
                      style={{ backgroundColor: barColor }}
                    />
                    <p className="mb-2.5 line-clamp-3 text-[12.5px] leading-relaxed text-ink">
                      {item.text}
                    </p>
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="truncate text-ink-4">{item.title}</span>
                      <span className="shrink-0 rounded-full border border-rule bg-paper px-1.5 py-0.5 font-mono text-[9.5px] text-ink-3">
                        {item.reason}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {hasNotes && (
            <div className="space-y-1.5">
              <div className="font-mono text-[9.5px] uppercase tracking-[0.08em] text-ink-4">
                Related notes
              </div>
              {displayNotes.map((n) => (
                <button
                  key={n._id}
                  type="button"
                  onClick={() => navigate(notePath(n._id))}
                  className="group flex w-full items-center gap-2.5 rounded-lg border border-rule bg-paper-2/45 px-3 py-2 text-left transition-colors hover:border-rule-2 hover:bg-paper-2"
                >
                  <NotebookPen size={13} className="shrink-0 text-ink-4" />
                  <span className="flex-1 truncate text-xs font-medium text-ink-2 group-hover:text-ink">
                    {n.title}
                  </span>
                  <span className="rounded-full border border-rule bg-paper px-1.5 py-0.5 font-mono text-[9.5px] text-ink-4">
                    {n.reason}
                  </span>
                  <ArrowUpRight
                    size={12}
                    className="shrink-0 text-ink-4 group-hover:text-ink"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
