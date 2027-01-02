import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  TYPOGRAPHY_OPTIONS,
  readStoredAppearance,
  resolveTheme,
} from "@/lib/appearance";
import { BunnyEarsIcon } from "@/components/MarginBunny";

export function ColophonDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const user = useQuery(api.users.currentUser, open ? {} : "skip");
  const highlights = useQuery(api.highlights.list, open ? {} : "skip");
  const notes = useQuery(api.notes.list, open ? {} : "skip");
  const books = useQuery(api.books.list, open ? {} : "skip");

  const appearance = readStoredAppearance();
  const typeMeta =
    TYPOGRAPHY_OPTIONS[appearance.typography] ?? TYPOGRAPHY_OPTIONS.editorial;
  const resolvedTheme = resolveTheme(appearance.theme);

  const keeper = user?.name?.trim() || "a careful reader";
  const highlightCount = highlights?.length ?? 0;
  const noteCount = notes?.length ?? 0;
  const bookCount = books?.length ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        data-testid="colophon-dialog"
        className="max-w-[440px] overflow-hidden rounded-2xl border border-rule-2 bg-paper p-0 text-center shadow-paper-3"
      >
        <DialogTitle className="sr-only">Marginalia Colophon</DialogTitle>

        {/* Fine inner book-plate border */}
        <div className="m-3 rounded-xl border border-rule/80 px-7 py-8">
          <div
            aria-hidden="true"
            className="mb-3 select-none font-display text-2xl leading-none text-accent-2"
          >
            ❦
          </div>

          <div className="font-mono text-[10px] font-medium uppercase tracking-[0.26em] text-ink-4">
            Colophon
          </div>

          <div className="mx-auto my-4 h-px w-12 bg-rule-2" />

          <p className="font-display text-[15px] leading-[1.75] text-ink-2">
            This edition of <em className="text-ink">Marginalia</em> is set in{" "}
            <span className="text-ink">{typeMeta.label}</span> typography upon{" "}
            {resolvedTheme === "dark" ? "lamp-lit charcoal" : "warm digital"}{" "}
            paper.
          </p>

          <p className="mt-3 font-display text-[14px] italic leading-relaxed text-ink-3">
            Ex libris {keeper}.
          </p>

          <div className="mt-6 flex items-center justify-center gap-3 font-mono text-[10.5px] tabular-nums text-ink-4">
            <span>{highlightCount} highlights</span>
            <span aria-hidden="true">·</span>
            <span>{noteCount} notes</span>
            <span aria-hidden="true">·</span>
            <span>{bookCount} books</span>
          </div>

          <div className="mt-6 flex flex-col items-center gap-1.5 border-t border-rule/70 pt-4">
            <div className="inline-flex items-center gap-1.5 text-ink-4">
              <BunnyEarsIcon size={13} className="text-accent-2/80" />
              <span className="font-mono text-[9.5px] uppercase tracking-[0.18em]">
                The margins are where the argument happens
              </span>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
