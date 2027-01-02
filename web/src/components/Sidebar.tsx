import { useEffect, useState, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useConvexConnectionState } from "convex/react";
import { collectionPath, domainPath, tagPath } from "@/lib/routes";
import {
  Archive,
  Compass,
  Highlighter,
  BookOpen,
  BookMarked,
  CheckSquare,
  StickyNote,
  NotebookPen,
  Folder,
  MoreHorizontal,
  Plus,
  Globe,
  ChevronDown,
  ChevronRight,
  Moon,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { friendlyErrorMessage } from "@/lib/errors";
import {
  APPEARANCE_CHANGE_EVENT,
  readStoredAppearance,
  resolveTheme,
} from "@/lib/appearance";
import { isMidnightOilActive } from "@/lib/easterEggs";
import {
  FEATURE_ATLAS_CHANGE_EVENT,
  FEATURE_CATALOG,
  readExploredFeatureIds,
} from "@/lib/featureAtlas";
import { toast } from "sonner";
import type { Id } from "../../../convex/_generated/dataModel";

type SidebarCollection = {
  _id: Id<"collections">;
  name: string;
};

type SidebarHighlight = {
  _id: Id<"highlights">;
  collectionId?: Id<"collections">;
  collectionIds?: Id<"collections">[];
  note?: string;
  tags?: string[];
  url: string;
};

function isHighlightInCollection(
  h: SidebarHighlight,
  colId: Id<"collections">,
): boolean {
  if (h.collectionId === colId) return true;
  return Array.isArray(h.collectionIds) && h.collectionIds.includes(colId);
}

function isHighlightUncollected(h: SidebarHighlight): boolean {
  return !h.collectionId && (!h.collectionIds || h.collectionIds.length === 0);
}

type SidebarNote = {
  _id: Id<"notes">;
  collectionId?: Id<"collections">;
};

type SidebarTag = {
  tag: string;
  count: number;
};

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function SectionLabel({ label }: { label: string }) {
  return (
    <div className="px-4 pb-1.5 pt-4 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4">
      {label}
    </div>
  );
}

function MidnightOilWhisper() {
  const location = useLocation();
  const [active, setActive] = useState(() =>
    isMidnightOilActive(
      new Date(),
      resolveTheme(readStoredAppearance().theme),
      location.search,
    ),
  );

  useEffect(() => {
    const check = () => {
      setActive(
        isMidnightOilActive(
          new Date(),
          resolveTheme(readStoredAppearance().theme),
          location.search,
        ),
      );
    };
    check();
    window.addEventListener(APPEARANCE_CHANGE_EVENT, check);
    const id = window.setInterval(check, 60_000);
    return () => {
      window.removeEventListener(APPEARANCE_CHANGE_EVENT, check);
      window.clearInterval(id);
    };
  }, [location.search]);

  if (!active) return null;

  return (
    <span
      data-testid="midnight-oil-badge"
      title="Burning the midnight oil"
      aria-label="Burning the midnight oil"
      className="inline-flex select-none items-center gap-1.5 rounded-full border border-[oklch(75%_0.14_75_/_0.35)] bg-accent-tint px-2 py-0.5 font-display text-[10px] italic text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.16)]"
    >
      <span
        aria-hidden="true"
        className="midnight-ember-glow inline-block size-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]"
      />
      <Moon size={10} className="shrink-0" />
      <span>Midnight oil</span>
    </span>
  );
}

function NavItem({
  icon,
  label,
  count,
  active,
  onClick,
  testId,
}: {
  icon: React.ReactNode;
  label: string;
  count?: string | number;
  active: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      onClick={onClick}
      data-testid={testId}
      aria-current={active ? "page" : undefined}
      className={`mx-2 flex w-[calc(100%-16px)] items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] transition-all duration-150 ease-out ${
        active
          ? "bg-paper font-medium text-ink shadow-paper-1"
          : "text-ink-3 hover:bg-paper-3 hover:text-ink-2"
      }`}
    >
      <span
        className={`transition-colors duration-150 ${active ? "text-accent-2" : "text-ink-4"}`}
      >
        {icon}
      </span>
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && (
        <span
          className={`font-mono text-[10px] tabular-nums ${active ? "text-ink-3" : "text-ink-4"}`}
        >
          {count}
        </span>
      )}
    </button>
  );
}

