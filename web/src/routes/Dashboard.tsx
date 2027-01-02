import { useEffect } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { TopNav } from "@/components/TopNav";
import { Sidebar } from "@/components/Sidebar";
import { HighlightList } from "@/components/HighlightList";
import { HighlightDetail } from "@/components/HighlightDetail";
import { CollectionList } from "@/components/CollectionList";
import { NotesList } from "@/components/NotesList";
import { NoteDetail } from "@/components/NoteDetail";
import { BooksView } from "@/components/BooksView";
import { BookReader } from "@/components/BookReader";
import { TasksView } from "@/components/TasksView";
import { ReviewView } from "@/components/ReviewView";
import { ArchiveView } from "@/components/ArchiveView";
import { CommandPalette } from "@/components/CommandPalette";
import { PricingModal } from "@/components/PricingModal";
import { UsageBanner } from "@/components/UsageBanner";
import { OfflineBanner } from "@/components/OfflineBanner";
import { ConnectExtensionDialog } from "@/components/ConnectExtensionDialog";
import { InstallDesktopDialog } from "@/components/InstallDesktopDialog";
import { DesktopUpdater } from "@/components/DesktopUpdater";
import { DesktopCompanion } from "@/components/DesktopCompanion";
import { SettingsDialog } from "@/components/SettingsDialog";
import { FeatureAtlasDialog } from "@/components/FeatureAtlasDialog";
import { OnboardingFlow } from "@/components/OnboardingFlow";
import { MarginBunny } from "@/components/MarginBunny";
import { InkFlourish } from "@/components/InkFlourish";
import { useAppStore } from "@/store";
import { parseDashboardPath } from "@/lib/routes";
import { readStartupTab, startupTabPath } from "@/lib/startupTab";
import {
  getPendingDeepLinkRoute,
  isDesktopApp,
  subscribeDesktopNavigate,
} from "@/lib/desktop";
import type { Id } from "../../../convex/_generated/dataModel";

const SPECIAL_VIEWS = ["inbox", "all", "notes", "custom-notes"];

export default function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activeCollectionId = useAppStore((s) => s.activeCollectionId);
  const lastSelectedKind = useAppStore((s) => s.lastSelectedKind);
  const selectedHighlightId = useAppStore((s) => s.selectedHighlightId);
  const selectedNoteId = useAppStore((s) => s.selectedNoteId);
  const applyRouteState = useAppStore((s) => s.applyRouteState);

  // Listen for route navigation requests sent from desktop overlays (Spotlight / Quick Capture)
  // and drain any cold-launch `marginalia://` deep-link route.
  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void getPendingDeepLinkRoute().then((pendingPath) => {
      if (
        active &&
        pendingPath &&
        pendingPath.startsWith("/") &&
        !pendingPath.startsWith("//")
      ) {
        navigate(pendingPath);
      }
    });
    void subscribeDesktopNavigate((path) => {
      if (active && path.startsWith("/") && !path.startsWith("//")) {
        navigate(path);
      }
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [navigate]);

  // Sync URL → Zustand state so direct links, bookmarks, refresh, and
  // back/forward navigation always land on the exact right view/item.
  useEffect(() => {
    const noteParam = searchParams.get("note");
    const viewParam = searchParams.get("view");
    if (noteParam) {
      navigate(`/notes/${encodeURIComponent(noteParam)}`, { replace: true });
      return;
    }
    if (viewParam === "notes") {
      navigate("/notes", { replace: true });
      return;
    }
    if (location.pathname === "/") {
      const target = startupTabPath(readStartupTab());
      if (target !== "/notes") {
        navigate(target, { replace: true });
        return;
      }
    }
    if (
      /^\/settings(?:\/|$)/.test(location.pathname) ||
      /^\/books(?:\/|$)/.test(location.pathname) ||
      /^\/tasks(?:\/|$)/.test(location.pathname) ||
      /^\/review(?:\/|$)/.test(location.pathname) ||
      /^\/archive(?:\/|$)/.test(location.pathname)
    ) {
      return;
    }
    const parsed = parseDashboardPath(location.pathname);
    applyRouteState(parsed);
  }, [location.pathname, searchParams, navigate, applyRouteState]);

  const isBooksRoute = /^\/books(?:\/|$)/.test(location.pathname);
  const isTasksRoute = /^\/tasks(?:\/|$)/.test(location.pathname);
  const isReviewRoute = /^\/review(?:\/|$)/.test(location.pathname);
  const isArchiveRoute = /^\/archive(?:\/|$)/.test(location.pathname);
  const bookIdMatch = location.pathname.match(/^\/books\/([^/]+)$/);
  const activeBookId = bookIdMatch
    ? (decodeURIComponent(bookIdMatch[1]) as Id<"books">)
    : null;

  const isNotes = activeCollectionId === "custom-notes";
  const isCollection = !SPECIAL_VIEWS.includes(activeCollectionId as string);

  // On phones we can only show one pane at a time. `detailOpen` decides whether
  // the list (false) or the detail (true) takes over the single mobile column.
  // From `md` up both panes are always visible, so the flag is purely advisory.
  let content;
  let detailOpen: boolean;
  if (isBooksRoute) {
    content = activeBookId ? (
      <BookReader bookId={activeBookId} />
    ) : (
      <BooksView />
    );
  } else if (isTasksRoute) {
    content = <TasksView />;
  } else if (isReviewRoute) {
    content = <ReviewView />;
  } else if (isArchiveRoute) {
    content = <ArchiveView />;
  } else if (isNotes) {
    detailOpen = selectedNoteId !== null;
    content = (
      <>
        <NotesList mobileHidden={detailOpen} />
        <NoteDetail mobileHidden={!detailOpen} />
      </>
    );
  } else if (isCollection) {
    // A collection can hold both highlights and notes; show the matching
    // detail pane for whichever the user selected last.
    const noteSelected = lastSelectedKind === "note";
    detailOpen = noteSelected
      ? selectedNoteId !== null
      : selectedHighlightId !== null;
    content = (
      <>
        <CollectionList mobileHidden={detailOpen} />
        {noteSelected ? (
          <NoteDetail mobileHidden={!detailOpen} />
        ) : (
          <HighlightDetail mobileHidden={!detailOpen} />
        )}
      </>
    );
  } else {
    detailOpen = selectedHighlightId !== null;
    content = (
      <>
        <HighlightList mobileHidden={detailOpen} />
        <HighlightDetail mobileHidden={!detailOpen} />
      </>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-paper">
      <TopNav />
      <UsageBanner />
      <OfflineBanner />
      <div className="relative flex flex-1 overflow-hidden">
        <Sidebar />
        {content}
      </div>
      <CommandPalette />
      <PricingModal />
      <ConnectExtensionDialog />
      <InstallDesktopDialog />
      <DesktopUpdater />
      <DesktopCompanion />
      <SettingsDialog />
      <FeatureAtlasDialog />
      <OnboardingFlow />
      <MarginBunny />
      <InkFlourish />
    </div>
  );
}
