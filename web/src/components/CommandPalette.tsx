import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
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
import {
  Archive,
  BookMarked,
  CheckSquare,
  Compass,
  FileText,
  Folder,
  Monitor,
  Moon,
  NotebookPen,
  PenLine,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import type { Id } from "../../../convex/_generated/dataModel";
import { previewFromContent } from "@/lib/noteContent";
import { useIsMobile } from "@/hooks/useIsMobile";
import { resetIosViewportAfterKeyboard } from "@/hooks/useVisualViewport";
import { IosSheet } from "@/components/mobile/IosSheet";
import {
  applyAppearanceSettings,
  readStoredAppearance,
  safeWriteAppearance,
  type AppTheme,
} from "@/lib/appearance";
import { friendlyErrorMessage } from "@/lib/errors";
import { BunnyEarsIcon } from "@/components/MarginBunny";
import { ColophonDialog } from "@/components/ColophonDialog";
import { matchesColophonQuery } from "@/lib/easterEggs";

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

type CommandBook = {
  _id: Id<"books">;
  title: string;
  author?: string;
};

type CommandTodo = {
  _id: Id<"todos">;
  text: string;
  done: boolean;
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
  const isMobile = useIsMobile();
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setSelectedHighlight,
    setSelectedNote,
    setActiveCollection,
    openSettings,
    setConnectExtensionModalOpen,
    setFeatureAtlasOpen,
    summonBunny,
  } = useAppStore();
  const [query, setQuery] = useState("");
  const [colophonOpen, setColophonOpen] = useState(false);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);
  const createNote = useMutation(api.notes.create);

  // Lazy subscriptions: only subscribe to library tables while palette is open.
  const highlights = (useQuery(
    api.highlights.list,
    commandPaletteOpen ? { search: query.trim() || undefined } : "skip",
  ) ?? []) as CommandHighlight[];
  const notes = (useQuery(
    api.notes.list,
    commandPaletteOpen ? { search: query.trim() || undefined } : "skip",
  ) ?? []) as CommandNote[];
  const collections = (useQuery(
    api.collections.list,
    commandPaletteOpen ? {} : "skip",
  ) ?? []) as CommandCollection[];
  const books = (useQuery(api.books.list, commandPaletteOpen ? {} : "skip") ??
    []) as CommandBook[];
  const todos = (useQuery(api.todos.list, commandPaletteOpen ? {} : "skip") ??
    []) as CommandTodo[];

  const needle = query.trim().toLowerCase();
  const matchedBooks = needle
    ? books.filter(
        (b) =>
          b.title.toLowerCase().includes(needle) ||
          (b.author ?? "").toLowerCase().includes(needle),
      )
    : books.slice(0, 4);
  const matchedTodos = todos
    .filter(
      (t) => !t.done && (!needle || t.text.toLowerCase().includes(needle)),
    )
    .slice(0, 4);
  const matchedCollections = needle
    ? collections.filter((c) => c.name.toLowerCase().includes(needle))
    : collections;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  useEffect(() => {
    if (!commandPaletteOpen) {
      setQuery("");
      return;
    }
    if (!isMobile) return;
    // Wait until the iOS slide-up transform finishes before focusing so WebKit
    // never scrolls the root viewport to an off-screen input.
    const id = window.setTimeout(() => {
      mobileInputRef.current?.focus({ preventScroll: true });
    }, 300);
    return () => window.clearTimeout(id);
  }, [commandPaletteOpen, isMobile]);

  function close() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setCommandPaletteOpen(false);
    if (isMobile) {
      resetIosViewportAfterKeyboard();
    }
  }

  function handleSelectHighlight(id: Id<"highlights">) {
    setSelectedHighlight(id);
    close();
    navigate(highlightPath(id, { collectionId: "all" }));
  }

  function handleSelectCollection(id: Id<"collections">) {
    setActiveCollection(id);
    close();
    navigate(collectionPath(id));
  }

  function handleSelectNote(id: Id<"notes">) {
    setActiveCollection("custom-notes");
    setSelectedNote(id);
    close();
    navigate(notePath(id));
  }

  async function handleQuickNew(type: "note" | "whiteboard") {
    close();
    try {
      const id = await createNote({ type });
      setActiveCollection("custom-notes");
      setSelectedNote(id);
      navigate(notePath(id));
    } catch (err) {
      toast.error(friendlyErrorMessage(err, `Couldn’t create ${type}.`));
    }
  }

  function handleSelectTheme(nextTheme: AppTheme) {
    const current = readStoredAppearance();
    safeWriteAppearance(nextTheme, current.typography);
    applyAppearanceSettings(nextTheme, current.typography);
    const label =
      nextTheme === "system" ? "system theme (auto)" : `${nextTheme} theme`;
    toast.success(`Switched to ${label}`);
    close();
  }

  const actions = [
    {
      id: "action-new-note",
      label: "New note",
      icon: <Plus size={14} />,
      onSelect: () => void handleQuickNew("note"),
    },
    {
      id: "action-new-whiteboard",
      label: "New whiteboard",
      icon: <PenLine size={14} />,
      onSelect: () => void handleQuickNew("whiteboard"),
    },
    {
      id: "action-tasks",
      label: "Go to Tasks",
      icon: <CheckSquare size={14} />,
      onSelect: () => {
        close();
        navigate("/tasks");
      },
    },
    {
      id: "action-summon-bunny",
      label: "Summon Margin Bunny",
      icon: <BunnyEarsIcon size={14} />,
      onSelect: () => {
        close();
        summonBunny();
      },
    },
    {
      id: "action-keep-in-mind",
      label: "Manage Keep in Mind reminders",
      icon: <BunnyEarsIcon size={14} />,
      onSelect: () => {
        close();
        navigate("/tasks?tab=keep-in-mind");
      },
    },
    {
      id: "action-books",
      label: "Go to Books",
      icon: <BookMarked size={14} />,
      onSelect: () => {
        close();
        navigate("/books");
      },
    },
    {
      id: "action-review",
      label: "Open Daily review",
      icon: <Sparkles size={14} />,
      onSelect: () => {
        close();
        navigate("/review");
      },
    },
    {
      id: "action-feature-atlas",
      label: "Explore all features (Feature Atlas)",
      icon: <Compass size={14} />,
      onSelect: () => {
        close();
        setFeatureAtlasOpen(true);
      },
    },
    {
      id: "action-archive",
      label: "Open Archive",
      icon: <Archive size={14} />,
      onSelect: () => {
        close();
        navigate("/archive");
      },
    },
    {
      id: "action-theme-light",
      label: "Theme: Light",
      icon: <Sun size={14} />,
      onSelect: () => handleSelectTheme("light"),
    },
    {
      id: "action-theme-dark",
      label: "Theme: Dark",
      icon: <Moon size={14} />,
      onSelect: () => handleSelectTheme("dark"),
    },
    {
      id: "action-theme-system",
      label: "Theme: System (auto)",
      icon: <Monitor size={14} />,
      onSelect: () => handleSelectTheme("system"),
    },
    {
      id: "action-connect-ext",
      label: "Connect browser extension",
      icon: <Folder size={14} />,
      onSelect: () => {
        close();
        setConnectExtensionModalOpen(true);
      },
    },
    {
      id: "action-settings",
      label: "Open Settings & Export",
      icon: <Settings size={14} />,
      onSelect: () => {
        close();
        openSettings("account");
      },
    },
  ].filter((a) => !needle || a.label.toLowerCase().includes(needle));

  if (matchesColophonQuery(query)) {
    actions.unshift({
      id: "action-colophon",
      label: "Printer’s Colophon (Ex Libris)",
      icon: (
        <span className="font-display text-sm leading-none text-accent-2">
          ❦
        </span>
      ),
      onSelect: () => {
        close();
        setColophonOpen(true);
      },
    });
  }

  function noteLabel(n: CommandNote) {
    if (n.type === "whiteboard") return n.title || "Untitled whiteboard";
    return n.title || "Untitled note";
  }

  function notePreview(n: CommandNote) {
    if (n.type === "whiteboard") return "Whiteboard";
    return previewFromContent(n.content);
  }

  if (isMobile) {
    const hasResults =
      notes.length > 0 ||
      highlights.length > 0 ||
      matchedBooks.length > 0 ||
      matchedTodos.length > 0 ||
      matchedCollections.length > 0 ||
      actions.length > 0;

    return (
      <>
        <IosSheet
          open={commandPaletteOpen}
          onOpenChange={setCommandPaletteOpen}
          hideHeader
          height="full"
          keyboardAware
          testId="command-palette"
        >
          {/* Sticky iOS Search Bar */}
          <div className="ios-glass ios-hairline-b sticky top-0 z-10 flex items-center gap-2 px-4 pb-3 pt-1">
            <div className="relative flex flex-1 items-center">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 text-ink-4"
              />
              <input
                ref={mobileInputRef}
                type="search"
                enterKeyHint="search"
                data-testid="command-palette-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search library…"
                className="h-10 w-full rounded-[11px] bg-[var(--ios-fill-track)] pl-9 pr-9 text-[16px] text-ink outline-none placeholder:text-ink-4"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-ink-4/25 text-ink-2"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={close}
              className="ios-chrome min-h-[40px] shrink-0 px-1 text-[16px] font-medium text-accent-2 active:opacity-60"
            >
              Cancel
            </button>
          </div>

          <div className="space-y-5 p-4 pb-10">
            {!hasResults ? (
              <div className="py-14 text-center text-[15px] text-ink-4">
                No results for “{query}”
              </div>
            ) : (
              <>
                {notes.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      Notes
                    </h3>
                    <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                      {notes.slice(0, 6).map((n, idx) => {
                        const isWb = n.type === "whiteboard";
                        const preview = notePreview(n);
                        return (
                          <div key={n._id}>
                            <button
                              type="button"
                              data-testid="command-note-result"
                              onClick={() => handleSelectNote(n._id)}
                              className="ios-chrome flex w-full items-start gap-3 px-4 py-3 text-left active:bg-paper-2"
                            >
                              {isWb ? (
                                <PenLine
                                  size={16}
                                  className="mt-0.5 shrink-0 text-accent-2"
                                />
                              ) : (
                                <NotebookPen
                                  size={16}
                                  className="mt-0.5 shrink-0 text-accent-2"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-display text-[15.5px] font-medium text-ink">
                                  {noteLabel(n)}
                                </div>
                                {preview && (
                                  <div className="mt-0.5 truncate text-[13px] text-ink-4">
                                    {preview}
                                  </div>
                                )}
                              </div>
                            </button>
                            {idx < Math.min(notes.length, 6) - 1 && (
                              <div className="ml-11 h-[0.5px] bg-[var(--ios-hairline)]" />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {highlights.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      Highlights
                    </h3>
                    <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                      {highlights.slice(0, 6).map((h, idx) => (
                        <div key={h._id}>
                          <button
                            type="button"
                            data-testid="command-highlight-result"
                            onClick={() => handleSelectHighlight(h._id)}
                            className="ios-chrome flex w-full items-stretch gap-3 px-4 py-3 text-left active:bg-paper-2"
                          >
                            <div
                              className={`w-[3.5px] shrink-0 rounded-full ${COLOR_DOT[h.color] ?? COLOR_DOT.amber}`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12px] text-ink-4">
                                {h.title}
                              </div>
                              <div className="mt-0.5 line-clamp-2 font-display text-[14.5px] text-ink">
                                {h.text}
                              </div>
                            </div>
                          </button>
                          {idx < Math.min(highlights.length, 6) - 1 && (
                            <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {matchedBooks.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      Books
                    </h3>
                    <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                      {matchedBooks.map((b, idx) => (
                        <div key={b._id}>
                          <button
                            type="button"
                            onClick={() => {
                              close();
                              navigate(`/books/${encodeURIComponent(b._id)}`);
                            }}
                            className="ios-chrome flex min-h-[48px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-paper-2"
                          >
                            <BookMarked
                              size={16}
                              className="shrink-0 text-accent-2"
                            />
                            <div className="min-w-0 flex-1 truncate text-[15px] text-ink">
                              {b.title}
                              {b.author ? (
                                <span className="ml-1.5 text-[13px] text-ink-4">
                                  — {b.author}
                                </span>
                              ) : null}
                            </div>
                          </button>
                          {idx < matchedBooks.length - 1 && (
                            <div className="ml-11 h-[0.5px] bg-[var(--ios-hairline)]" />
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {matchedTodos.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      Open Tasks
                    </h3>
                    <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                      {matchedTodos.map((t, idx) => (
                        <div key={t._id}>
                          <button
                            type="button"
                            onClick={() => {
                              close();
                              navigate("/tasks");
                            }}
                            className="ios-chrome flex min-h-[48px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-paper-2"
                          >
                            <CheckSquare
                              size={16}
                              className="shrink-0 text-accent-2"
                            />
                            <span className="truncate text-[15px] text-ink">
                              {t.text}
                            </span>
                          </button>
                          {idx < matchedTodos.length - 1 && (
                            <div className="ml-11 h-[0.5px] bg-[var(--ios-hairline)]" />
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {matchedCollections.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      Collections
                    </h3>
                    <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                      {matchedCollections.map((c, idx) => (
                        <div key={c._id}>
                          <button
                            type="button"
                            onClick={() => handleSelectCollection(c._id)}
                            className="ios-chrome flex min-h-[48px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-paper-2"
                          >
                            <Folder
                              size={16}
                              className="shrink-0 text-accent-2"
                            />
                            <span className="truncate text-[15px] text-ink">
                              {c.name}
                            </span>
                          </button>
                          {idx < matchedCollections.length - 1 && (
                            <div className="ml-11 h-[0.5px] bg-[var(--ios-hairline)]" />
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {actions.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      Quick Actions
                    </h3>
                    <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                      {actions.map((action, idx) => (
                        <div key={action.id}>
                          <button
                            type="button"
                            onClick={action.onSelect}
                            className="ios-chrome flex min-h-[48px] w-full items-center gap-3 px-4 py-2.5 text-left text-[15px] text-ink active:bg-paper-2"
                          >
                            <span className="shrink-0 text-ink-4">
                              {action.icon}
                            </span>
                            <span>{action.label}</span>
                          </button>
                          {idx < actions.length - 1 && (
                            <div className="ml-11 h-[0.5px] bg-[var(--ios-hairline)]" />
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </IosSheet>
        <ColophonDialog open={colophonOpen} onOpenChange={setColophonOpen} />
      </>
    );
  }

  return (
    <>
      <Dialog open={commandPaletteOpen} onOpenChange={setCommandPaletteOpen}>
        <DialogContent
          data-testid="command-palette"
          aria-describedby={undefined}
          hideClose
          className="gap-0 overflow-hidden rounded-lg border border-rule bg-paper p-0 font-ui shadow-[var(--shadow-3)] sm:max-w-[640px]"
        >
          <DialogTitle className="sr-only">
            Search library and actions
          </DialogTitle>
          <Command
            shouldFilter={false}
            className="bg-paper font-ui text-ink [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-ui [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-4"
          >
            <div className="flex h-[56px] w-full items-center gap-3 border-b border-rule bg-paper px-4">
              <Search size={16} className="shrink-0 text-ink-4" />
              <CommandInput
                data-testid="command-palette-input"
                placeholder="Search highlights, notes, books, tasks, or run an action…"
                value={query}
                onValueChange={setQuery}
                showIcon={false}
                wrapperClassName="min-w-0 flex-1 border-0 p-0"
                className="h-[54px] w-full rounded-none border-0 bg-transparent p-0 font-ui text-[15px] text-ink outline-none placeholder:text-ink-4"
              />
              <button
                type="button"
                onClick={close}
                title="Close search"
                className="shrink-0 rounded-[5px] border border-rule-2 bg-paper-2 px-2 py-1 font-mono text-[10px] leading-none text-ink-3 shadow-[0_1px_0_var(--rule-2)] transition-colors hover:bg-paper-3 hover:text-ink"
              >
                esc
              </button>
            </div>

            <CommandList className="max-h-[420px] bg-paper p-1.5 font-ui">
              <CommandEmpty>
                <div className="py-10 text-center font-ui text-sm text-ink-4">
                  No results found
                </div>
              </CommandEmpty>

              {actions.length > 0 && (
                <CommandGroup heading="Actions" className="p-0 pb-1">
                  {actions.map((action) => (
                    <CommandItem
                      key={action.id}
                      value={action.id}
                      onSelect={action.onSelect}
                      className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-ink transition-colors data-[selected=true]:bg-accent-tint data-[selected=true]:text-ink"
                    >
                      <span className="shrink-0 text-ink-4 group-data-[selected=true]:text-ink-2">
                        {action.icon}
                      </span>
                      <span className="font-ui text-[13.5px] text-ink-2 group-data-[selected=true]:text-ink">
                        {action.label}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {matchedTodos.length > 0 && (
                <CommandGroup heading="Open tasks" className="p-0 pb-1">
                  {matchedTodos.map((t) => (
                    <CommandItem
                      key={t._id}
                      value={`todo-${t._id}`}
                      onSelect={() => {
                        close();
                        navigate("/tasks");
                      }}
                      className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-ink transition-colors data-[selected=true]:bg-accent-tint data-[selected=true]:text-ink"
                    >
                      <CheckSquare
                        size={14}
                        className="shrink-0 text-ink-4 group-data-[selected=true]:text-ink-2"
                      />
                      <span className="truncate font-ui text-[13.5px] text-ink-2 group-data-[selected=true]:text-ink">
                        {t.text}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {matchedBooks.length > 0 && (
                <CommandGroup heading="Books" className="p-0 pb-1">
                  {matchedBooks.map((b) => (
                    <CommandItem
                      key={b._id}
                      value={`book-${b._id}`}
                      onSelect={() => {
                        close();
                        navigate(`/books/${encodeURIComponent(b._id)}`);
                      }}
                      className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-ink transition-colors data-[selected=true]:bg-accent-tint data-[selected=true]:text-ink"
                    >
                      <BookMarked
                        size={14}
                        className="shrink-0 text-ink-4 group-data-[selected=true]:text-ink-2"
                      />
                      <div className="min-w-0 flex-1 truncate font-ui text-[13.5px] text-ink-2 group-data-[selected=true]:text-ink">
                        {b.title}
                        {b.author ? (
                          <span className="ml-1.5 text-xs text-ink-4">
                            — {b.author}
                          </span>
                        ) : null}
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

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

              {matchedCollections.length > 0 && (
                <CommandGroup heading="Collections" className="p-0 pb-1">
                  {matchedCollections.map((c: CommandCollection) => (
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
                ["↵", "run / open"],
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
      <ColophonDialog open={colophonOpen} onOpenChange={setColophonOpen} />
    </>
  );
}
