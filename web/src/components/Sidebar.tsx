import { useEffect, useRef, useState, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuthActions } from "@convex-dev/auth/react";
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
  ChevronsUpDown,
  Download,
  Link2,
  Loader2,
  LogOut,
  MonitorDown,
  Moon,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  ScanText,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { BrandMark } from "@/components/BrandMark";
import { PomodoroWidget } from "@/components/PomodoroWidget";
import { BunnyEarsIcon } from "@/components/MarginBunny";
import { triggerDesktopUpdateInstall } from "@/components/DesktopUpdater";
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
  DropdownMenuSeparator,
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
import {
  EX_LIBRIS_MARKS,
  EX_LIBRIS_TAP_THRESHOLD,
  EX_LIBRIS_TAP_WINDOW_MS,
  isMidnightOilActive,
} from "@/lib/easterEggs";
import {
  FEATURE_ATLAS_CHANGE_EVENT,
  FEATURE_CATALOG,
  readExploredFeatureIds,
} from "@/lib/featureAtlas";
import {
  computeUpdatePercent,
  useDesktopUpdaterStore,
} from "@/lib/desktopUpdaterStore";
import {
  isDesktopApp,
  requestManualDesktopUpdateCheck,
  startScreenSnip,
  toggleDesktopFocusHud,
} from "@/lib/desktop";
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

