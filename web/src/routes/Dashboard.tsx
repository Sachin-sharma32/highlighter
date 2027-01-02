import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { PanelRight } from "lucide-react";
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
import { SplitSidePanel } from "@/components/SplitSidePanel";
import { CommandPalette } from "@/components/CommandPalette";
import { PricingModal } from "@/components/PricingModal";
import { OfflineBanner } from "@/components/OfflineBanner";
import { ConnectExtensionDialog } from "@/components/ConnectExtensionDialog";
import { InstallDesktopDialog } from "@/components/InstallDesktopDialog";
import { DesktopUpdater } from "@/components/DesktopUpdater";
import { DesktopCompanion } from "@/components/DesktopCompanion";
import { DesktopCaptionStrip } from "@/components/DesktopWindowControls";
import { SettingsDialog } from "@/components/SettingsDialog";
import { FeatureAtlasDialog } from "@/components/FeatureAtlasDialog";
import { OnboardingFlow } from "@/components/OnboardingFlow";
import { MarginBunny } from "@/components/MarginBunny";
import { InkFlourish } from "@/components/InkFlourish";
import { AskMarginaliaDialog } from "@/components/AskMarginaliaDialog";
import { IosBottomTabBar } from "@/components/mobile/IosBottomTabBar";
import { MobileLibraryHub } from "@/components/mobile/MobileLibraryHub";
import { MobilePomodoroController } from "@/components/mobile/MobilePomodoroView";
import { PaneWidthProvider } from "@/contexts/PaneLayoutContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useVisualViewport } from "@/hooks/useVisualViewport";
import { useAppStore } from "@/store";
import { isMobileDetailPath } from "@/lib/mobileNav";
import { parseDashboardPath } from "@/lib/routes";
import { readStartupTab, startupTabPath } from "@/lib/startupTab";
import {
  getPendingDeepLinkRoute,
  hideSideBrowser,
  isDesktopApp,
  subscribeDesktopNavigate,
} from "@/lib/desktop";
import type { Id } from "../../../convex/_generated/dataModel";

const SPECIAL_VIEWS = ["inbox", "all", "notes", "custom-notes"];

