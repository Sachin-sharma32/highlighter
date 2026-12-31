import { useNavigate } from "react-router-dom";
import { useQuery } from "convex/react";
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

export function RelatedSection({
  highlightId,
}: {
  highlightId: Id<"highlights">;
}) {
  const navigate = useNavigate();
  const setSelectedHighlight = useAppStore((s) => s.setSelectedHighlight);
  const related = useQuery(api.highlights.related, { id: highlightId }) as
    | { highlights: RelatedHighlight[]; notes: RelatedNote[] }
    | undefined;

  if (related === undefined) return null;
  const hasHighlights = related.highlights.length > 0;
  const hasNotes = related.notes.length > 0;

  return (
    <section className="mt-10 border-t border-rule pt-7">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles size={13} className="text-accent-2" />
          <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.09em] text-ink-3">
            Related in your library
          </h2>
        </div>
        {hasHighlights || hasNotes ? (
          <span className="font-mono text-[10px] text-ink-4">
            {related.highlights.length + related.notes.length} found
          </span>
        ) : null}
      </div>

      {!hasHighlights && !hasNotes ? (
        <p className="rounded-xl border border-dashed border-rule bg-paper-2/40 px-4 py-4 text-xs leading-relaxed text-ink-4">
          No closely related highlights or notes yet. Adding tags or filing this
          into a collection helps Marginalia surface connections automatically.
        </p>
      ) : (
        <div className="space-y-4">
          {hasHighlights && (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {related.highlights.map((item) => {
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
              {related.notes.map((n) => (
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
