import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import {
  checkDesktopUpdate,
  getDesktopInfo,
  installDesktopUpdate,
  isDesktopApp,
  subscribeDesktopCheckUpdatesRequest,
  subscribeDesktopUpdateProgress,
} from "@/lib/desktop";
import {
  recordStartupAutoUpdateAttempt,
  shouldAutoInstallOnStartup,
  useDesktopUpdaterStore,
} from "@/lib/desktopUpdaterStore";

const STARTUP_CHECK_DELAY_MS = 1_500;
const PERIODIC_CHECK_INTERVAL_MS = 15 * 60 * 1_000;
const FOCUS_CHECK_MIN_GAP_MS = 5 * 60 * 1_000;

/**
 * Triggers downloading, verifying, and installing the available desktop update
 * (followed by automatic app restart). Safe to call from TopNav's "Update" button
 * or automatically on app startup.
 */
export async function triggerDesktopUpdateInstall(opts?: {
  automatic?: boolean;
  version?: string;
}): Promise<void> {
  const store = useDesktopUpdaterStore.getState();
  if (store.installing) return;

  store.setInstalling(true);
  store.setProgress(null);

  if (opts?.automatic && opts.version) {
    toast.info(`Updating Marginalia to v${opts.version}…`);
  }

  try {
    await installDesktopUpdate();
  } catch {
    store.setInstalling(false);
    toast.error(
      opts?.automatic
        ? "Auto-update couldn’t finish. Click Update in the top bar to retry."
        : "Update download failed. Please check your connection and try again.",
    );
  }
}

/**
 * Background updater controller active only inside the Windows desktop app:
 * - On startup (production builds): if an update is already available when the
 *   app opens, downloads, verifies, installs, and restarts automatically.
 * - While the app is open: automatically checks every 15 minutes and on window
 *   focus; if a new version arrives while open, surfaces the "Update" button in
 *   the TopNav bar so the user can update with one click without losing work.
 */
export function DesktopUpdater() {
  const runningInDesktop = isDesktopApp();
  const setAvailableUpdate = useDesktopUpdaterStore(
    (s) => s.setAvailableUpdate,
  );
  const setProgress = useDesktopUpdaterStore((s) => s.setProgress);

  const checkingRef = useRef(false);
  const lastCheckAtRef = useRef(0);
  const isDevRef = useRef(false);

  const runCheck = useCallback(
    async (mode: "startup" | "background" | "manual") => {
      if (checkingRef.current) return;
      checkingRef.current = true;
      lastCheckAtRef.current = Date.now();

      const loadingToast =
        mode === "manual" ? toast.loading("Checking for updates…") : undefined;

      try {
        const update = await checkDesktopUpdate();
        if (loadingToast !== undefined) toast.dismiss(loadingToast);

        if (update) {
          setAvailableUpdate(update);

          if (
            shouldAutoInstallOnStartup({
              isStartupCheck: mode === "startup",
              isDev: isDevRef.current,
              version: update.version,
            })
          ) {
            recordStartupAutoUpdateAttempt(update.version);
            await triggerDesktopUpdateInstall({
              automatic: true,
              version: update.version,
            });
            return;
          }

          if (mode === "manual") {
            toast.success(
              `Update v${update.version} ready — click Update in the top bar`,
            );
          }
        } else {
          setAvailableUpdate(null);
          if (mode === "manual") {
            toast.success("You’re on the latest version of Marginalia");
          }
        }
      } catch {
        if (loadingToast !== undefined) toast.dismiss(loadingToast);
        if (mode === "manual") {
          toast.info(
            "Could not reach the update server right now. Please try again later.",
          );
        }
      } finally {
        checkingRef.current = false;
      }
    },
    [setAvailableUpdate],
  );

  useEffect(() => {
    if (!runningInDesktop) return;

    let active = true;
    let unsubCheck: (() => void) | null = null;
    let unsubProgress: (() => void) | null = null;

    void getDesktopInfo().then((info) => {
      if (active && info) {
        isDevRef.current = info.isDev;
      }
    });

    const startupTimer = window.setTimeout(() => {
      if (active) void runCheck("startup");
    }, STARTUP_CHECK_DELAY_MS);

    const periodicTimer = window.setInterval(() => {
      if (active) void runCheck("background");
    }, PERIODIC_CHECK_INTERVAL_MS);

    const onWindowFocus = () => {
      if (Date.now() - lastCheckAtRef.current >= FOCUS_CHECK_MIN_GAP_MS) {
        void runCheck("background");
      }
    };
    window.addEventListener("focus", onWindowFocus);

    void subscribeDesktopCheckUpdatesRequest(() => {
      if (active) void runCheck("manual");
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
      window.removeEventListener("focus", onWindowFocus);
      unsubCheck?.();
      unsubProgress?.();
    };
  }, [runningInDesktop, runCheck, setProgress]);

  return null;
}
