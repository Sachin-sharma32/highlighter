import { useEffect, useState } from "react";
import { PanelRight, PanelRightClose } from "lucide-react";
import {
  closeDesktopWindow,
  isDesktopApp,
  isDesktopWindowMaximized,
  minimizeDesktopWindow,
  subscribeDesktopMaximized,
  toggleMaximizeDesktopWindow,
} from "@/lib/desktop";
import { useAppStore } from "@/store";
import { cn } from "@/lib/utils";

/**
 * Native Windows 11-style Minimize / Maximize-Restore / Close buttons
 * designed to sit flush on the right edge of Marginalia's unified title bar.
 */
export function DesktopWindowControls({ className }: { className?: string }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    void isDesktopWindowMaximized().then((val) => {
      if (active) setMaximized(val);
    });
    void subscribeDesktopMaximized((val) => {
      if (active) setMaximized(val);
    }).then((fn) => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  if (!isDesktopApp()) return null;

  return (
    <div
      data-testid="desktop-window-controls"
      className={cn("flex h-full shrink-0 items-stretch", className)}
    >
      <button
        type="button"
        onClick={() => void minimizeDesktopWindow()}
        aria-label="Minimize window"
        title="Minimize"
        data-testid="desktop-window-minimize"
        className="flex h-full w-[42px] items-center justify-center text-ink-3 transition-colors duration-100 hover:bg-paper-2 hover:text-ink active:bg-paper-3"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M1 5h8"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </svg>
      </button>

      <button
        type="button"
        onClick={() =>
          void toggleMaximizeDesktopWindow().then((next) => setMaximized(next))
        }
        aria-label={maximized ? "Restore window" : "Maximize window"}
        title={maximized ? "Restore" : "Maximize"}
        data-testid="desktop-window-maximize"
        className="flex h-full w-[42px] items-center justify-center text-ink-3 transition-colors duration-100 hover:bg-paper-2 hover:text-ink active:bg-paper-3"
      >
        {maximized ? (
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1.5"
              y="3"
              width="5.5"
              height="5.5"
              rx="0.6"
              stroke="currentColor"
              strokeWidth="1.1"
            />
            <path
              d="M3.2 3V2.1a.6.6 0 0 1 .6-.6h4.1a.6.6 0 0 1 .6.6v4.1a.6.6 0 0 1-.6.6H7"
              stroke="currentColor"
              strokeWidth="1.1"
            />
          </svg>
        ) : (
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1.5"
              y="1.5"
              width="7"
              height="7"
              rx="0.7"
              stroke="currentColor"
              strokeWidth="1.1"
            />
          </svg>
        )}
      </button>

      <button
        type="button"
        onClick={() => void closeDesktopWindow()}
        aria-label="Close window"
        title="Close"
        data-testid="desktop-window-close"
        className="flex h-full w-[44px] items-center justify-center text-ink-3 transition-colors duration-100 hover:bg-[#c42b1c] hover:text-white active:bg-[#a82316]"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M1.75 1.75 8.25 8.25M8.25 1.75 1.75 8.25"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}

/**
 * Minimal transparent floating title bar used on non-dashboard routes
 * (e.g. Sign In, Reader, OAuth) when running in the frameless Tauri shell.
 */
export function DesktopTitlebarOverlay() {
  if (!isDesktopApp()) return null;

  return (
    <div
      data-tauri-drag-region
      data-testid="desktop-titlebar-overlay"
      className="fixed inset-x-0 top-0 z-50 flex h-9 select-none items-center justify-between bg-transparent pl-3"
    >
      <div
        data-tauri-drag-region
        className="flex h-full flex-1 items-center gap-2"
      />
      <DesktopWindowControls />
    </div>
  );
}

/**
 * Seamless, borderless desktop caption strip rendered at the top of the main
 * canvas ONLY inside the frameless Tauri Windows app. Blends directly into the
 * paper surface so window drag, split Side Panel toggle, and native
 * Minimize/Maximize/Close stay accessible without adding a heavy toolbar.
 */
export function DesktopCaptionStrip() {
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);
  const toggleSidePanel = useAppStore((s) => s.toggleSidePanel);

  if (!isDesktopApp()) return null;

  return (
    <div
      data-tauri-drag-region
      data-testid="desktop-caption-strip"
      className="flex h-8 shrink-0 select-none items-stretch justify-end bg-paper"
    >
      <div data-tauri-drag-region className="h-full flex-1" />
      <button
        type="button"
        onClick={toggleSidePanel}
        aria-label={
          sidePanelOpen ? "Close split side panel" : "Open split side panel"
        }
        aria-pressed={sidePanelOpen}
        title={
          sidePanelOpen
            ? "Close side panel (Ctrl+\\)"
            : "Toggle split side panel (Ctrl+\\)"
        }
        data-testid="toggle-side-panel-button"
        className={cn(
          "flex h-full w-10 items-center justify-center transition-colors duration-100",
          sidePanelOpen
            ? "bg-accent-tint text-accent-2 hover:bg-accent-tint"
            : "text-ink-3 hover:bg-paper-2 hover:text-ink active:bg-paper-3",
        )}
      >
        {sidePanelOpen ? (
          <PanelRightClose size={14} />
        ) : (
          <PanelRight size={14} />
        )}
      </button>
      <span className="my-1.5 w-px shrink-0 bg-rule" aria-hidden="true" />
      <DesktopWindowControls />
    </div>
  );
}