function SectionLabel({
  label,
  action,
}: {
  label: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-4 pb-1.5 pt-4 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4">
      <span>{label}</span>
      {action}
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
      className="inline-flex select-none items-center gap-1 rounded-full border border-[oklch(75%_0.14_75_/_0.35)] bg-accent-tint px-1.5 py-0.5 font-display text-[9.5px] italic text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.16)]"
    >
      <span
        aria-hidden="true"
        className="midnight-ember-glow inline-block size-1.5 rounded-full bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]"
      />
      <Moon size={9} className="shrink-0" />
      <span>Midnight</span>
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
      type="button"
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
  const { signOut } = useAuthActions();
  const isBooksRoute = /^\/books(?:\/|$)/.test(location.pathname);
  const isTasksRoute = /^\/tasks(?:\/|$)/.test(location.pathname);
  const isReviewRoute = /^\/review(?:\/|$)/.test(location.pathname);
  const isArchiveRoute = /^\/archive(?:\/|$)/.test(location.pathname);
  const isSpecialRoute =
    isBooksRoute || isTasksRoute || isReviewRoute || isArchiveRoute;
  const connection = useConvexConnectionState();
  const user = useQuery(api.users.currentUser);
  const usage = useQuery(api.billing.getUsage);
  const runningInDesktop = isDesktopApp();
  const availableUpdate = useDesktopUpdaterStore((s) => s.availableUpdate);
  const updatingApp = useDesktopUpdaterStore((s) => s.installing);
  const updateProgress = useDesktopUpdaterStore((s) => s.progress);
  const updatePct = computeUpdatePercent(updateProgress);

  const {
    activeCollectionId,
    activeTag,
    activeDomain,
    setActiveCollection,
    setActiveTag,
    setActiveDomain,
    setSidebarOpen,
    setCommandPaletteOpen,
    setFeatureAtlasOpen,
    setAiDialogOpen,
    setPricingModalOpen,
    setConnectExtensionModalOpen,
    setInstallDesktopModalOpen,
    setOnboardingOpen,
    openSettings,
  } = useAppStore();

  // Hidden Ex Libris rubber stamp Easter egg on 5 rapid brand-mark taps.
  const [stampIndex, setStampIndex] = useState<number | null>(null);
  const [stampNonce, setStampNonce] = useState(0);
  const [pressing, setPressing] = useState(false);
  const tapTimestampsRef = useRef<number[]>([]);
  const stampFadeTimerRef = useRef<number | null>(null);
  const pressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (stampFadeTimerRef.current !== null) {
        window.clearTimeout(stampFadeTimerRef.current);
      }
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
      }
    };
  }, []);

  function triggerStamp(nextIndex: number) {
    setStampIndex(nextIndex);
    setStampNonce((n) => n + 1);
    setPressing(true);
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
    }
    pressTimerRef.current = window.setTimeout(() => {
      setPressing(false);
      pressTimerRef.current = null;
    }, 360);
    if (stampFadeTimerRef.current !== null) {
      window.clearTimeout(stampFadeTimerRef.current);
    }
    stampFadeTimerRef.current = window.setTimeout(() => {
      setStampIndex(null);
      stampFadeTimerRef.current = null;
    }, 4_200);
  }

  function handleLogoTap(e: React.MouseEvent<HTMLButtonElement>) {
    const now = e.timeStamp;
    if (stampIndex !== null) {
      triggerStamp((stampIndex + 1) % EX_LIBRIS_MARKS.length);
      return;
    }
    const recent = tapTimestampsRef.current.filter(
      (t) => now - t <= EX_LIBRIS_TAP_WINDOW_MS,
    );
    recent.push(now);
    tapTimestampsRef.current = recent;
    if (recent.length >= EX_LIBRIS_TAP_THRESHOLD) {
      tapTimestampsRef.current = [];
      triggerStamp(0);
    }
  }

  const activeMark = stampIndex !== null ? EX_LIBRIS_MARKS[stampIndex] : null;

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

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n: string) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "M";

  const isFreePlan = Boolean(usage && usage.plan !== "premium");

  return (
    <>
      <aside
        className="relative flex h-full w-64 shrink-0 flex-col overflow-hidden border-r border-rule bg-paper-2"
        data-testid="sidebar"
      >
        {/* Claude-inspired Brand Header (doubles as Tauri drag handle on desktop) */}
        <div
          data-tauri-drag-region={runningInDesktop ? "" : undefined}
          className="flex shrink-0 items-center justify-between gap-2 px-3.5 pb-2 pt-3.5"
        >
          <div
            data-tauri-drag-region={runningInDesktop ? "" : undefined}
            className="flex min-w-0 items-center gap-2.5"
          >
            <button
              type="button"
              onClick={handleLogoTap}
              aria-label="Marginalia brand mark"
              className={`flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-transform active:scale-95 ${
                pressing ? "ex-libris-pressed" : ""
              }`}
              data-testid="topnav-logo"
            >
              <BrandMark size={26} />
            </button>
            <span
              data-tauri-drag-region={runningInDesktop ? "" : undefined}
              className="truncate font-display text-[16px] font-medium tracking-[-0.02em] text-ink"
            >
              Marginalia
            </span>
            {activeMark && (
              <span
                key={stampNonce}
                data-testid="ex-libris-stamp"
                data-mark={activeMark.id}
                title={`Ex Libris · ${activeMark.name}`}
                className="ex-libris-stamp inline-flex shrink-0 select-none items-center gap-1 rounded-full border border-[oklch(62%_0.16_40_/_0.45)] bg-accent-tint px-1.5 py-0.5 text-accent-2 shadow-paper-1"
              >
                {activeMark.id === "hare" ? (
                  <BunnyEarsIcon size={11} />
                ) : (
                  <span className="font-display text-[11px] leading-none">
                    {activeMark.glyph}
                  </span>
                )}
              </span>
            )}
          </div>

          {runningInDesktop && (availableUpdate || updatingApp) && (
            <button
              type="button"
              disabled={updatingApp}
              onClick={() =>
                void triggerDesktopUpdateInstall({
                  version: availableUpdate?.version,
                })
              }
              aria-label={
                updatingApp
                  ? "Updating Marginalia"
                  : `Update to Marginalia v${availableUpdate?.version ?? ""}`
              }
              title={
                availableUpdate
                  ? `Update to v${availableUpdate.version} and restart`
                  : "Updating Marginalia"
              }
              data-testid="topnav-desktop-update"
              className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-accent/50 bg-accent-tint px-2 text-[11px] font-medium text-accent-2 transition-colors hover:border-accent hover:text-ink disabled:opacity-75"
            >
              {updatingApp ? (
                <>
                  <Loader2 size={11} className="animate-spin" />
                  <span className="font-mono text-[10px] tabular-nums">
                    {updatePct !== null ? `${updatePct}%` : "…"}
                  </span>
                </>
              ) : (
                <>
                  <Download size={11} />
                  <span>Update</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Claude-inspired Primary Actions: Ask Marginalia + Search */}
        <div className="shrink-0 space-y-1.5 px-2.5 pb-2.5 pt-1">
          <button
            type="button"
            onClick={() => setAiDialogOpen(true)}
            aria-label="Ask Marginalia"
            data-testid="sidebar-ask-marginalia"
            className="group flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] font-medium text-ink transition-all duration-150 ease-out hover:bg-accent-tint/80 active:scale-[0.99]"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-2 text-paper shadow-paper-1 transition-transform duration-150 group-hover:scale-105">
              <Sparkles size={12} />
            </span>
            <span className="flex-1 truncate">Ask Marginalia</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setCommandPaletteOpen(true);
            }}
            data-testid="topnav-search-button"
            aria-label="Search library"
            className="group flex h-8 w-full items-center gap-2.5 rounded-lg border border-rule bg-paper px-2.5 text-[12.5px] text-ink-4 shadow-paper-1/30 transition-all duration-150 ease-out hover:border-rule-2 hover:text-ink-2"
          >
            <Search
              size={13}
              className="shrink-0 transition-colors group-hover:text-ink-2"
            />
            <span className="flex-1 truncate text-left">Search library…</span>
          </button>
        </div>

        {/* Main Scrollable Navigation */}
        <div className="flex-1 overflow-y-auto pb-3">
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

          <SectionLabel
            label="Collections"
            action={
              <button
                type="button"
                onClick={() => setDialogOpen(true)}
                data-testid="new-collection-button"
                title="New collection"
                aria-label="New collection"
                className="flex h-5 w-5 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-3 hover:text-ink"
              >
                <Plus size={12} />
              </button>
            }
          />
          {collections.length > 0 ? (
            collections.map((col) => (
              <CollectionNavItem
                key={col._id}
                collection={col}
                count={
                  allHighlights.filter((h) =>
                    isHighlightInCollection(h, col._id),
                  ).length +
                    allNotes.filter((n) => n.collectionId === col._id).length ||
                  undefined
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
            ))
          ) : (
            <button
              type="button"
              onClick={() => setDialogOpen(true)}
              className="mx-2 flex w-[calc(100%-16px)] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ink-4 transition-colors hover:bg-paper-3 hover:text-ink-2"
            >
              <Plus size={12} className="shrink-0" />
              <span>Create a collection</span>
            </button>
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
              <div className="flex flex-wrap gap-1 px-4 pb-2">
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

          {/* Secondary library tools */}
          <div className="mt-3 border-t border-rule/60 pt-2">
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
          </div>
        </div>

        {/* Claude-inspired Docked Utility & Account Footer */}
        <div className="shrink-0 space-y-1 border-t border-rule bg-paper-2 py-2">
          {/* Pomodoro Focus Timer */}
          <PomodoroWidget variant="sidebar" />

          {/* Install Windows Desktop App (web dashboard only) */}
          {!runningInDesktop && (
            <button
              type="button"
              onClick={() => setInstallDesktopModalOpen(true)}
              aria-label="Install desktop app"
              title="Install Marginalia for Windows"
              data-testid="topnav-install-desktop"
              className="mx-2 flex w-[calc(100%-16px)] items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] text-ink-3 transition-all duration-150 ease-out hover:bg-paper-3 hover:text-ink-2"
            >
              <MonitorDown size={13} className="shrink-0 text-ink-4" />
              <span className="flex-1 truncate">Download desktop app</span>
            </button>
          )}

          {/* Upgrade to Premium (free tier users only) */}
          {isFreePlan && (
            <div className="px-2 pt-1">
              <button
                type="button"
                onClick={() => setPricingModalOpen(true)}
                data-testid="sidebar-upgrade-button"
                className="flex w-full items-center gap-2 rounded-lg border border-[oklch(62%_0.16_40_/_0.35)] bg-accent-tint/75 px-2.5 py-2 text-left text-[12.5px] font-medium text-ink transition-all duration-150 ease-out hover:border-[oklch(62%_0.16_40_/_0.55)] hover:bg-accent-tint active:scale-[0.99]"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent-2 text-paper">
                  <Zap size={11} />
                </span>
                <span className="flex-1 truncate">Upgrade to Premium</span>
                <span className="font-mono text-[9.5px] uppercase tracking-[0.06em] text-accent-2">
                  Pro
                </span>
              </button>
            </div>
          )}

          {/* Profile & Account Popover Row */}
          <div className="px-2 pt-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid="sidebar-profile-button"
                  className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-paper-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4"
                >
                  <Avatar className="h-8 w-8 shrink-0 ring-1 ring-rule">
                    <AvatarImage src={user?.image ?? ""} />
                    <AvatarFallback className="bg-[oklch(70%_0.08_40)] text-[11px] font-medium text-paper">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-ink">
                        {user?.name ?? "Account"}
                      </span>
                      <MidnightOilWhisper />
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-ink-4">
                      <span>
                        {usage?.plan === "premium" ? "Premium" : "Free plan"}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        {connection.isWebSocketConnected ? (
                          <>
                            <span className="inline-flex size-1.5 rounded-full bg-hl-sage-ink opacity-80" />
                            <span>Synced</span>
                          </>
                        ) : (
                          <>
                            <span className="inline-flex size-1.5 rounded-full bg-amber-500" />
                            <span>
                              {connection.hasEverConnected
                                ? "Reconnecting"
                                : "Connecting"}
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                  <ChevronsUpDown
                    size={13}
                    className="shrink-0 text-ink-4"
                    aria-hidden="true"
                  />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                align="start"
                sideOffset={8}
                className="w-[232px]"
              >
                <div className="px-2.5 py-2">
                  <p className="truncate text-xs font-medium text-ink">
                    {user?.name ?? "User"}
                  </p>
                  <p className="truncate text-[11px] text-ink-4">
                    {user?.email ?? ""}
                  </p>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => openSettings("account")}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <Settings size={12} /> Settings &amp; usage
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => openSettings("ai")}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <Sparkles size={12} /> AI &amp; MCP
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setFeatureAtlasOpen(true)}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <Compass size={12} /> Explore features
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setOnboardingOpen(true)}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <RotateCcw size={12} /> Replay onboarding
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setConnectExtensionModalOpen(true)}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <Link2 size={12} /> Connect extension
                </DropdownMenuItem>
                {!runningInDesktop ? (
                  <DropdownMenuItem
                    onClick={() => setInstallDesktopModalOpen(true)}
                    className="cursor-pointer gap-2 text-xs"
                  >
                    <MonitorDown size={12} /> Download desktop app
                  </DropdownMenuItem>
                ) : (
                  <>
                    <DropdownMenuItem
                      onClick={() => void toggleDesktopFocusHud()}
                      className="cursor-pointer gap-2 text-xs"
                    >
                      <PictureInPicture2 size={12} /> Floating Focus HUD
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => void startScreenSnip()}
                      className="cursor-pointer gap-2 text-xs"
                    >
                      <ScanText size={12} /> Screen Snip OCR
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => requestManualDesktopUpdateCheck()}
                      className="cursor-pointer gap-2 text-xs"
                    >
                      <RefreshCw size={12} /> Check for updates
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => void signOut()}
                  className="cursor-pointer gap-2 text-xs text-red-600 focus:text-red-600 dark:text-red-400"
                >
                  <LogOut size={12} /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </aside>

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
