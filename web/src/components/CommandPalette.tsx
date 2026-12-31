import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "convex/react";
import { collectionPath, highlightPath, notePath } from "@/lib/routes";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { Search, FileText, Folder, PenLine, NotebookPen } from "lucide-react";
import type { Id } from "../../../convex/_generated/dataModel";
import { previewFromContent } from "@/lib/noteContent";

type CommandHighlight = {
  _id: Id<"highlights">;
  title: string;
  text: string;
  color: string;
};

type CommandCollection = {
  _id: Id<"collections">;
  name: string;
};

type CommandNote = {
  _id: Id<"notes">;
  title: string;
  content: string;
  type?: "note" | "whiteboard";
};

const COLOR_DOT: Record<string, string> = {
  amber: "bg-hl-amber",
  rose: "bg-hl-rose",
  sage: "bg-hl-sage",
  sky: "bg-hl-sky",
  violet: "bg-hl-violet",
};

export function CommandPalette() {
  const navigate = useNavigate();
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setSelectedHighlight,
    setSelectedNote,
    setActiveCollection,
    searchQuery,
  } = useAppStore();
  const [query, setQuery] = useState(searchQuery);

  const highlights = (useQuery(api.highlights.list, {
    search: query || undefined,
  }) ?? []) as CommandHighlight[];
  const notes = (useQuery(api.notes.list, {
    search: query || undefined,
  }) ?? []) as CommandNote[];
  const collections = (useQuery(api.collections.list) ??
    []) as CommandCollection[];

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setCommandPaletteOpen]);

  function handleSelectHighlight(id: Id<"highlights">) {
    setSelectedHighlight(id);
    setCommandPaletteOpen(false);
    navigate(highlightPath(id, { collectionId: "all" }));
  }

  function handleSelectCollection(id: Id<"collections">) {
    setActiveCollection(id);
    setCommandPaletteOpen(false);
    navigate(collectionPath(id));
  }

  function handleSelectNote(id: Id<"notes">) {
    setActiveCollection("custom-notes");
    setSelectedNote(id);
    setCommandPaletteOpen(false);
    navigate(notePath(id));
  }

  function noteLabel(n: CommandNote) {
    if (n.type === "whiteboard") return n.title || "Untitled whiteboard";
    return n.title || "Untitled note";
  }

  function notePreview(n: CommandNote) {
    if (n.type === "whiteboard") return "Whiteboard";
    return previewFromContent(n.content);
  }

  return (
    <Dialog open={commandPaletteOpen} onOpenChange={setCommandPaletteOpen}>
      <DialogContent
        data-testid="command-palette"
        aria-describedby={undefined}
        hideClose
        className="gap-0 overflow-hidden rounded-[14px] border border-rule bg-paper p-0 font-ui shadow-[var(--shadow-3)] sm:max-w-[640px]"
      >
        <DialogTitle className="sr-only">Search library</DialogTitle>
        <Command
          shouldFilter={false}
          className="bg-paper font-ui text-ink [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-ui [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-4"
        >
          <div className="flex h-[56px] w-full items-center gap-3 border-b border-rule bg-paper px-4">
            <Search size={16} className="shrink-0 text-ink-4" />
            <CommandInput
              data-testid="command-palette-input"
              placeholder="Search highlights, notes, sources…"
              value={query}
              onValueChange={setQuery}
              showIcon={false}
              wrapperClassName="min-w-0 flex-1 border-0 p-0"
              className="h-[54px] w-full rounded-none border-0 bg-transparent p-0 font-ui text-[15px] text-ink outline-none placeholder:text-ink-4"
            />
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(false)}
              title="Close search"
              className="shrink-0 rounded-[5px] border border-rule-2 bg-paper-2 px-2 py-1 font-mono text-[10px] leading-none text-ink-3 shadow-[0_1px_0_var(--rule-2)] transition-colors hover:bg-paper-3 hover:text-ink"
            >
              esc
            </button>
          </div>

          <CommandList className="max-h-[400px] bg-paper p-1.5 font-ui">
            <CommandEmpty>
              <div className="py-10 text-center font-ui text-sm text-ink-4">
                No results found
              </div>
            </CommandEmpty>

            {highlights.length > 0 && (
              <CommandGroup heading="Highlights" className="p-0 pb-1">
                {highlights.slice(0, 6).map((h: CommandHighlight) => (
                  <CommandItem
                    key={h._id}
                    value={h._id}
                    onSelect={() => handleSelectHighlight(h._id)}
                    data-testid="command-highlight-result"
                    className="group flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 text-ink transition-colors data-[selected=true]:bg-accent-tint data-[selected=true]:text-ink"
                  >
                    <div
                      className={`mt-0.5 w-[3px] shrink-0 self-stretch rounded-full ${COLOR_DOT[h.color] ?? COLOR_DOT.amber}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="mb-0.5 truncate font-ui text-[11px] font-medium text-ink-4 transition-colors group-data-[selected=true]:text-ink-3">
                        {h.title}
                      </div>
                      <div className="truncate font-ui text-[13.5px] leading-snug text-ink-2 transition-colors group-data-[selected=true]:text-ink">
                        {h.text}
                      </div>
                    </div>
                    <FileText
                      size={14}
                      className="mt-1 shrink-0 text-ink-4 transition-colors group-data-[selected=true]:text-ink-2"
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {notes.length > 0 && (
              <CommandGroup heading="Notes" className="p-0 pb-1">
                {notes.slice(0, 6).map((n) => {
                  const isWhiteboard = n.type === "whiteboard";
                  const preview = notePreview(n);
                  return (
                    <CommandItem
                      key={n._id}
                      value={`note-${n._id}`}
                      onSelect={() => handleSelectNote(n._id)}
                      data-testid="command-note-result"
                      className="group flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 text-ink transition-colors data-[selected=true]:bg-accent-tint data-[selected=true]:text-ink"
                    >
                      {isWhiteboard ? (
                        <PenLine
                          size={14}
                          className="mt-0.5 shrink-0 text-ink-4 transition-colors group-data-[selected=true]:text-ink-2"
                        />
                      ) : (
                        <NotebookPen
                          size={14}
                          className="mt-0.5 shrink-0 text-ink-4 transition-colors group-data-[selected=true]:text-ink-2"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-ui text-[13.5px] font-medium leading-snug text-ink-2 transition-colors group-data-[selected=true]:text-ink">
                          {noteLabel(n)}
                        </div>
                        {preview ? (
                          <div className="mt-0.5 truncate font-ui text-[11.5px] text-ink-4 transition-colors group-data-[selected=true]:text-ink-3">
                            {preview}
                          </div>
                        ) : null}
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}

            {collections.length > 0 && query.length === 0 && (
              <CommandGroup heading="Collections" className="p-0 pb-1">
                {collections.map((c: CommandCollection) => (
                  <CommandItem
                    key={c._id}
                    value={`col-${c._id}`}
                    onSelect={() => handleSelectCollection(c._id)}
                    className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-ink transition-colors data-[selected=true]:bg-accent-tint data-[selected=true]:text-ink"
                  >
                    <Folder
                      size={14}
                      className="shrink-0 text-ink-4 transition-colors group-data-[selected=true]:text-ink-2"
                    />
                    <span className="font-ui text-[13.5px] text-ink-2 transition-colors group-data-[selected=true]:text-ink">
                      {c.name}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>

          {/* Footer */}
          <div className="flex items-center gap-4 border-t border-rule bg-paper-2 px-4 py-2.5 font-ui">
            {[
              ["↑↓", "navigate"],
              ["↵", "open"],
              ["esc", "close"],
            ].map(([key, label]) => (
              <span
                key={label}
                className="flex items-center gap-1.5 font-ui text-[11px] text-ink-4"
              >
                <kbd className="inline-flex min-h-[20px] items-center justify-center rounded-[5px] border border-rule-2 bg-paper px-1.5 py-1 font-mono text-[10px] leading-none text-ink-3 shadow-[0_1px_0_var(--rule-2)]">
                  {key}
                </kbd>
                <span>{label}</span>
              </span>
            ))}
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
