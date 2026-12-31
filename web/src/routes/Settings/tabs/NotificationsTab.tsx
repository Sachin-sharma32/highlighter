import { useEffect, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Bell,
  BellOff,
  Loader2,
  Monitor,
  Send,
  Smartphone,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { friendlyErrorMessage } from "@/lib/errors";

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
  const settings = useQuery(api.notifications.getSettings);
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
    </div>
  );
}
