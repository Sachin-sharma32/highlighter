import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "convex/react";
import {
  BookMarked,
  CheckSquare,
  Highlighter,
  NotebookPen,
  Sparkles,
} from "lucide-react";
import { api } from "../../../../convex/_generated/api";
import { useAppStore } from "@/store";
import {
  MOBILE_TAB_PATHS,
  resolveMobileTab,
  type MobileTabId,
} from "@/lib/mobileNav";
import { cn } from "@/lib/utils";

interface TabDef {
  id: MobileTabId;
  label: string;
  icon: typeof NotebookPen;
  testId: string;
}

const TABS: readonly TabDef[] = [
  {
    id: "notes",
    label: "Notes",
    icon: NotebookPen,
    testId: "mobile-tab-notes",
  },
  {
    id: "library",
    label: "Library",
    icon: Highlighter,
    testId: "mobile-tab-library",
  },
  {
    id: "books",
    label: "Books",
    icon: BookMarked,
    testId: "mobile-tab-books",
  },
  {
    id: "tasks",
    label: "Tasks",
    icon: CheckSquare,
    testId: "mobile-tab-tasks",
  },
  {
    id: "review",
    label: "Review",
    icon: Sparkles,
    testId: "mobile-tab-review",
  },
];

/**
 * Native iOS 5-tab frosted glass bottom Tab Bar (`54px + safe-area-inset-bottom`).
 * - Eliminates the mobile hamburger drawer completely.
 * - Shows subtle badge counts for open tasks.
 * - Re-tapping the active tab pops back to that tab's root or scrolls smoothly to top.
 */
export function IosBottomTabBar({ hidden = false }: { hidden?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const setSelectedNote = useAppStore((s) => s.setSelectedNote);
  const setSelectedHighlight = useAppStore((s) => s.setSelectedHighlight);
  const [bouncingTab, setBouncingTab] = useState<MobileTabId | null>(null);

  const activeTab = resolveMobileTab(location.pathname);

  // Lightweight subscription for open task badge (shared with TasksView cache).
  const todos = useQuery(api.todos.list);
  const openTaskCount = useMemo(
    () => (todos ?? []).filter((t) => !t.done).length,
    [todos],
  );

  function handleTabPress(tabId: MobileTabId) {
    setBouncingTab(tabId);
    window.setTimeout(() => {
      setBouncingTab((cur) => (cur === tabId ? null : cur));
    }, 240);

    const targetPath = MOBILE_TAB_PATHS[tabId];
    if (tabId === activeTab && location.pathname === targetPath) {
      // Native iOS polish: re-tapping an active root tab scrolls smoothly to top.
      const scroller = document.querySelector<HTMLElement>(
        "[data-ios-scroll-root]",
      );
      scroller?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setSelectedNote(null);
    setSelectedHighlight(null);
    navigate(targetPath);
  }

  return (
    <nav
      aria-label="Primary navigation"
      data-testid="mobile-tab-bar"
      className={cn(
        "ios-chrome ios-glass ios-hairline-t pb-safe fixed inset-x-0 bottom-0 z-40 transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] md:hidden",
        hidden ? "pointer-events-none translate-y-full" : "translate-y-0",
      )}
    >
      <div className="grid h-[var(--ios-tabbar-height)] grid-cols-5 items-stretch px-1">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = tab.id === activeTab;
          const badge = tab.id === "tasks" ? openTaskCount : 0;

          return (
            <button
              key={tab.id}
              type="button"
              data-testid={tab.testId}
              aria-current={active ? "page" : undefined}
              onClick={() => handleTabPress(tab.id)}
              className={cn(
                "relative flex flex-col items-center justify-center gap-[3px] pt-1 transition-colors",
                active ? "text-accent-2" : "text-ink-4 active:text-ink-2",
              )}
            >
              <span
                className={cn(
                  "relative flex items-center justify-center",
                  bouncingTab === tab.id && "animate-ios-tab-bounce",
                )}
              >
                <Icon
                  size={22}
                  strokeWidth={active ? 2.2 : 1.75}
                  aria-hidden="true"
                />
                {badge > 0 && (
                  <span
                    aria-label={`${badge} open`}
                    className="absolute -right-2.5 -top-1 flex min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[9.5px] font-semibold leading-[15px] tabular-nums text-paper shadow-sm"
                  >
                    {badge > 99 ? "99+" : badge}
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "text-[10.5px] leading-none tracking-[-0.01em]",
                  active ? "font-semibold" : "font-medium",
                )}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
