import { useEffect, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  BellOff,
  HardDrive,
  Layers,
  Loader2,
  Monitor,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useAppStore } from "@/store";
import { friendlyErrorMessage } from "@/lib/errors";
import {
  BUNNY_CADENCE_OPTIONS,
  BUNNY_QUICK_MINUTE_PRESETS,
  clampCustomIntervalMinutes,
  DEFAULT_CUSTOM_INTERVAL_MINUTES,
  isSnoozed,
  MAX_CUSTOM_INTERVAL_MINUTES,
  MIN_CUSTOM_INTERVAL_MINUTES,
  resetBunnyNextPeekFromNow,
  type BunnyCadence,
} from "@/lib/bunny";
import { BunnyEarsIcon } from "@/components/MarginBunny";
import {
  clearFlashcardMediaCache,
  getDesktopAutostartEnabled,
  getFlashcardMediaCacheStats,
  isDesktopApp,
  openDesktopMicroReview,
  sendDesktopNotification,
  setDesktopAutostartEnabled,
  showDesktopBunnyOverlay,
  toggleDesktopFocusHud,
  type FlashcardMediaCacheStats,
} from "@/lib/desktop";
import {
  formatCacheSize,
  resetMemoryFlashcardMediaCache,
} from "@/lib/desktopFlashcards";
import {
  readDesktopPrefs,
  writeDesktopPrefs,
  type DesktopCompanionPrefs,
} from "@/lib/desktopCompanion";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window
    .btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function describeDevice(userAgent: string): {
  label: string;
  isMobile: boolean;
} {
  const ua = userAgent.toLowerCase();
  const isMobile = /iphone|ipad|ipod|android|mobile/.test(ua);
  if (/iphone|ipad|ipod/.test(ua)) return { label: "iPhone / iPad", isMobile };
  if (/android/.test(ua)) return { label: "Android device", isMobile };
  if (/edg\//.test(ua)) return { label: "Microsoft Edge (PC)", isMobile };
  if (/chrome\//.test(ua)) return { label: "Chrome (PC)", isMobile };
  if (/firefox\//.test(ua)) return { label: "Firefox (PC)", isMobile };
  if (/safari\//.test(ua)) return { label: "Safari (Mac)", isMobile };
  return { label: "Web browser", isMobile };
}

export function NotificationsTab() {
  const navigate = useNavigate();
  const closeSettings = useAppStore((s) => s.closeSettings);
  const summonBunny = useAppStore((s) => s.summonBunny);
  const settings = useQuery(api.notifications.getSettings);
  const bunnyConfig = useQuery(api.bunny.getConfig);
  const updateBunnySettings = useMutation(api.bunny.updateSettings);
  const setEnabled = useMutation(api.notifications.setEnabled);
  const saveSubscription = useMutation(api.notifications.saveSubscription);
  const removeSubscription = useMutation(api.notifications.removeSubscription);
  const sendTestPush = useAction(api.notificationsDispatch.sendTestPush);

  const [permission, setPermission] = useState<
    NotificationPermission | "unsupported"
  >(() =>
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported",
  );
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const runningInDesktop = isDesktopApp();
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [desktopPrefs, setDesktopPrefs] = useState<DesktopCompanionPrefs>(() =>
    readDesktopPrefs(),
  );
  const [mediaCacheStats, setMediaCacheStats] =
    useState<FlashcardMediaCacheStats | null>(null);
  const [clearingMediaCache, setClearingMediaCache] = useState(false);
  const [customBunnyMinsDraft, setCustomBunnyMinsDraft] = useState(
    String(DEFAULT_CUSTOM_INTERVAL_MINUTES),
  );

  const bunnyIntervalMinutes =
    bunnyConfig?.intervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;

  useEffect(() => {
    setCustomBunnyMinsDraft(String(bunnyIntervalMinutes));
  }, [bunnyIntervalMinutes]);

  useEffect(() => {
    if (!runningInDesktop) return;
    let active = true;
    void getDesktopAutostartEnabled().then((enabled) => {
      if (active) setAutostartEnabled(enabled);
    });
    void getFlashcardMediaCacheStats().then((stats) => {
      if (active) setMediaCacheStats(stats);
    });
    return () => {
      active = false;
    };
  }, [runningInDesktop]);

  async function handleClearMediaCache() {
    setClearingMediaCache(true);
    try {
      const freed = await clearFlashcardMediaCache();
      resetMemoryFlashcardMediaCache();
      const updated = await getFlashcardMediaCacheStats();
      setMediaCacheStats(updated);
      toast.success(
        freed > 0
          ? `Cleared ${formatCacheSize(freed)} of cached flashcard media`
          : "Flashcard media cache is already empty",
      );
    } catch {
      toast.error("Could not clear flashcard media cache.");
    } finally {
      setClearingMediaCache(false);
    }
  }

  function updateDesktopPref(patch: Partial<DesktopCompanionPrefs>) {
    setDesktopPrefs(writeDesktopPrefs(patch));
  }

  async function handleToggleAutostart(next: boolean) {
    setAutostartBusy(true);
    try {
      const updated = await setDesktopAutostartEnabled(next);
      setAutostartEnabled(updated);
      toast.success(
        updated
          ? "Marginalia will start automatically on Windows login"
          : "Launch at startup disabled",
      );
    } catch {
      toast.error("Could not update Windows startup setting.");
    } finally {
      setAutostartBusy(false);
    }
  }

  async function handleTestDesktopToast() {
    try {
      await sendDesktopNotification(
        "Marginalia Windows Notifications",
        "Native Windows Toast alerts are active for due tasks and Pomodoro sessions.",
      );
      toast.success("Sent native Windows Toast notification");
    } catch {
      toast.error("Could not show Windows notification.");
    }
  }

  const pushSupported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  useEffect(() => {
    if (!pushSupported) return;
    void (async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration("/sw.js");
        if (!reg) return;
        const sub = await reg.pushManager.getSubscription();
        setCurrentEndpoint(sub?.endpoint ?? null);
      } catch {
        /* ignore */
      }
    })();
  }, [pushSupported]);

  const isThisDeviceSubscribed = Boolean(
    currentEndpoint &&
    settings?.subscriptions.some((s) => s.endpoint === currentEndpoint),
  );

  async function handleToggleMaster(next: boolean) {
    try {
      await setEnabled({ enabled: next });
      toast.success(
        next ? "To-do notifications enabled" : "To-do notifications disabled",
      );
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not update notification setting."),
      );
    }
  }

  async function handleEnableThisDevice() {
    if (!pushSupported) {
      toast.error("Push notifications are not supported in this browser.");
      return;
    }
    if (!settings?.vapidPublicKey) {
      toast.error("Web Push is not configured on the server yet.");
      return;
    }

    setBusy(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") {
        toast.error(
          "Notification permission was denied. Allow notifications in browser settings to continue.",
        );
        return;
      }

      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const keyBytes = urlBase64ToUint8Array(settings.vapidPublicKey);
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes.buffer as ArrayBuffer,
        });
      }

      const p256dh = arrayBufferToBase64Url(sub.getKey("p256dh"));
      const auth = arrayBufferToBase64Url(sub.getKey("auth"));
      if (!p256dh || !auth) {
        throw new Error("Could not read browser push keys.");
      }

      await saveSubscription({
        endpoint: sub.endpoint,
        p256dh,
        auth,
        userAgent: navigator.userAgent,
      });
      setCurrentEndpoint(sub.endpoint);
      toast.success("Notifications enabled on this device");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "Could not enable notifications on this device.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDisableThisDevice() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      const endpoint = sub?.endpoint ?? currentEndpoint;
      if (sub) await sub.unsubscribe();
      if (endpoint) await removeSubscription({ endpoint });
      setCurrentEndpoint(null);
      toast.success("Notifications disabled on this device");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not disable notifications."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveDevice(
    id: Id<"pushSubscriptions">,
    endpoint: string,
  ) {
    try {
      await removeSubscription({ id });
      if (endpoint === currentEndpoint) setCurrentEndpoint(null);
      toast.success("Device removed");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not remove device."));
    }
  }

  async function handleSendTest() {
    setTesting(true);
    try {
      const res = await sendTestPush({});
      if (res.sent > 0) {
        toast.success(`Test notification sent to ${res.sent} device(s)`);
      } else {
        toast.error("No devices could be reached.");
      }
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not send test notification."),
      );
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-6 pb-12">
      <div>
        <h1 className="mb-2 font-display text-3xl font-semibold">
          Notifications
        </h1>
        <p className="text-sm leading-6 text-ink-3">
          Get alerted on your phone and PC whenever a to-do reaches its due
          time.
        </p>
      </div>

      {/* Windows Native Desktop Companion Controls */}
      {runningInDesktop && (
        <section
          data-testid="windows-desktop-companion-settings"
          className="space-y-4 rounded-xl border border-rule bg-paper-2 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-ink">
                Windows Desktop Companion
              </h2>
              <p className="mt-0.5 text-xs text-ink-3">
                Native Windows Toast alerts, system tray overlays, startup, and
                OS idle focus protection.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void toggleDesktopFocusHud()}
                className="h-7 gap-1.5 text-xs"
              >
                <Monitor size={12} />
                Open Focus HUD
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  void openDesktopMicroReview({
                    reason: "manual",
                    activate: true,
                  })
                }
                className="h-7 gap-1.5 text-xs"
              >
                <Layers size={12} />
                Micro-Review
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void showDesktopBunnyOverlay("manual")}
                className="h-7 gap-1.5 text-xs"
              >
                <BunnyEarsIcon size={12} />
                Summon Bunny
              </Button>
            </div>
          </div>

          <div className="divide-y divide-rule border-t border-rule pt-1">
            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="text-xs font-medium text-ink">
                  Launch on Windows startup
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  Keep scheduled to-do alerts, global hotkeys, and tray controls
                  ready after login.
                </p>
              </div>
              <Switch
                disabled={autostartBusy}
                checked={autostartEnabled}
                onCheckedChange={(v) => void handleToggleAutostart(v)}
                aria-label="Launch on Windows startup"
              />
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="text-xs font-medium text-ink">
                  Native Windows Toast alerts
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  Show OS notifications for due tasks and Pomodoro focus/rest
                  transitions.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleTestDesktopToast()}
                  className="h-7 px-2.5 text-[11px]"
                >
                  Test toast
                </Button>
                <Switch
                  checked={desktopPrefs.nativeToastsEnabled}
                  onCheckedChange={(v) =>
                    updateDesktopPref({ nativeToastsEnabled: v })
                  }
                  aria-label="Native Windows Toast alerts"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="text-xs font-medium text-ink">
                  Auto-show floating Pomodoro pill
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  Automatically show the compact floating timer pill whenever
                  Marginalia is in the background or closed to the tray.
                </p>
              </div>
              <Switch
                checked={desktopPrefs.autoShowFocusHud}
                onCheckedChange={(v) =>
                  updateDesktopPref({ autoShowFocusHud: v })
                }
                aria-label="Auto-show floating Pomodoro pill"
              />
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="text-xs font-medium text-ink">
                  Desktop-wide Margin Bunny overlay
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  Let Margin Bunny peek gently above your taskbar across all
                  apps when Marginalia is minimized.
                </p>
              </div>
              <Switch
                checked={desktopPrefs.desktopBunnyEnabled}
                onCheckedChange={(v) =>
                  updateDesktopPref({ desktopBunnyEnabled: v })
                }
                aria-label="Desktop-wide Margin Bunny overlay"
              />
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="text-xs font-medium text-ink">
                  Auto-pause Pomodoro when away
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  Uses Windows idle detection to pause active work timers when
                  you step away from your PC.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Idle timeout minutes"
                  disabled={!desktopPrefs.autoPauseOnIdle}
                  value={desktopPrefs.idleThresholdMinutes}
                  onChange={(e) =>
                    updateDesktopPref({
                      idleThresholdMinutes: Number(e.target.value),
                    })
                  }
                  className="h-7 rounded-md border border-rule bg-paper px-2 font-mono text-[11px] text-ink outline-none disabled:opacity-50"
                >
                  <option value={3}>3 min</option>
                  <option value={5}>5 min</option>
                  <option value={10}>10 min</option>
                  <option value={15}>15 min</option>
                </select>
                <Switch
                  checked={desktopPrefs.autoPauseOnIdle}
                  onCheckedChange={(v) =>
                    updateDesktopPref({ autoPauseOnIdle: v })
                  }
                  aria-label="Auto-pause Pomodoro when away"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="text-xs font-medium text-ink">
                  Micro-Review flashcards on Pomodoro breaks
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  Gently pop up due Anki cards when a focus session finishes, or
                  press{" "}
                  <kbd className="rounded border border-rule bg-paper px-1 font-mono text-[10px]">
                    Ctrl+Shift+R
                  </kbd>{" "}
                  anytime.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Micro-review cards per session"
                  value={desktopPrefs.microReviewSessionSize}
                  onChange={(e) =>
                    updateDesktopPref({
                      microReviewSessionSize: Number(e.target.value),
                    })
                  }
                  className="h-7 rounded-md border border-rule bg-paper px-2 font-mono text-[11px] text-ink outline-none"
                >
                  <option value={3}>3 cards</option>
                  <option value={5}>5 cards</option>
                  <option value={10}>10 cards</option>
                </select>
                <Switch
                  checked={desktopPrefs.microReviewOnBreak}
                  onCheckedChange={(v) =>
                    updateDesktopPref({ microReviewOnBreak: v })
                  }
                  aria-label="Micro-Review flashcards on Pomodoro breaks"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="text-xs font-medium text-ink">
                  Periodic Micro-Review popup
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  Automatically prompt a quick flashcard sprint on a timer
                  (paused while a Pomodoro focus session is active).
                </p>
              </div>
              <select
                aria-label="Periodic micro-review interval"
                value={desktopPrefs.microReviewCadenceMinutes}
                onChange={(e) =>
                  updateDesktopPref({
                    microReviewCadenceMinutes: Number(e.target.value),
                  })
                }
                className="h-7 rounded-md border border-rule bg-paper px-2 font-mono text-[11px] text-ink outline-none"
              >
                <option value={0}>Off (break / hotkey)</option>
                <option value={30}>Every 30 min</option>
                <option value={60}>Every 60 min</option>
                <option value={120}>Every 2 hours</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
                  <HardDrive size={12} className="text-ink-4" />
                  Instant local flashcard media cache
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">
                  {mediaCacheStats
                    ? `${mediaCacheStats.fileCount} cached image/audio ${mediaCacheStats.fileCount === 1 ? "file" : "files"} (${formatCacheSize(mediaCacheStats.totalBytes)}) on disk for instant reviews.`
                    : "Caches card images and audio locally on disk for instant playback."}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  clearingMediaCache || (mediaCacheStats?.fileCount ?? 0) === 0
                }
                onClick={() => void handleClearMediaCache()}
                className="h-7 px-2.5 text-[11px]"
              >
                {clearingMediaCache ? "Clearing…" : "Clear cache"}
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Master toggle */}
      <section className="flex items-center justify-between gap-4 rounded-xl border border-rule bg-paper-2 p-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 text-accent-2">
            {settings?.enabled === false ? (
              <BellOff size={18} />
            ) : (
              <Bell size={18} />
            )}
          </span>
          <div>
            <div className="font-medium text-ink">To-do due notifications</div>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-3">
              Controls both Chrome/Edge extension alerts on your PC and Web Push
              notifications on subscribed phones and browsers.
            </p>
          </div>
        </div>
        <Switch
          data-testid="todo-notifications-toggle"
          checked={settings?.enabled ?? true}
          onCheckedChange={(checked) => void handleToggleMaster(checked)}
        />
      </section>

      {/* This device push subscription */}
      <section className="rounded-xl border border-rule bg-paper-2 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-medium text-ink">
              Push notifications on this device
            </h2>
            <p className="mt-0.5 text-xs text-ink-3">
              {!pushSupported
                ? "Your current browser does not support Web Push notifications."
                : permission === "denied"
                  ? "Notifications are blocked in your browser settings."
                  : isThisDeviceSubscribed
                    ? "Active — this device will receive push alerts when to-dos are due."
                    : "Enable Web Push to receive notifications even when the tab is closed."}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isThisDeviceSubscribed ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={testing}
                  onClick={() => void handleSendTest()}
                  className="h-8 gap-1.5 text-xs"
                >
                  {testing ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Send size={12} />
                  )}
                  Send test
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleDisableThisDevice()}
                  className="h-8 text-xs text-red-600 hover:text-red-700"
                >
                  Disable
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={busy || !pushSupported || !settings?.pushConfigured}
                onClick={() => void handleEnableThisDevice()}
                className="h-8 gap-1.5 text-xs"
              >
                {busy ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Bell size={12} />
                )}
                Enable on this device
              </Button>
            )}
          </div>
        </div>

        {/* Registered devices list */}
        {settings && settings.subscriptions.length > 0 && (
          <div className="mt-4 divide-y divide-rule rounded-lg border border-rule bg-paper">
            {settings.subscriptions.map((sub) => {
              const info = describeDevice(sub.userAgent);
              const isCurrent = sub.endpoint === currentEndpoint;
              return (
                <div
                  key={sub._id}
                  className="flex items-center gap-3 px-3 py-2.5 text-xs"
                >
                  <span className="shrink-0 text-ink-4">
                    {info.isMobile ? (
                      <Smartphone size={14} />
                    ) : (
                      <Monitor size={14} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <span className="truncate">{info.label}</span>
                      {isCurrent && (
                        <span className="rounded-full border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-[9px] uppercase text-ink-3">
                          This device
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-ink-4">
                      Added{" "}
                      {new Date(sub.createdAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleRemoveDevice(sub._id, sub.endpoint)
                    }
                    title="Remove device"
                    className="flex h-7 w-7 items-center justify-center rounded text-ink-4 transition-colors hover:bg-paper-2 hover:text-red-500"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Setup guide */}
      <section className="space-y-2.5 rounded-xl border border-rule bg-paper p-5 text-xs leading-relaxed text-ink-3">
        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
          How to receive notifications everywhere
        </div>
        <p>
          <strong className="text-ink">PC (Extension):</strong> Install/reload
          the Marginalia Chrome or Edge extension — it automatically checks due
          to-dos every minute and pops native OS notifications whenever the
          toggle above is on.
        </p>
        <p>
          <strong className="text-ink">Android phone:</strong> Open Marginalia
          in Chrome or Edge on your phone, come to{" "}
          <span className="font-mono text-[11px]">
            Settings → Notifications
          </span>
          , and tap <strong>Enable on this device</strong>.
        </p>
        <p>
          <strong className="text-ink">iPhone (iOS 16.4+):</strong> Open
          Marginalia in Safari, tap <strong>Share → Add to Home Screen</strong>,
          launch it from your home screen, then tap{" "}
          <strong>Enable on this device</strong>.
        </p>
      </section>

      {/* Margin Bunny ambient nudges */}
      <section className="space-y-4 rounded-xl border border-rule bg-paper-2 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rule bg-paper text-accent-2">
              <BunnyEarsIcon size={18} />
            </div>
            <div>
              <div className="text-sm font-medium text-ink">
                Margin Bunny (Keep in Mind)
              </div>
              <p className="mt-0.5 text-xs text-ink-3">
                A gentle peeking companion for evergreen habits and things you
                keep forgetting. Never interrupts typing or Pomodoro focus.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                closeSettings();
                summonBunny();
              }}
              className="h-8 gap-1.5 text-xs"
            >
              <Sparkles size={12} className="text-accent-2" />
              Peek now
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                closeSettings();
                navigate("/tasks?tab=keep-in-mind");
              }}
              className="h-8 text-xs"
            >
              Manage notes
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
          {BUNNY_CADENCE_OPTIONS.map((opt) => {
            const activeCadence: BunnyCadence =
              bunnyConfig?.cadence ?? "gentle";
            const selected = activeCadence === opt.value;
            const desc =
              opt.value === "custom"
                ? `Every ${bunnyIntervalMinutes} min & breaks.`
                : opt.description;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  if (opt.value === "custom") {
                    const mins = clampCustomIntervalMinutes(
                      Number(customBunnyMinsDraft) || bunnyIntervalMinutes,
                    );
                    void updateBunnySettings({
                      cadence: "custom",
                      intervalMinutes: mins,
                    })
                      .then(() => {
                        resetBunnyNextPeekFromNow("custom", mins);
                        toast.success(`Margin Bunny set to every ${mins} min`);
                      })
                      .catch((err) =>
                        toast.error(
                          friendlyErrorMessage(err, "Couldn’t update cadence."),
                        ),
                      );
                    return;
                  }
                  void updateBunnySettings({ cadence: opt.value })
                    .then(() => {
                      resetBunnyNextPeekFromNow(
                        opt.value,
                        bunnyIntervalMinutes,
                      );
                      toast.success(`Margin Bunny set to ${opt.label}`);
                    })
                    .catch((err) =>
                      toast.error(
                        friendlyErrorMessage(err, "Couldn’t update cadence."),
                      ),
                    );
                }}
                className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  selected
                    ? "border-[oklch(62%_0.16_40_/_0.55)] bg-paper shadow-paper-1"
                    : "border-rule bg-paper/60 hover:bg-paper"
                }`}
              >
                <div className="text-xs font-medium text-ink">{opt.label}</div>
                <div className="mt-0.5 text-[10px] leading-snug text-ink-4">
                  {desc}
                </div>
              </button>
            );
          })}
        </div>

        {(bunnyConfig?.cadence ?? "gentle") === "custom" && (
          <div className="space-y-2.5 rounded-lg border border-rule bg-paper p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink">
                Custom interval
              </span>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const mins = clampCustomIntervalMinutes(
                    Number(customBunnyMinsDraft),
                  );
                  setCustomBunnyMinsDraft(String(mins));
                  void updateBunnySettings({
                    cadence: "custom",
                    intervalMinutes: mins,
                  })
                    .then(() => {
                      resetBunnyNextPeekFromNow("custom", mins);
                      toast.success(`Margin Bunny set to every ${mins} min`);
                    })
                    .catch((err) =>
                      toast.error(
                        friendlyErrorMessage(err, "Couldn’t save interval."),
                      ),
                    );
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="number"
                  min={MIN_CUSTOM_INTERVAL_MINUTES}
                  max={MAX_CUSTOM_INTERVAL_MINUTES}
                  step={1}
                  value={customBunnyMinsDraft}
                  onChange={(e) => setCustomBunnyMinsDraft(e.target.value)}
                  className="h-8 w-20 rounded-md border border-rule bg-paper-2 px-2 text-center font-mono text-xs text-ink outline-none focus:border-rule-2"
                />
                <span className="font-mono text-[11px] text-ink-4">min</span>
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 bg-ink px-3 text-xs text-paper hover:bg-ink-2"
                >
                  Apply
                </Button>
              </form>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {BUNNY_QUICK_MINUTE_PRESETS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    setCustomBunnyMinsDraft(String(mins));
                    void updateBunnySettings({
                      cadence: "custom",
                      intervalMinutes: mins,
                    })
                      .then(() => {
                        resetBunnyNextPeekFromNow("custom", mins);
                        toast.success(`Margin Bunny set to every ${mins} min`);
                      })
                      .catch((err) =>
                        toast.error(
                          friendlyErrorMessage(err, "Couldn’t save interval."),
                        ),
                      );
                  }}
                  className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                    bunnyIntervalMinutes === mins
                      ? "border-accent/50 bg-accent-tint font-medium text-accent-2"
                      : "border-rule bg-paper-2 text-ink-3 hover:text-ink"
                  }`}
                >
                  {mins}m
                </button>
              ))}
            </div>
          </div>
        )}

        {isSnoozed(bunnyConfig?.snoozedUntil) && (
          <div className="flex items-center justify-between rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink-3">
            <span>Margin Bunny is snoozed for the rest of today.</span>
            <button
              type="button"
              onClick={() => {
                void updateBunnySettings({ snoozedUntil: null })
                  .then(() => toast.success("Margin Bunny is awake again"))
                  .catch(() =>
                    toast.error("Couldn’t wake Margin Bunny right now."),
                  );
              }}
              className="font-medium text-accent-2 hover:underline"
            >
              Wake up
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