function CollectionNavItem({
  collection,
  count,
  active,
  onSelect,
  onDelete,
}: {
  collection: SidebarCollection;
  count?: string | number;
  active: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={`group mx-2 flex w-[calc(100%-16px)] items-center rounded-lg transition-all duration-150 ease-out ${
        active
          ? "bg-paper font-medium text-ink shadow-paper-1"
          : "text-ink-3 hover:bg-paper-3 hover:text-ink-2"
      }`}
      data-testid={`collection-item-${collection._id}`}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-[7px] text-left text-[13px]"
      >
        <span
          className={`transition-colors duration-150 ${active ? "text-accent-2" : "text-ink-4"}`}
        >
          <Folder size={13} />
        </span>
        <span className="flex-1 truncate">{collection.name}</span>
        {count !== undefined && (
          <span
            className={`font-mono text-[10px] tabular-nums ${active ? "text-ink-3" : "text-ink-4"}`}
          >
            {count}
          </span>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title="Collection actions"
            aria-label={`Actions for ${collection.name}`}
            className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-4 opacity-100 transition-opacity hover:bg-paper-2 hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal size={13} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[160px]">
          <DropdownMenuItem
            onSelect={onDelete}
            className="text-red-600 focus:bg-paper-2 focus:text-red-600 dark:text-red-400 dark:focus:text-red-400"
          >
            <Trash2 size={13} />
            Delete collection
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const isBooksRoute = /^\/books(?:\/|$)/.test(location.pathname);
  const isTasksRoute = /^\/tasks(?:\/|$)/.test(location.pathname);
  const isReviewRoute = /^\/review(?:\/|$)/.test(location.pathname);
  const isArchiveRoute = /^\/archive(?:\/|$)/.test(location.pathname);
  const isSpecialRoute =
    isBooksRoute || isTasksRoute || isReviewRoute || isArchiveRoute;
  const connection = useConvexConnectionState();
  const {
    activeCollectionId,
    activeTag,
    activeDomain,
    setActiveCollection,
    setActiveTag,
    setActiveDomain,
    sidebarOpen,
    setSidebarOpen,
    setCommandPaletteOpen,
    setFeatureAtlasOpen,
  } = useAppStore();
  const [exploredFeatureCount, setExploredFeatureCount] = useState(
    () =>
      FEATURE_CATALOG.filter((f) => readExploredFeatureIds().includes(f.id))
        .length,
  );
  useEffect(() => {
    const syncExplored = () => {
      const ids = readExploredFeatureIds();
      setExploredFeatureCount(
        FEATURE_CATALOG.filter((f) => ids.includes(f.id)).length,
      );
    };
    window.addEventListener(FEATURE_ATLAS_CHANGE_EVENT, syncExplored);
    return () =>
      window.removeEventListener(FEATURE_ATLAS_CHANGE_EVENT, syncExplored);
  }, []);
  const collections = (useQuery(api.collections.list) ??
    []) as SidebarCollection[];
  const allNotes = (useQuery(api.notes.list, {}) ?? []) as SidebarNote[];
  const notesCountTotal = allNotes.length;
  const books = useQuery(api.books.list);
  const booksCount = books?.length ?? 0;
  const allTodos = useQuery(api.todos.list);
  const openTodosCount = useMemo(
    () => (allTodos ?? []).filter((t) => !t.done).length,
    [allTodos],
  );
  const rawHighlights = useQuery(api.highlights.list, {});
  const allHighlights = useMemo(
    () => (rawHighlights ?? []) as SidebarHighlight[],
    [rawHighlights],
  );
  // Derive tag counts client-side from already-fetched highlights instead of
  // subscribing to a second full-table `highlights.allTags` query.
  const allTags = useMemo<SidebarTag[]>(() => {
    const counts = new Map<string, number>();
    for (const h of allHighlights) {
      for (const tag of h.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count }));
  }, [allHighlights]);
  const archiveCount = useQuery(api.archive.count)?.total ?? 0;

  const createCollection = useMutation(api.collections.create);
  const removeCollection = useMutation(api.collections.remove);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [domainsExpanded, setDomainsExpanded] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const [pendingDeleteCollection, setPendingDeleteCollection] =
    useState<SidebarCollection | null>(null);

  const inboxCount = allHighlights.filter(isHighlightUncollected).length;
  const notesCount = allHighlights.filter(
    (h) => h.note && h.note.trim(),
  ).length;

  // Compute domains
  const domains = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of allHighlights) {
      const d = hostnameOf(h.url);
      map.set(d, (map.get(d) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([domain, count]) => ({ domain, count }));
  }, [allHighlights]);

  async function handleCreateCollection() {
    const clean = newName.trim();
    if (!clean || creatingCollection) return;
    setCreatingCollection(true);
    try {
      await createCollection({ name: clean });
      toast.success("Collection created");
      setDialogOpen(false);
      setNewName("");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t create that collection. Please try again.",
        ),
      );
    } finally {
      setCreatingCollection(false);
    }
  }

  function goCollection(
    id: Id<"collections"> | "inbox" | "all" | "notes" | "custom-notes",
  ) {
    setActiveCollection(id);
    navigate(collectionPath(id));
  }

  function goTag(tag: string) {
    setActiveTag(tag);
    navigate(tagPath(tag));
  }

  function goDomain(domain: string) {
    setActiveDomain(domain);
    navigate(domainPath(domain));
  }

  async function handleDeleteCollection(collection: SidebarCollection) {
    try {
      await removeCollection({ id: collection._id });
      if (activeCollectionId === collection._id) goCollection("custom-notes");
      toast.success("Collection moved to Archive");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t delete that collection. Please try again.",
        ),
      );
    }
  }

  return (
    <>
      {/* Backdrop for the off-canvas drawer (mobile/tablet only). */}
      <div
        onClick={() => setSidebarOpen(false)}
        aria-hidden
        className={`absolute inset-0 z-30 bg-black/30 backdrop-blur-[1px] transition-opacity duration-200 lg:hidden ${
          sidebarOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <div
        className={`absolute inset-y-0 left-0 z-40 flex w-64 flex-col overflow-hidden border-r border-rule bg-paper-2 shadow-paper-3 transition-transform duration-200 ease-out lg:visible lg:static lg:z-auto lg:w-64 lg:translate-x-0 lg:shadow-none ${
          sidebarOpen
            ? "visible translate-x-0"
            : "invisible -translate-x-full lg:translate-x-0"
        }`}
        data-testid="sidebar"
      >
        {/* Spacious Sidebar Search + Quick Collection Header */}
        <div className="space-y-2 border-b border-rule/70 p-3">
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setCommandPaletteOpen(true);
            }}
            data-testid="topnav-search-button"
            className="group flex h-9 w-full items-center gap-2 rounded-lg border border-rule bg-paper px-3 text-xs text-ink-4 shadow-paper-1/40 transition-all duration-150 ease-out hover:border-rule-2 hover:text-ink-2"
          >
            <Search
              size={13}
              className="shrink-0 transition-colors group-hover:text-ink-2"
            />
            <span className="flex-1 truncate text-left">Search library…</span>
            <kbd className="rounded-[5px] border border-rule-2 bg-paper-2 px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-3">
              ⌘K
            </kbd>
          </button>
          <Button
            onClick={() => setDialogOpen(true)}
            data-testid="new-collection-button"
            className="h-8 w-full gap-1.5 rounded-lg bg-ink text-xs font-medium text-paper shadow-paper-1 transition-all duration-150 ease-out hover:bg-ink-2 hover:shadow-paper-2 active:scale-[0.98]"
            size="sm"
          >
            <Plus size={12} /> New collection
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <SectionLabel label="Workspace" />
          <NavItem
            icon={<NotebookPen size={13} />}
            label="Notes"
            count={notesCountTotal || undefined}
            active={
              !isSpecialRoute &&
              activeCollectionId === "custom-notes" &&
              !activeDomain &&
              !activeTag
            }
            onClick={() => goCollection("custom-notes")}
            testId="library-custom-notes"
          />
          <NavItem
            icon={<CheckSquare size={13} />}
            label="Tasks"
            count={openTodosCount || undefined}
            active={isTasksRoute}
            onClick={() => {
              setSidebarOpen(false);
              navigate("/tasks");
            }}
            testId="library-tasks"
          />
          <NavItem
            icon={<BookMarked size={13} />}
            label="Books"
            count={booksCount || undefined}
            active={isBooksRoute}
            onClick={() => {
              setSidebarOpen(false);
              navigate("/books");
            }}
            testId="library-books"
          />
          <NavItem
            icon={<Sparkles size={13} />}
            label="Daily review"
            active={isReviewRoute}
            onClick={() => {
              setSidebarOpen(false);
              navigate("/review");
            }}
            testId="library-review"
          />

          <SectionLabel label="Highlights" />
          <NavItem
            icon={<Highlighter size={13} />}
            label="Inbox"
            count={inboxCount || undefined}
            active={
              !isSpecialRoute &&
              activeCollectionId === "inbox" &&
              !activeDomain &&
              !activeTag
            }
            onClick={() => goCollection("inbox")}
            testId="library-inbox"
          />
          <NavItem
            icon={<BookOpen size={13} />}
            label="All highlights"
            count={allHighlights.length || undefined}
            active={
              !isSpecialRoute &&
              activeCollectionId === "all" &&
              !activeDomain &&
              !activeTag
            }
            onClick={() => goCollection("all")}
            testId="library-all-highlights"
          />
          <NavItem
            icon={<StickyNote size={13} />}
            label="Annotated"
            count={notesCount || undefined}
            active={
              !isSpecialRoute &&
              activeCollectionId === "notes" &&
              !activeDomain &&
              !activeTag
            }
            onClick={() => goCollection("notes")}
            testId="library-notes"
          />
          {collections.length > 0 && (
            <>
              <SectionLabel label="Collections" />
              {collections.map((col) => (
                <CollectionNavItem
                  key={col._id}
                  collection={col}
                  count={
                    allHighlights.filter((h) =>
                      isHighlightInCollection(h, col._id),
                    ).length +
                      allNotes.filter((n) => n.collectionId === col._id)
                        .length || undefined
                  }
                  active={
                    !isSpecialRoute &&
                    activeCollectionId === col._id &&
                    !activeDomain &&
                    !activeTag
                  }
                  onSelect={() => goCollection(col._id)}
                  onDelete={() => setPendingDeleteCollection(col)}
                />
              ))}
            </>
          )}

          {/* Domains section — expandable */}
          {domains.length > 0 && (
            <>
              <button
                type="button"
                aria-expanded={domainsExpanded}
                onClick={() => setDomainsExpanded(!domainsExpanded)}
                className="flex w-full items-center gap-1 px-4 pb-1.5 pt-4 text-left font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4 transition-colors hover:text-ink-3"
              >
                {domainsExpanded ? (
                  <ChevronDown size={10} />
                ) : (
                  <ChevronRight size={10} />
                )}
                Domains ({domains.length})
              </button>
              {domainsExpanded &&
                domains.map(({ domain, count }) => (
                  <NavItem
                    key={domain}
                    icon={<Globe size={13} />}
                    label={domain}
                    count={count}
                    active={!isSpecialRoute && activeDomain === domain}
                    onClick={() => goDomain(domain)}
                    testId={`domain-item-${domain}`}
                  />
                ))}
            </>
          )}

          {allTags.length > 0 && (
            <>
              <SectionLabel label="Tags" />
              <div className="flex flex-wrap gap-1 px-4 pb-3">
                {(showAllTags ? allTags : allTags.slice(0, 12)).map(
                  ({ tag, count }) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => goTag(tag)}
                      className={`cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] transition-all duration-150 ease-out ${
                        activeTag === tag
                          ? "border-accent bg-accent-tint text-ink"
                          : "border-rule bg-paper text-ink-3 hover:border-rule-2 hover:text-ink-2"
                      }`}
                    >
                      #{tag} <span className="text-ink-4">{count}</span>
                    </button>
                  ),
                )}
                {allTags.length > 12 && (
                  <button
                    type="button"
                    onClick={() => setShowAllTags((v) => !v)}
                    className="rounded-md px-2 py-0.5 font-mono text-[10px] text-ink-4 hover:text-ink"
                  >
                    {showAllTags ? "Show less" : `+${allTags.length - 12} more`}
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Explore features + Archive + live Convex connection status */}
        <div className="border-t border-rule pt-1.5">
          <NavItem
            icon={<Compass size={13} />}
            label="Explore features"
            count={`${exploredFeatureCount}/${FEATURE_CATALOG.length}`}
            active={false}
            onClick={() => {
              setSidebarOpen(false);
              setFeatureAtlasOpen(true);
            }}
            testId="sidebar-feature-atlas"
          />
          <NavItem
            icon={<Archive size={13} />}
            label="Archive"
            count={archiveCount || undefined}
            active={isArchiveRoute}
            onClick={() => {
              setSidebarOpen(false);
              navigate("/archive");
            }}
            testId="library-archive"
          />
          <div className="mt-1 flex items-center justify-between gap-2 px-4 py-2 font-mono text-[11px] text-ink-4">
            <span className="inline-flex items-center gap-2">
              {connection.isWebSocketConnected ? (
                <>
                  <span className="relative flex size-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-hl-sage-ink opacity-40 [animation-duration:2.5s]" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-hl-sage-ink opacity-70" />
                  </span>
                  Synced
                </>
              ) : (
                <>
                  <span className="inline-flex size-1.5 rounded-full bg-amber-500" />
                  {connection.hasEverConnected
                    ? "Reconnecting…"
                    : "Connecting…"}
                </>
              )}
            </span>
            <MidnightOilWhisper />
          </div>
        </div>
      </div>

      {/* New collection dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent
          data-testid="new-collection-dialog"
          className="max-w-[400px]"
        >
          <DialogHeader>
            <DialogTitle className="font-display text-lg">
              New collection
            </DialogTitle>
          </DialogHeader>
          <Input
            data-testid="new-collection-input"
            placeholder="e.g. Attention economy"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) =>
              e.key === "Enter" && void handleCreateCollection()
            }
            autoFocus
            className="mt-1"
          />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialogOpen(false)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              data-testid="create-collection-submit"
              disabled={!newName.trim() || creatingCollection}
              onClick={() => void handleCreateCollection()}
              className="bg-ink text-xs text-paper"
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDeleteDialog
        open={Boolean(pendingDeleteCollection)}
        title="Move collection to Archive?"
        description={`“${pendingDeleteCollection?.name ?? "This collection"}” will move to Archive and can be restored before being automatically deleted. Highlights and notes inside it will be ungrouped without being deleted.`}
        confirmLabel="Move to Archive"
        onOpenChange={(open) => !open && setPendingDeleteCollection(null)}
        onConfirm={async () => {
          if (!pendingDeleteCollection) return;
          await handleDeleteCollection(pendingDeleteCollection);
          setPendingDeleteCollection(null);
        }}
      />
    </>
  );
}
