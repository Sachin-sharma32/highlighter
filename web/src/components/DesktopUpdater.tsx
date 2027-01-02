import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import {
  checkDesktopUpdate,
  installDesktopUpdate,
  isDesktopApp,
  subscribeDesktopCheckUpdatesRequest,
  subscribeDesktopUpdateProgress,
  type DesktopUpdateInfo,
  type DesktopUpdateProgress,
} from "@/lib/desktop";

const STARTUP_CHECK_DELAY_MS = 4_000;
const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1_000;

export function DesktopUpdater() {
  const runningInDesktop = isDesktopApp();
  const [availableUpdate, setAvailableUpdate] =
    useState<DesktopUpdateInfo | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<DesktopUpdateProgress | null>(null);
  const checkingRef = useRef(false);

  const runCheck = useCallback(async (manual: boolean) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    const loadingToast = manual
      ? toast.loading("Checking for updates…")
      : undefined;

    try {
      const update = await checkDesktopUpdate();
      if (loadingToast !== undefined) toast.dismiss(loadingToast);

      if (update) {
        setAvailableUpdate(update);
        setDismissedVersion(null);
        if (manual) {
          toast.success(`Update v${update.version} is available`);
        }
      } else if (manual) {
        toast.success("You’re on the latest version of Marginalia");
      }
    } catch {
      if (loadingToast !== undefined) toast.dismiss(loadingToast);
      if (manual) {
        toast.info(
          "Could not reach the update server right now. Please try again later.",
        );
      }
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!runningInDesktop) return;

    const startupTimer = window.setTimeout(() => {
      void runCheck(false);
    }, STARTUP_CHECK_DELAY_MS);

    const periodicTimer = window.setInterval(() => {
      void runCheck(false);
    }, PERIODIC_CHECK_INTERVAL_MS);

    let active = true;
    let unsubCheck: (() => void) | null = null;
    let unsubProgress: (() => void) | null = null;

    void subscribeDesktopCheckUpdatesRequest(() => {
      if (active) void runCheck(true);
    }).then((fn) => {
      if (active) unsubCheck = fn;
      else fn();
    });

    void subscribeDesktopUpdateProgress((next) => {
      if (active) setProgress(next);
    }).then((fn) => {
      if (active) unsubProgress = fn;
      else fn();
    });

    return () => {
      active = false;
      window.clearTimeout(startupTimer);
      window.clearInterval(periodicTimer);
      unsubCheck?.();
      unsubProgress?.();
    };
  }, [runningInDesktop, runCheck]);

  if (!runningInDesktop || !availableUpdate) return null;
  if (dismissedVersion === availableUpdate.version && !installing) return null;

  const pct =
    progress && progress.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;

  async function handleInstall() {
    if (installing) return;
    setInstalling(true);
    setProgress(null);
    try {
      await installDesktopUpdate();
    } catch {
      setInstalling(false);
      toast.error(
        "Update download failed. Please check your connection and try again.",
      );
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="desktop-update-banner"
      className="fixed bottom-4 right-4 z-50 w-[320px] animate-fade-up rounded-lg border border-rule-2 bg-paper p-3.5 shadow-paper-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-accent/35 bg-accent-tint text-accent-2">
            <RefreshCw size={12} className={installing ? "animate-spin" : ""} />
          </span>
          <div>
            <div className="text-xs font-medium text-ink">
              Marginalia v{availableUpdate.version} ready
            </div>
            <div className="font-mono text-[10px] text-ink-4">
              Current v{availableUpdate.currentVersion}
            </div>
          </div>
        </div>
        {!installing && (
          <button
            type="button"
            onClick={() => setDismissedVersion(availableUpdate.version)}
            aria-label="Dismiss update notification"
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
          >
            <X size={12} />
          </button>
        )}
      </div>

      {availableUpdate.notes && !installing && (
        <p className="m-0 mt-2 line-clamp-2 text-[11.5px] leading-relaxed text-ink-3">
          {availableUpdate.notes}
        </p>
      )}

      {installing && (
        <div className="mt-2.5 space-y-1">
          <div className="flex items-center justify-between font-mono text-[10px] text-ink-3">
            <span>Downloading signed update…</span>
            {pct !== null && <span className="tabular-nums">{pct}%</span>}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{ width: `${pct ?? 25}%` }}
            />
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          disabled={installing}
          onClick={() => void handleInstall()}
          data-testid="desktop-update-install"
          className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md bg-ink px-3 text-[11.5px] font-medium text-paper transition-colors hover:bg-ink-2 disabled:opacity-60"
        >
          {installing ? (
            <>
              <Loader2 size={11} className="animate-spin" />
              Installing…
            </>
          ) : (
            <>
              <Download size={11} />
              Update &amp; restart
            </>
          )}
        </button>
        {!installing && (
          <button
            type="button"
            onClick={() => setDismissedVersion(availableUpdate.version)}
            className="inline-flex h-7 items-center justify-center rounded-md border border-rule bg-paper-2 px-2.5 text-[11.5px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
          >
            Later
          </button>
        )}
      </div>
    </div>
  );
}
