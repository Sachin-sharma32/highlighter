import { useAuthActions } from "@convex-dev/auth/react";
import { useQuery } from "convex/react";
import {
  Search,
  Sparkles,
  LogOut,
  Link2,
  Settings,
  Menu,
  MonitorDown,
  PictureInPicture2,
  RefreshCw,
  ScanText,
  Download,
  Loader2,
  Compass,
  RotateCcw,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEffect, useRef, useState } from "react";
import { AskMarginaliaDialog } from "@/components/AskMarginaliaDialog";
import { BrandMark } from "@/components/BrandMark";
import { PomodoroWidget } from "@/components/PomodoroWidget";
import { BunnyEarsIcon } from "@/components/MarginBunny";
import { DesktopWindowControls } from "@/components/DesktopWindowControls";
import { triggerDesktopUpdateInstall } from "@/components/DesktopUpdater";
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
import {
  EX_LIBRIS_MARKS,
  EX_LIBRIS_TAP_THRESHOLD,
  EX_LIBRIS_TAP_WINDOW_MS,
} from "@/lib/easterEggs";

export function TopNav() {
  const { signOut } = useAuthActions();
  const user = useQuery(api.users.currentUser);
  const {
    setCommandPaletteOpen,
    setConnectExtensionModalOpen,
    setInstallDesktopModalOpen,
    aiDialogOpen,
    setAiDialogOpen,
    setFeatureAtlasOpen,
    setOnboardingOpen,
    openSettings,
    toggleSidebar,
  } = useAppStore();
  const runningInDesktop = isDesktopApp();
  const availableUpdate = useDesktopUpdaterStore((s) => s.availableUpdate);
  const updatingApp = useDesktopUpdaterStore((s) => s.installing);
  const updateProgress = useDesktopUpdaterStore((s) => s.progress);
  const updatePct = computeUpdatePercent(updateProgress);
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

  function handleLogoTap(e: React.MouseEvent<HTMLButtonElement>) {
    const now = e.timeStamp;
    // If ink is still wet, cycle immediately on each tap.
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

  const activeMark = stampIndex !== null ? EX_LIBRIS_MARKS[stampIndex] : null;

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n: string) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "M";

  return (
    <>
      <div
        data-tauri-drag-region={runningInDesktop ? "" : undefined}
        className={`flex shrink-0 items-center gap-2.5 border-b border-rule bg-paper ${
          runningInDesktop
            ? "h-[50px] select-none pl-4 pr-0"
            : "h-[54px] px-4 sm:px-5"
        }`}
        data-testid="topnav"
      >
        {/* Hamburger — toggles the sidebar drawer below the lg breakpoint. */}
        <button
          onClick={toggleSidebar}
          aria-label="Toggle sidebar"
          data-testid="topnav-menu-button"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink lg:hidden"
        >
          <Menu size={18} />
        </button>

        {/* Brand Mark + Wordmark (+ hidden Ex Libris rubber stamp Easter egg on 5 rapid taps) */}
        <div
          data-tauri-drag-region={runningInDesktop ? "" : undefined}
          className="flex items-center gap-2.5"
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
            <BrandMark size={28} />
          </button>
          <span
            data-tauri-drag-region={runningInDesktop ? "" : undefined}
            className="hidden font-display text-[15.5px] font-medium tracking-[-0.02em] text-ink sm:inline"
          >
            Marginalia
          </span>
          {activeMark && (
            <span
              key={stampNonce}
              data-testid="ex-libris-stamp"
              data-mark={activeMark.id}
              title={`Ex Libris · ${activeMark.name}`}
              className="ex-libris-stamp inline-flex select-none items-center gap-1 rounded-full border border-[oklch(62%_0.16_40_/_0.45)] bg-accent-tint px-2 py-0.5 text-accent-2 shadow-paper-1"
            >
              {activeMark.id === "hare" ? (
                <BunnyEarsIcon size={12} />
              ) : (
                <span className="font-display text-xs leading-none">
                  {activeMark.glyph}
                </span>
              )}
              <span className="hidden font-display text-[10px] italic tracking-wide md:inline">
                Ex Libris
              </span>
            </span>
          )}
        </div>

        {/* Clean drag spacer on desktop lg+; compact search trigger on mobile/tablet where sidebar is a drawer */}
        <div
          data-tauri-drag-region={runningInDesktop ? "" : undefined}
          className="flex h-full min-w-[24px] flex-1 items-center justify-center px-2"
        >
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label="Search library"
            className="group flex h-8 w-full max-w-[300px] items-center gap-2 rounded-lg border border-rule bg-paper-2 px-3 text-xs text-ink-4 transition-all duration-150 hover:border-rule-2 hover:bg-paper hover:text-ink-3 lg:hidden"
          >
            <Search size={13} className="shrink-0" />
            <span className="flex-1 truncate text-left">Search…</span>
            <kbd className="hidden rounded-[5px] border border-rule-2 bg-paper px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-3 sm:inline-flex">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Right utility cluster with comfortable vertical breathing room */}
        <div className="flex shrink-0 items-center gap-2">
          <PomodoroWidget />

          {/* Install Windows Desktop App (web dashboard only) */}
          {!runningInDesktop && (
            <button
              type="button"
              onClick={() => setInstallDesktopModalOpen(true)}
              aria-label="Install desktop app"
              title="Install Marginalia for Windows"
              data-testid="topnav-install-desktop"
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 text-xs text-ink-2 transition-all duration-150 ease-out hover:border-rule-2 hover:bg-paper-2 hover:text-ink"
            >
              <MonitorDown size={13} className="text-ink-3" />
              <span className="hidden xl:inline">Desktop app</span>
            </button>
          )}

          {/* Live Update button (desktop app only, appears automatically when a new release is ready) */}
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
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-accent/50 bg-accent-tint px-3 text-xs font-medium text-accent-2 transition-all duration-150 ease-out hover:border-accent hover:bg-accent/15 hover:text-ink disabled:opacity-75"
            >
              {updatingApp ? (
                <>
                  <Loader2 size={12} className="animate-spin" />
                  <span className="font-mono text-[11px] tabular-nums">
                    {updatePct !== null
                      ? `Updating ${updatePct}%`
                      : "Updating…"}
                  </span>
                </>
              ) : (
                <>
                  <Download size={12} />
                  <span>Update</span>
                </>
              )}
            </button>
          )}

          {/* Ask Marginalia */}
          <button
            onClick={() => setAiDialogOpen(true)}
            aria-label="Ask Marginalia"
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-rule bg-paper-2/60 px-3 text-xs font-medium text-ink-2 transition-all duration-150 ease-out hover:border-[oklch(62%_0.16_40_/_0.4)] hover:bg-accent-tint hover:text-ink"
          >
            <Sparkles size={12} className="text-accent-2" />
            <span className="hidden md:inline">Ask Marginalia</span>
          </button>

          {/* Avatar / menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="h-8 w-8 overflow-hidden rounded-full ring-[oklch(62%_0.16_40_/_0.5)] ring-offset-1 ring-offset-paper transition-shadow duration-200 hover:ring-2">
                <Avatar className="h-8 w-8">
                  <AvatarImage src={user?.image ?? ""} />
                  <AvatarFallback className="bg-[oklch(70%_0.08_40)] text-[12px] font-medium text-paper">
                    {initials}
                  </AvatarFallback>
                </Avatar>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[192px]">
              <div className="px-2 py-1.5">
                <p className="text-xs font-medium text-ink">
                  {user?.name ?? "User"}
                </p>
                <p className="text-xs text-ink-4">{user?.email ?? ""}</p>
              </div>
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
              <DropdownMenuSeparator />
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
                  <MonitorDown size={12} /> Install desktop app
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
              <DropdownMenuItem
                onClick={() => openSettings("appearance")}
                className="cursor-pointer gap-2 text-xs"
              >
                <Settings size={12} /> Settings
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => openSettings("ai")}
                className="cursor-pointer gap-2 text-xs"
              >
                <Sparkles size={12} /> AI & MCP
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => void signOut()}
                className="cursor-pointer gap-2 text-xs text-red-600"
              >
                <LogOut size={12} /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {runningInDesktop && (
          <>
            <span
              className="ml-0.5 h-5 w-px shrink-0 bg-rule"
              aria-hidden="true"
            />
            <DesktopWindowControls />
          </>
        )}
      </div>

      <AskMarginaliaDialog open={aiDialogOpen} onOpenChange={setAiDialogOpen} />
    </>
  );
}
