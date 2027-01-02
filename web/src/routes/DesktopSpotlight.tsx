import { useEffect, useMemo, useRef, useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import {
  BookMarked,
  CheckSquare,
  FileText,
  Highlighter,
  Layers,
  NotebookPen,
  Plus,
  ScanText,
  Search,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  enqueueOfflineOutbox,
  getDesktopShortcuts,
  hideOverlayWindow,
  openMainRoute,
  searchOfflineMirror,
  startScreenSnip,
  subscribeDesktopShortcutsUpdated,
  subscribeDesktopSpotlightOpened,
  type DesktopShortcuts,
  type OfflineSearchHit,
} from "@/lib/desktop";
import { DEFAULT_DESKTOP_SHORTCUTS } from "@/lib/desktopShortcuts";
import { buildDesktopSourceUrl } from "@/lib/desktopCapture";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { highlightPath, notePath } from "@/lib/routes";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type SpotlightItem = {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  icon: "highlight" | "note" | "book" | "deck" | "task" | "action" | "ocr";
  onSelect: () => Promise<void> | void;
};

export default function DesktopSpotlight() {
  const { isAuthenticated } = useConvexAuth();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [offlineHits, setOfflineHits] = useState<OfflineSearchHit[]>([]);
  const [shortcuts, setShortcuts] = useState<DesktopShortcuts>(
    DEFAULT_DESKTOP_SHORTCUTS,
  );
  const inputRef = useRef<HTMLInputElement | null>(null);
  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);

  const trimmed = query.trim();
  const needle = trimmed.toLowerCase();

  const useCloudQueries = online && isAuthenticated;
  const rawHighlights = useQuery(
    api.highlights.list,
    useCloudQueries ? { search: trimmed || undefined } : "skip",
  );
  const rawNotes = useQuery(
    api.notes.list,
    useCloudQueries ? { search: trimmed || undefined } : "skip",
  );
  const rawBooks = useQuery(api.books.list, useCloudQueries ? {} : "skip");
  const rawTodos = useQuery(api.todos.list, useCloudQueries ? {} : "skip");
  const rawDecks = useQuery(
    api.flashcards.listDecks,
    useCloudQueries ? { tzOffsetMinutes, includeCardCounts: false } : "skip",
  );

  const createTodo = useMutation(api.todos.create);
  const createNote = useMutation(api.notes.create);
  const createHighlight = useMutation(api.highlights.create);

  useEffect(() => {
    inputRef.current?.focus();
    let active = true;
    let unsub: (() => void) | null = null;
    let unsubShortcuts: (() => void) | null = null;

    void getDesktopShortcuts().then((loaded) => {
      if (active && loaded) setShortcuts(loaded);
    });

    void subscribeDesktopShortcutsUpdated((updated) => {
      if (active) setShortcuts(updated);
    }).then((fn) => {
      if (active) unsubShortcuts = fn;
      else fn();
    });

    void subscribeDesktopSpotlightOpened(() => {
      if (!active) return;
      setQuery("");
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

    return () => {
      active = false;
      unsub?.();
      unsubShortcuts?.();
    };
  }, []);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Query local SQLite FTS5 mirror whenever offline so Spotlight stays instant.
  useEffect(() => {
    if (online) {
      setOfflineHits([]);
      return;
    }
    let active = true;
    void searchOfflineMirror(trimmed, 12).then((hits) => {
      if (active) setOfflineHits(hits);
    });
    return () => {
      active = false;
    };
  }, [online, trimmed]);

  const items = useMemo<SpotlightItem[]>(() => {
    const highlights = rawHighlights ?? [];
    const notes = rawNotes ?? [];
    const books = rawBooks ?? [];
    const todos = rawTodos ?? [];
    const decks = rawDecks ?? [];
    const out: SpotlightItem[] = [];

    if (trimmed) {
      out.push({
        id: "quick-task",
        section: "Quick Capture",
        title: `Add task: “${trimmed}”`,
        subtitle: online
          ? "Save without switching windows"
          : "Queue offline — syncs automatically when reconnected",
        icon: "task",
        onSelect: async () => {
          setBusy(true);
          try {
            if (!online) {
              await enqueueOfflineOutbox("todo", { text: trimmed });
              toast.success("Task queued offline");
            } else {
              await createTodo({ text: trimmed });
              toast.success("Task added");
            }
            await hideOverlayWindow();
          } catch (err) {
            toast.error(friendlyErrorMessage(err, "Could not add task."));
          } finally {
            setBusy(false);
          }
        },
      });
      out.push({
        id: "quick-note",
        section: "Quick Capture",
        title: `Save quick note: “${trimmed.slice(0, 60)}”`,
        subtitle: online
          ? "Creates a new note in Marginalia"
          : "Queue offline — syncs automatically when reconnected",
        icon: "note",
        onSelect: async () => {
          setBusy(true);
          try {
            if (!online) {
              await enqueueOfflineOutbox("note", {
                title: trimmed.slice(0, 80),
                markdown: trimmed,
              });
              toast.success("Note queued offline");
            } else {
              await createNote({
                title: trimmed.slice(0, 80),
                content: lexicalJsonFromMarkdown(trimmed),
                type: "note",
              });
              toast.success("Quick note saved");
            }
            await hideOverlayWindow();
          } catch (err) {
            toast.error(friendlyErrorMessage(err, "Could not save note."));
          } finally {
            setBusy(false);
          }
        },
      });
      out.push({
        id: "quick-highlight",
        section: "Quick Capture",
        title: `Save highlight: “${trimmed.slice(0, 60)}”`,
        subtitle: online
          ? "Save to Inbox highlights"
          : "Queue offline — syncs automatically when reconnected",
        icon: "highlight",
        onSelect: async () => {
          setBusy(true);
          try {
            if (!online) {
              await enqueueOfflineOutbox("highlight", {
                title: "Quick Capture",
                url: buildDesktopSourceUrl("Quick Capture"),
                text: trimmed,
                color: "amber",
                tags: ["desktop", "quick-capture", "offline"],
              });
              toast.success("Highlight queued offline");
            } else {
              await createHighlight({
                url: buildDesktopSourceUrl("Quick Capture"),
                title: "Quick Capture",
                author: "Marginalia Desktop",
                text: trimmed,
                color: "amber",
                tags: ["desktop", "quick-capture"],
                sourceType: "web",
              });
              toast.success("Highlight saved");
            }
            await hideOverlayWindow();
          } catch (err) {
            toast.error(friendlyErrorMessage(err, "Could not save highlight."));
          } finally {
            setBusy(false);
          }
        },
      });
    } else {
      out.push({
        id: "action-snip-ocr",
        section: "Desktop Actions",
        title: "Screen Snip + Windows OCR",
        subtitle: `Capture text from any window, PDF, or slide (${shortcuts.screenOcr})`,
        icon: "ocr",
        onSelect: () => startScreenSnip(),
      });
      out.push({
        id: "action-open-notes",
        section: "Desktop Actions",
        title: "Open Notes Workspace",
        subtitle: "Jump to Marginalia main window",
        icon: "action",
        onSelect: () => openMainRoute("/notes"),
      });
      out.push({
        id: "action-open-review",
        section: "Desktop Actions",
        title: "Start Daily Flashcard Review",
        subtitle: "Open FSRS-6 review queue",
        icon: "deck",
        onSelect: () => openMainRoute("/review"),
      });
    }

    if (!online && offlineHits.length > 0) {
      for (const hit of offlineHits) {
        out.push({
          id: `offline-${hit.kind}-${hit.itemId}`,
          section: "Offline SQLite Mirror",
          title: hit.title,
          subtitle: hit.body.slice(0, 90) || hit.subtitle,
          icon:
            hit.kind === "highlight"
              ? "highlight"
              : hit.kind === "note"
                ? "note"
                : hit.kind === "book_highlight"
                  ? "book"
                  : "task",
          onSelect: () => {
            if (hit.kind === "note") {
              return openMainRoute(notePath(hit.itemId as Id<"notes">));
            }
            if (hit.kind === "highlight") {
              return openMainRoute(
                highlightPath(hit.itemId as Id<"highlights">, {
                  collectionId: "all",
                }),
              );
            }
            return openMainRoute(
              hit.kind === "book_highlight" ? "/books" : "/tasks",
            );
          },
        });
      }
      return out;
    }

    for (const h of highlights.slice(0, 5)) {
      out.push({
        id: `hl-${h._id}`,
        section: "Highlights",
        title: h.text.slice(0, 90),
        subtitle: h.title,
        icon: "highlight",
        onSelect: () =>
          openMainRoute(highlightPath(h._id, { collectionId: "all" })),
      });
    }

    for (const n of notes.slice(0, 5)) {
      out.push({
        id: `note-${n._id}`,
        section: "Notes",
        title: n.title || "Untitled note",
        subtitle:
          n.preview || (n.type === "whiteboard" ? "Whiteboard" : "Note"),
        icon: "note",
        onSelect: () => openMainRoute(notePath(n._id)),
      });
    }

    const matchedBooks = books
      .filter(
        (b) =>
          !needle ||
          b.title.toLowerCase().includes(needle) ||
          (b.author ?? "").toLowerCase().includes(needle),
      )
      .slice(0, 4);
    for (const b of matchedBooks) {
      out.push({
        id: `book-${b._id}`,
        section: "Books",
        title: b.title,
        subtitle: b.author || "Book",
        icon: "book",
        onSelect: () => openMainRoute(`/books/${encodeURIComponent(b._id)}`),
      });
    }

    const matchedDecks = decks
      .filter((d) => !needle || d.name.toLowerCase().includes(needle))
      .slice(0, 4);
    for (const d of matchedDecks) {
      out.push({
        id: `deck-${d._id}`,
        section: "Flashcard Decks",
        title: d.name,
        subtitle: d.description || "FSRS-6 deck",
        icon: "deck",
        onSelect: () => openMainRoute("/review"),
      });
    }

    const matchedTodos = todos
      .filter(
        (t) => !t.done && (!needle || t.text.toLowerCase().includes(needle)),
      )
      .slice(0, 4);
    for (const t of matchedTodos) {
      out.push({
        id: `todo-${t._id}`,
        section: "Open Tasks",
        title: t.text,
        subtitle: "Open in Tasks",
        icon: "task",
        onSelect: () => openMainRoute("/tasks"),
      });
    }

    return out;
  }, [
    createHighlight,
    createNote,
    createTodo,
    needle,
    offlineHits,
    online,
    rawBooks,
    rawDecks,
    rawHighlights,
    rawNotes,
    rawTodos,
    shortcuts.screenOcr,
    trimmed,
  ]);

  useEffect(() => {
    setSelectedIndex((prev) =>
      items.length === 0 ? 0 : Math.min(prev, items.length - 1),
    );
  }, [items.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void hideOverlayWindow();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) =>
          items.length ? (i - 1 + items.length) % items.length : 0,
        );
      } else if (e.key === "Enter" && items[selectedIndex] && !busy) {
        e.preventDefault();
        void items[selectedIndex].onSelect();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, items, selectedIndex]);

  function renderIcon(kind: SpotlightItem["icon"]) {
    switch (kind) {
      case "highlight":
        return <Highlighter size={13} className="text-accent-2" />;
      case "note":
        return <FileText size={13} className="text-ink-3" />;
      case "book":
        return <BookMarked size={13} className="text-ink-3" />;
      case "deck":
        return <Layers size={13} className="text-accent-2" />;
      case "task":
        return <CheckSquare size={13} className="text-ink-3" />;
      case "ocr":
        return <ScanText size={13} className="text-accent-2" />;
      default:
        return <NotebookPen size={13} className="text-ink-3" />;
    }
  }

  let lastSection = "";

  return (
    <div
      data-testid="desktop-spotlight"
      className="flex h-screen w-screen flex-col overflow-hidden border border-rule-2 bg-paper text-ink"
    >
      {/* Search bar */}
      <div
        data-tauri-drag-region
        className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-rule px-4"
      >
        <Search size={15} className="shrink-0 text-ink-4" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          placeholder="Search highlights, notes, books, decks — or type a quick task…"
          className="h-full flex-1 bg-transparent text-sm text-ink placeholder:text-ink-4 outline-none"
        />
        <button
          type="button"
          onClick={() => void startScreenSnip()}
          title={`Screen Snip OCR (${shortcuts.screenOcr})`}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 font-mono text-[10px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
        >
          <ScanText size={11} />
          OCR
        </button>
      </div>

      {/* Results list */}
      <div className="flex-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-xs text-ink-4">
            <Sparkles size={16} className="text-ink-4" />
            <span>No matching items found</span>
          </div>
        ) : (
          items.map((item, idx) => {
            const showHeader = item.section !== lastSection;
            lastSection = item.section;
            const active = idx === selectedIndex;

            return (
              <div key={item.id}>
                {showHeader && (
                  <div className="px-2.5 pb-1 pt-2 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                    {item.section}
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => void item.onSelect()}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors",
                    active
                      ? "bg-paper-2 text-ink"
                      : "text-ink-2 hover:bg-paper-2/60",
                  )}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-rule bg-paper">
                    {item.section === "Quick Capture" ? (
                      <Plus size={12} className="text-accent-2" />
                    ) : (
                      renderIcon(item.icon)
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-ink">
                      {item.title}
                    </div>
                    {item.subtitle && (
                      <div className="truncate text-[11px] text-ink-4">
                        {item.subtitle}
                      </div>
                    )}
                  </div>
                  {active && (
                    <kbd className="shrink-0 font-mono text-[10px]">↵</kbd>
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Footer hints */}
      <div className="flex shrink-0 items-center justify-between border-t border-rule bg-paper-2 px-3.5 py-1.5 font-mono text-[10px] text-ink-4">
        <span>
          {shortcuts.captureSelection} Highlight · {shortcuts.screenOcr} OCR ·{" "}
          {shortcuts.spotlight} Search
        </span>
        <span>↑↓ Navigate · ↵ Select · Esc</span>
      </div>
    </div>
  );
}