export default function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isMobile = useIsMobile();
  useVisualViewport(isMobile);

  const activeCollectionId = useAppStore((s) => s.activeCollectionId);
  const lastSelectedKind = useAppStore((s) => s.lastSelectedKind);
  const selectedHighlightId = useAppStore((s) => s.selectedHighlightId);
  const selectedNoteId = useAppStore((s) => s.selectedNoteId);
  const applyRouteState = useAppStore((s) => s.applyRouteState);
  const aiDialogOpen = useAppStore((s) => s.aiDialogOpen);
  const setAiDialogOpen = useAppStore((s) => s.setAiDialogOpen);
  const ankiStudyActive = useAppStore((s) => s.ankiStudyActive);
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);
  const sidePanelFullscreen = useAppStore((s) => s.sidePanelFullscreen);
  const sidePanelRatio = useAppStore((s) => s.sidePanelRatio);
  const toggleSidePanel = useAppStore((s) => s.toggleSidePanel);
  const setSidePanelRatio = useAppStore((s) => s.setSidePanelRatio);

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const runningInDesktop = isDesktopApp();

  // Safety belt: hide the native desktop child browser whenever the split side panel closes.
  useEffect(() => {
    if (!runningInDesktop) return;
    if (!sidePanelOpen || isMobile) {
      void hideSideBrowser();
    }
  }, [isMobile, runningInDesktop, sidePanelOpen]);

  // Keyboard shortcut: Ctrl+\ (or Cmd+\) toggles the split-screen side panel on web & desktop.
  useEffect(() => {
    if (isMobile) return;
    function onKeyDown(e: KeyboardEvent) {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key === "\\"
      ) {
        e.preventDefault();
        toggleSidePanel();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobile, toggleSidePanel]);

  const handleDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingSplit(true);
    },
    [],
  );

  const handleDividerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingSplit || !splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pointerFromRight = rect.right - e.clientX;
      setSidePanelRatio(pointerFromRight / rect.width);
    },
    [draggingSplit, setSidePanelRatio],
  );

  const handleDividerPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingSplit) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDraggingSplit(false);
    },
    [draggingSplit],
  );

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
    if (location.pathname === "/library" && !isMobile) {
      navigate("/highlights", { replace: true });
      return;
    }
    if (
      location.pathname === "/library" ||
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
  }, [location.pathname, searchParams, navigate, applyRouteState, isMobile]);

  const isLibraryHubRoute = isMobile && location.pathname === "/library";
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

  // On phones (and narrow desktop split panes), we show one column at a time:
  // `detailOpen` decides whether the list or detail takes the column.
  let content;
  let detailOpen = false;
  if (isLibraryHubRoute) {
    content = <MobileLibraryHub />;
  } else if (isBooksRoute) {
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

  const hideMobileTabBar =
    isMobile &&
    (detailOpen || isMobileDetailPath(location.pathname) || ankiStudyActive);
  const showDesktopSplit = !isMobile && sidePanelOpen;
  const showWebTopRightToggle =
    !isMobile && !runningInDesktop && !sidePanelOpen;

  return (
    <div
      className={
        isMobile
          ? "ios-mobile-shell flex flex-col overflow-hidden bg-[var(--ios-grouped-canvas)]"
          : "flex h-screen flex-col overflow-hidden bg-paper"
      }
      data-mobile-shell={isMobile ? "true" : undefined}
    >
      <OfflineBanner />
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {!isMobile && <Sidebar />}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {!isMobile && runningInDesktop && <DesktopCaptionStrip />}

          {/* Web top-right Split Side Panel toggle (desktop puts it next to window controls) */}
          {showWebTopRightToggle && (
            <button
              type="button"
              onClick={toggleSidePanel}
              data-testid="toggle-side-panel-button"
              aria-label="Open split side panel"
              title="Open split side panel (Ctrl+\)"
              className="absolute right-3 top-3 z-30 flex h-8 w-8 items-center justify-center rounded-lg border border-rule bg-paper/90 text-ink-3 shadow-paper-1 backdrop-blur-sm transition-all duration-150 hover:border-rule-2 hover:bg-paper-2 hover:text-ink active:scale-95"
            >
              <PanelRight size={15} />
            </button>
          )}

          {/* Working screen (splits 50/50 when Side Panel is open, resizable via middle divider) */}
          <div
            ref={splitContainerRef}
            className={
              draggingSplit
                ? "relative flex min-h-0 min-w-0 flex-1 select-none overflow-hidden"
                : "relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            }
          >
            <PaneWidthProvider
              singleColumn={showDesktopSplit}
              style={
                showDesktopSplit && !sidePanelFullscreen
                  ? { width: `${(1 - sidePanelRatio) * 100}%` }
                  : undefined
              }
              className={
                showDesktopSplit && sidePanelFullscreen
                  ? "hidden"
                  : showDesktopSplit
                    ? "relative flex min-h-0 min-w-[260px] shrink-0 overflow-hidden"
                    : "relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
              }
            >
              {content}
            </PaneWidthProvider>

            {showDesktopSplit && !sidePanelFullscreen && (
              <div
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label="Resize split panels"
                aria-valuenow={Math.round((1 - sidePanelRatio) * 100)}
                aria-valuemin={26}
                aria-valuemax={74}
                data-testid="split-pane-divider"
                title="Drag to resize · Double-click to reset 50/50"
                onPointerDown={handleDividerPointerDown}
                onPointerMove={handleDividerPointerMove}
                onPointerUp={handleDividerPointerUp}
                onPointerCancel={handleDividerPointerUp}
                onDoubleClick={() => setSidePanelRatio(0.5)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setSidePanelRatio(sidePanelRatio + 0.04);
                  } else if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setSidePanelRatio(sidePanelRatio - 0.04);
                  }
                }}
                className="group relative z-20 -mx-[3px] flex w-[7px] shrink-0 cursor-col-resize items-center justify-center focus-visible:outline-none"
              >
                <div
                  className={
                    draggingSplit
                      ? "h-full w-[2px] bg-accent transition-colors"
                      : "h-full w-px bg-rule transition-all group-hover:w-[2px] group-hover:bg-accent/75"
                  }
                />
                <div
                  className={
                    draggingSplit
                      ? "absolute h-10 w-1.5 rounded-full bg-accent shadow-sm"
                      : "absolute h-8 w-1 rounded-full bg-rule-2 opacity-0 transition-opacity group-hover:opacity-100"
                  }
                />
              </div>
            )}

            {showDesktopSplit && (
              <PaneWidthProvider
                inSidePanel
                className="relative flex min-h-0 min-w-[260px] flex-1 overflow-hidden border-l border-rule/40"
              >
                <SplitSidePanel />
              </PaneWidthProvider>
            )}
          </div>
        </div>
      </div>
      {isMobile && (
        <>
          <IosBottomTabBar hidden={hideMobileTabBar} />
          <MobilePomodoroController />
        </>
      )}
      <AskMarginaliaDialog open={aiDialogOpen} onOpenChange={setAiDialogOpen} />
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
